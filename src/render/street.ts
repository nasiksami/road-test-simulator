import * as THREE from 'three';
import type { RenderTuning } from '../config/tuning';
import type { Grid } from '../world/types';
import { sceneryRng } from './helpers';
import { bakeDecals, townStreetGeometry, DECAL_REGIONS, type Decal, type DecalRegion, type MeshData } from './streetGeometry';
import { setWorldUvs, surfaceMaterial } from './surfaces';

/* The street from the road mesh generator (streetGeometry.ts) as Three.js meshes: asphalt, concrete and grass use the
   shared textured surface materials; every decal (paint, crack sealant, patches, oil, grime, sidewalk joints) is in one
   mesh with one atlas texture, drawn on a canvas here, so all of it costs one draw call and no image files.

   Decals lie exactly on their surface. They are drawn after it, without writing depth and pulled slightly toward the
   camera in the depth test, so they never flicker against the road; where two overlap, the later one (paint) wins. */

const ATLAS_SIZE = 1024;
/** Transparent margin inside each atlas region, so smaller mip levels do not bleed one region into the next. Kept
    small: at a distance the margin's transparency is averaged into thin lines and thins them out. */
const PAD = 2;

function geometry(mesh: MeshData, extra?: { name: string; data: number[]; size: number }): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.normals, 3));
  // Texture coordinates are set by world position after merging (setWorldUvs); this placeholder only lets the
  // street merge with other meshes of the same material, which must all carry the same attributes.
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((mesh.positions.length / 3) * 2), 2));
  if (extra) g.setAttribute(extra.name, new THREE.Float32BufferAttribute(extra.data, extra.size));
  g.setIndex(mesh.indices);
  return g;
}

/** Asphalt, concrete and grass meshes, ready to be merged with the rest of the static scene. */
export function streetSurfaces(world: Grid): { surfaces: THREE.Mesh[]; decals: THREE.Mesh } {
  const street = townStreetGeometry(world);
  const surfaces = [
    new THREE.Mesh(geometry(street.asphalt, { name: 'roadWear', data: street.asphalt.wear, size: 2 }), surfaceMaterial('asphalt')),
    new THREE.Mesh(geometry(street.concrete), surfaceMaterial('concrete')),
    new THREE.Mesh(geometry(street.grass), surfaceMaterial('grass')),
  ];
  const baked = bakeDecals(street.decals);
  const g = geometry(baked);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(baked.uvs, 2));
  const decals = new THREE.Mesh(g, decalMaterial());
  decals.name = 'decals';
  decals.renderOrder = 1;
  return { surfaces, decals };
}

let material: THREE.MeshStandardMaterial | null = null;
let anisotropy = 16;
/** x = opacity boost far away, y = distance it starts, z = distance it is full (m). */
const decalFar = { value: new THREE.Vector3(1.5, 25, 150) };

// Undo the premultiplied storage, then strengthen opacity with distance: at a grazing angle far away the mipmaps
// average a thin line with the clear asphalt beside it, which would otherwise fade the paint out.
const DECAL_PATCH = /* glsl */ `
#ifdef USE_MAP
{
  float a = max( sampledDiffuseColor.a, 1e-4 );
  diffuseColor.rgb /= a;
  float far = smoothstep( decalFar.y, decalFar.z, -vViewPosition.z );
  diffuseColor.a = min( 1.0, diffuseColor.a * ( 1.0 + decalFar.x * far ) );
}
#endif
`;

function decalMaterial(): THREE.MeshStandardMaterial {
  if (material) return material;
  const { colour, rough } = paintAtlas();
  const map = new THREE.CanvasTexture(colour);
  map.colorSpace = THREE.SRGBColorSpace;
  // Stored with colour multiplied by opacity, so mipmaps average paint with paint, not with the black of empty pixels;
  // the shader divides it back out (DECAL_PATCH).
  map.premultiplyAlpha = true;
  map.anisotropy = anisotropy;
  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.anisotropy = anisotropy;
  material = new THREE.MeshStandardMaterial({
    map, roughnessMap, roughness: 1, metalness: 0, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  });
  material.userData.noCast = true;
  material.userData.patch = (shader: { uniforms: Record<string, unknown>; fragmentShader: string }): void => {
    shader.uniforms.decalFar = decalFar;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 decalFar;')
      .replace('#include <map_fragment>', `#include <map_fragment>\n${DECAL_PATCH}`);
  };
  material.customProgramCacheKey = () => 'decals';
  return material;
}

/** Anisotropic filtering for the decal atlas by texture size index (0 = Low: 2; Medium and High: the most the card
    offers, as Three.js caps 16 at the card's limit). */
export function setDecalQuality(textureSizeIndex: number): void {
  anisotropy = textureSizeIndex === 0 ? 2 : 16;
  if (!material) return;
  for (const map of [material.map, material.roughnessMap]) {
    if (map && map.anisotropy !== anisotropy) { map.anisotropy = anisotropy; map.needsUpdate = true; }
  }
}

/** Live sliders for the decals. */
export function updateDecals(t: RenderTuning): void {
  decalFar.value.set(t.markingFarBoost, t.markingFarStart, t.markingFarFull);
  if (!material) return;
  material.color.setScalar(t.markingBrightness);
  material.opacity = t.markingOpacity;
}

type Ctx = CanvasRenderingContext2D;

/** Draw every decal into its atlas region: a colour image (with transparency) and a roughness image. */
function paintAtlas(): { colour: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const make = (): [HTMLCanvasElement, Ctx] => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = ATLAS_SIZE;
    const g = cv.getContext('2d');
    if (!g) throw new Error('2D canvas is not available for the decal atlas');
    return [cv, g];
  };
  const [colour, c] = make();
  const [rough, r] = make();
  r.fillStyle = '#ffffff';
  r.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  const rand = sceneryRng(20261203);

  const region = (name: DecalRegion): { x: number; y: number; w: number; h: number } => {
    const [u0, v0, u1, v1] = DECAL_REGIONS[name];
    return { x: u0 * ATLAS_SIZE + PAD, y: v0 * ATLAS_SIZE + PAD, w: (u1 - u0) * ATLAS_SIZE - 2 * PAD, h: (v1 - v0) * ATLAS_SIZE - 2 * PAD };
  };
  const grey = (v: number): string => `rgb(${Math.round(v * 255)},${Math.round(v * 255)},${Math.round(v * 255)})`;

  // Worn road paint: solid in the middle, eaten away in flecks, thinner along the wheel-worn stretches.
  const paint = (name: DecalRegion, rgb: [number, number, number]): void => {
    const b = region(name);
    c.save();
    c.beginPath();
    c.rect(b.x, b.y, b.w, b.h);
    c.clip();
    c.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.94)`;
    c.fillRect(b.x, b.y, b.w, b.h);
    // Broad worn patches.
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 26; i++) {
      const x = b.x + rand() * b.w, y = b.y + rand() * b.h, w = 20 + rand() * 120, h = 6 + rand() * b.h * 0.6;
      c.fillStyle = `rgba(0,0,0,${0.08 + rand() * 0.3})`;
      c.beginPath();
      c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
      c.fill();
    }
    // Fine flecks where the aggregate shows through.
    for (let i = 0; i < 2600; i++) {
      c.fillStyle = `rgba(0,0,0,${0.3 + rand() * 0.6})`;
      const s = 1 + rand() * 3;
      c.fillRect(b.x + rand() * b.w, b.y + rand() * b.h, s, s);
    }
    c.globalCompositeOperation = 'source-over';
    // Road dirt ground into it.
    for (let i = 0; i < 300; i++) {
      c.fillStyle = `rgba(70,64,56,${0.05 + rand() * 0.12})`;
      c.fillRect(b.x + rand() * b.w, b.y + rand() * b.h, 2 + rand() * 10, 1 + rand() * 4);
    }
    c.restore();
    r.fillStyle = grey(0.55);
    r.fillRect(b.x, b.y, b.w, b.h);
  };
  paint('yellow', [226, 178, 38]);
  paint('white', [236, 236, 230]);

  // Crack sealant ("tar snakes"): a glossy black line wandering along the crack, a little wider where it pooled.
  const tar = (name: DecalRegion, wander: number): void => {
    const b = region(name);
    const mid = b.y + b.h / 2;
    const pts: Array<[number, number]> = [];
    let y = mid, dy = 0;
    for (let x = b.x + 4; x <= b.x + b.w - 4; x += 8) {
      dy += (rand() - 0.5) * wander;
      dy *= 0.85;
      y = Math.max(b.y + 16, Math.min(b.y + b.h - 16, y + dy));
      pts.push([x, y]);
    }
    for (const [width, alpha] of [[20, 0.25], [11, 0.8]] as const) {
      c.strokeStyle = `rgba(16,16,18,${alpha})`;
      c.lineWidth = width;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      pts.forEach(([x, py], i) => (i === 0 ? c.moveTo(x, py) : c.lineTo(x, py)));
      c.stroke();
    }
    // A few short side branches.
    for (let i = 0; i < 7; i++) {
      const [x0, y0] = pts[Math.floor(rand() * pts.length)]!;
      const len = 30 + rand() * 80, ang = (rand() < 0.5 ? -1 : 1) * (0.4 + rand() * 0.8);
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x0 + Math.cos(ang) * len, Math.max(b.y + 8, Math.min(b.y + b.h - 8, y0 + Math.sin(ang) * len * 0.5)));
      c.stroke();
    }
    r.strokeStyle = grey(0.28);
    r.lineWidth = 18;
    r.lineCap = 'round';
    r.beginPath();
    pts.forEach(([x, py], i) => (i === 0 ? r.moveTo(x, py) : r.lineTo(x, py)));
    r.stroke();
  };
  tar('tarAcross', 7);
  tar('tarAlong', 4);

  // Grit and dead leaves against the curb: densest at the curb side (bottom of the region), fading onto the road.
  {
    const b = region('grime');
    const grad = c.createLinearGradient(0, b.y, 0, b.y + b.h);
    grad.addColorStop(0, 'rgba(58,52,44,0)');
    grad.addColorStop(0.55, 'rgba(58,52,44,0.18)');
    grad.addColorStop(1, 'rgba(52,46,38,0.55)');
    c.fillStyle = grad;
    c.fillRect(b.x, b.y, b.w, b.h);
    for (let i = 0; i < 900; i++) {
      const v = Math.pow(rand(), 0.5);
      c.fillStyle = rand() < 0.3 ? `rgba(120,96,58,${0.2 + rand() * 0.4})` : `rgba(40,36,30,${0.15 + rand() * 0.35})`;
      c.fillRect(b.x + rand() * b.w, b.y + v * b.h, 2 + rand() * 7, 2 + rand() * 4);
    }
  }

  // A patch over an old utility cut: darker, newer asphalt with a sealed seam round it.
  {
    const b = region('patch');
    c.fillStyle = 'rgba(34,35,37,0.22)';
    c.fillRect(b.x + 10, b.y + 10, b.w - 20, b.h - 20);
    for (let i = 0; i < 1800; i++) {
      c.fillStyle = `rgba(${rand() < 0.5 ? '12,12,14' : '90,90,92'},${0.06 + rand() * 0.12})`;
      c.fillRect(b.x + 10 + rand() * (b.w - 20), b.y + 10 + rand() * (b.h - 20), 2, 2);
    }
    c.strokeStyle = 'rgba(14,14,16,0.4)';
    c.lineWidth = 5;
    c.strokeRect(b.x + 12, b.y + 12, b.w - 24, b.h - 24);
    r.fillStyle = grey(0.75);
    r.fillRect(b.x, b.y, b.w, b.h);
  }

  // Oil drips: a soft irregular dark stain, slightly glossy.
  {
    const b = region('oil');
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    for (let i = 0; i < 40; i++) {
      const rr = (0.12 + rand() * 0.3) * b.w;
      const g = c.createRadialGradient(cx + (rand() - 0.5) * b.w * 0.4, cy + (rand() - 0.5) * b.h * 0.4, 0, cx, cy, rr);
      g.addColorStop(0, 'rgba(10,10,12,0.025)');
      g.addColorStop(1, 'rgba(10,10,12,0)');
      c.fillStyle = g;
      c.fillRect(b.x, b.y, b.w, b.h);
    }
    r.fillStyle = grey(0.5);
    r.fillRect(b.x, b.y, b.w, b.h);
  }

  // A sidewalk control joint: the whole quad is the groove, darkest along its middle.
  {
    const b = region('joint');
    const g = c.createLinearGradient(b.x, 0, b.x + b.w, 0);
    g.addColorStop(0, 'rgba(60,62,64,0)');
    g.addColorStop(0.5, 'rgba(60,62,64,0.7)');
    g.addColorStop(1, 'rgba(60,62,64,0)');
    c.fillStyle = g;
    c.fillRect(b.x, b.y, b.w, b.h);
  }
  return { colour, rough };
}

/** One ground tile of a street-and-junction world (realStreetGeometry.ts) as meshes: asphalt, concrete, grass and
    the tile's painted lines. Textures tile by world position, as everywhere else. */
export function streetTileMeshes(tile: { asphalt: MeshData & { wear: number[] }; concrete: MeshData; grass: MeshData; decals: Decal[] }): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const add = (mesh: MeshData, name: 'asphalt' | 'concrete' | 'grass', extra?: { name: string; data: number[]; size: number }): void => {
    if (!mesh.indices.length) return;
    const g = geometry(mesh, extra);
    setWorldUvs(g);
    out.push(new THREE.Mesh(g, surfaceMaterial(name)));
  };
  add(tile.asphalt, 'asphalt', { name: 'roadWear', data: tile.asphalt.wear, size: 2 });
  add(tile.concrete, 'concrete');
  add(tile.grass, 'grass');
  if (tile.decals.length) {
    const baked = bakeDecals(tile.decals);
    const g = geometry(baked);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(baked.uvs, 2));
    const decals = new THREE.Mesh(g, decalMaterial());
    decals.name = 'decals';
    decals.renderOrder = 1;
    out.push(decals);
  }
  return out;
}
