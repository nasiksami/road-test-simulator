import * as THREE from 'three';
import type { RealBlock, RealGarage, RealHouse, RealLayout } from './realLayout';
import type { QualityTuning, RenderTuning } from '../config/tuning';
import type { Grid } from '../world/types';
import type { Assets, HouseTextures } from './assets';
import { blockGeometry, garageGeometry, mirrored, schoolGeometry, SLOT, SLOT_COUNT } from './houseGeometry';
import { townLayout, type HouseModelInfo, type Layout, type TownLayout } from './houseLayout';
import { townLots } from '../world/grid';
import { BatchCuller, PASS_MAIN, PASS_SHADOW, PASS_SHADOWS } from './batchCull';

/* Houses, garages and the school (R5 stage (b)): one BatchedMesh and one material for all of them, so the whole
   street of buildings is one draw call in each pass (main view, each shadow cascade, each mirror), and each building
   is still culled on its own.

   Every triangle knows which part of a building it is (its slot: wall, roof, trim, glass...). Each building has a row
   in a small palette texture saying, per slot, which wall or roof texture to use (or none) and what colour to tint it.
   The textures are one texture array per map; their coordinates come from the world position, so siding boards and
   brick courses are the same size on every house whatever its scale. */

/** Texture layer names as `npm run assets` builds them (order from the manifest). */
type LayerName = 'siding' | 'stucco' | 'brick' | 'shingles';

/** Paint colours, as the colour the surface should end up (sRGB). Textured layers are divided by the layer's average
    brightness, so the texture's detail stays and its average becomes this colour. */
const SIDING = ['#e8e3d4', '#d6cbb2', '#c8c1b1', '#a9b4b8', '#98a48b', '#d8c89d', '#8d7b65', '#b8b7ae', '#e2d8bd', '#73818d', '#b39f7e'];
const STUCCO = ['#ebe5d8', '#dcd2bf', '#cec7ba', '#e0d2b8', '#d7c6b4', '#c3c0b6', '#e6dcc6'];
const ROOF = ['#2a2a2b', '#3b3936', '#4b3f37', '#55554f', '#41453d', '#5a4a3c', '#333438'];
const TRIM = ['#f1efe8', '#f1efe8', '#f1efe8', '#e7ddc6', '#5b4737', '#2d2d2d'];
const GARAGE_DOOR = ['#f1efe8', '#ece4cf', '#d9d6cf', '#6b5442'];
/** Brick keeps its own colour: these multiply it (linear), from deep red to buff. */
const BRICK = [[0.55, 0.5, 0.48], [0.42, 0.34, 0.31], [0.78, 0.66, 0.52], [0.44, 0.33, 0.3], [0.62, 0.6, 0.6]] as const;

/** Wall schemes: which layer the pack's lower ("accent") walls and main ("cladding") walls get, with weights. */
const SCHEMES: Array<{ accent: LayerName; cladding: LayerName; weight: number }> = [
  { accent: 'brick', cladding: 'siding', weight: 25 },
  { accent: 'stucco', cladding: 'siding', weight: 20 },
  { accent: 'siding', cladding: 'siding', weight: 20 },
  { accent: 'stucco', cladding: 'stucco', weight: 15 },
  { accent: 'brick', cladding: 'stucco', weight: 12 },
  { accent: 'brick', cladding: 'brick', weight: 8 },
];

/** Window glass: dark blue-grey, part metallic (houseGlassReflection) so it shows the sky as real glass does. */
const GLASS = '#71808c';
const ROUGH = { wall: 1, roof: 1, trim: 0.55, metal: 0.45, slab: 0.9, door: 0.5 };
/** Palette texels per slot: (tint r, g, b, layer or -1) and (roughness, 0, 0, 0). */
const TEXELS = 2;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}
const pick = <T>(list: readonly T[], r: () => number): T => list[Math.floor(r() * list.length)]!;
const linear = (hex: string): [number, number, number] => {
  const c = new THREE.Color(hex);   // converts sRGB to the working (linear) colour space
  return [c.r, c.g, c.b];
};

/** One building's palette row. */
type Row = Float32Array;

/** Shader additions to MeshStandardMaterial (see the header comment). */
const VERTEX_DECLARE = /* glsl */ `
attribute float _slot;
uniform highp sampler2D housePalette;
varying vec4 vHouseTint;
varying float vHouseRough;
varying float vHouseSlot;
varying vec3 vHouseWorld;
varying vec3 vHouseNormal;
`;
const VERTEX_MAIN = /* glsl */ `
{
  int row = int( getIndirectIndex( gl_DrawID ) );
  int s = int( _slot + 0.5 );
  vHouseTint = texelFetch( housePalette, ivec2( s * ${TEXELS}, row ), 0 );
  vHouseRough = texelFetch( housePalette, ivec2( s * ${TEXELS} + 1, row ), 0 ).x;
  vHouseSlot = float( s );
  vHouseWorld = ( modelMatrix * batchingMatrix * vec4( transformed, 1.0 ) ).xyz;
  vHouseNormal = normalize( mat3( modelMatrix ) * mat3( batchingMatrix ) * objectNormal );
}
`;
const FRAGMENT_DECLARE = /* glsl */ `
uniform highp sampler2DArray houseColor;
uniform highp sampler2DArray houseNormal;
uniform highp sampler2DArray houseOrm;
uniform vec4 houseTile;     // per layer: copies of the texture per metre
uniform vec4 houseLevel;    // per layer: the colour image's average brightness (linear)
uniform vec4 houseLook;     // texture strength, bump strength, roughness, saturation
uniform vec3 houseExtra;    // brightness, glass roughness, glass metalness (how much sky it reflects)
varying vec4 vHouseTint;
varying float vHouseRough;
varying float vHouseSlot;
varying vec3 vHouseWorld;
varying vec3 vHouseNormal;
`;
// Texture coordinates in metres on the surface: across (hE) and up the wall or roof slope (hS).
const FRAGMENT_COLOUR = /* glsl */ `
float hLayer = floor( vHouseTint.a + 0.5 );
float hUse = step( -0.5, hLayer );
int hl = int( max( hLayer, 0.0 ) );
// Pick the layer's tiling and brightness with a one-hot mask rather than indexing the vec4 by hl: ANGLE on Direct3D
// emulates dynamic indexing of a vector, slowly (chrome://gpu warned about it twice). The result is identical.
vec4 hPick = vec4( equal( ivec4( hl ), ivec4( 0, 1, 2, 3 ) ) );
vec3 hN = normalize( vHouseNormal );
vec3 hE = abs( hN.y ) > 0.999 ? vec3( 1.0, 0.0, 0.0 ) : normalize( vec3( hN.z, 0.0, -hN.x ) );
vec3 hS = cross( hN, hE );
vec3 hTc = vec3( vec2( dot( vHouseWorld, hE ), -dot( vHouseWorld, hS ) ) * dot( houseTile, hPick ), float( hl ) );
vec3 hTex = mix( vec3( dot( houseLevel, hPick ) ), texture( houseColor, hTc ).rgb, houseLook.x );
vec3 hOrm = mix( vec3( 1.0 ), texture( houseOrm, hTc ).rgb, hUse );
vec3 hBump = mix( vec3( 0.0, 0.0, 1.0 ), texture( houseNormal, hTc ).xyz * 2.0 - 1.0, hUse );
vec3 hTint = mix( vec3( dot( vHouseTint.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), vHouseTint.rgb, houseLook.w ) * houseExtra.x;
diffuseColor.rgb *= mix( vec3( 1.0 ), hTex, hUse ) * hTint;
`;
const FRAGMENT_NORMAL = /* glsl */ `
{
  vec3 hT = normalize( ( viewMatrix * vec4( hE, 0.0 ) ).xyz );
  vec3 hB = normalize( ( viewMatrix * vec4( hS, 0.0 ) ).xyz );
  vec3 hMap = vec3( hBump.xy * houseLook.y, hBump.z );
  normal = normalize( mat3( hT, hB, normal ) * hMap );
}
`;
const FRAGMENT_ROUGHNESS = /* glsl */ `
roughnessFactor = abs( vHouseSlot - ${SLOT.glass.toFixed(1)} ) < 0.5 ? houseExtra.y : clamp( hOrm.g * vHouseRough * houseLook.z, 0.04, 1.0 );
`;
const FRAGMENT_METALNESS = /* glsl */ `
metalnessFactor = abs( vHouseSlot - ${SLOT.glass.toFixed(1)} ) < 0.5 ? houseExtra.z : metalnessFactor;
`;
const FRAGMENT_AO = /* glsl */ `
reflectedLight.indirectDiffuse *= hOrm.r;
`;

/** A one-pixel stand-in for each texture array until the real ones load. */
function placeholderArray(rgba: [number, number, number, number], layers: number): THREE.DataArrayTexture {
  const data = new Uint8Array(4 * layers);
  for (let i = 0; i < layers; i++) data.set(rgba, i * 4);
  const t = new THREE.DataArrayTexture(data, 1, 1, layers);
  t.needsUpdate = true;
  return t;
}

export class Houses {
  readonly group = new THREE.Group();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly uniforms = {
    housePalette: { value: null as THREE.DataTexture | null },
    houseColor: { value: placeholderArray([200, 200, 200, 255], 4) as THREE.Texture },
    houseNormal: { value: placeholderArray([128, 128, 255, 255], 4) as THREE.Texture },
    houseOrm: { value: placeholderArray([255, 255, 0, 255], 4) as THREE.Texture },
    houseTile: { value: new THREE.Vector4(1, 1, 1, 1) },
    houseLevel: { value: new THREE.Vector4(0.78, 0.8, 0.42, 0.5) },
    houseLook: { value: new THREE.Vector4(1, 1, 1, 1) },
    houseExtra: { value: new THREE.Vector3(1, 0.08, 0.6) },
  };
  private layers: LayerName[] = ['siding', 'stucco', 'brick', 'shingles'];
  private textures: HouseTextures | null = null;
  private sizeIndex = -1;
  layout: Layout | null = null;
  /** Every intersection's own layout too (the trees are planted round them). */
  town: TownLayout | null = null;
  /** The house file's models (footprints), once loaded. */
  models: HouseModelInfo[] = [];
  private mesh: THREE.BatchedMesh | null = null;
  /** Every placed building: its geometry per detail level (garages and the school have one), its level now, and
      whether it is drawn into the shadow maps. */
  private instances: Array<{ id: number; x: number; z: number; levels: number[]; level: number; shadow: boolean; hidden: boolean; reach: number }> = [];
  /** The real map's buildings, once laid out (R8 stage (d)); null on the practice town. */
  realLayout: RealLayout | null = null;
  /** Picks the buildings each pass draws: the main view and mirrors show every building in range, the shadow maps
      only those within the shadow range. */
  private culler: BatchCuller | null = null;

  /** `real` lays buildings out on a real map's footprints in place of the practice town's lots. */
  constructor(private readonly world: Grid, private readonly real?: (models: HouseModelInfo[]) => RealLayout) {
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    this.material.userData.patch = (shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_MAIN}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLARE}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${FRAGMENT_COLOUR}`)
        .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAGMENT_ROUGHNESS}`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAGMENT_METALNESS}`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${FRAGMENT_AO}`);
    };
    this.material.customProgramCacheKey = () => 'houses';
  }

  /** Fetch the house file and the wall textures at a texture size index (0 = Low), then build the street. */
  async load(assets: Assets, sizeIndex: number, onProgress: (fraction: number) => void = () => {}): Promise<void> {
    const [scene] = await Promise.all([
      assets.model('houses', (f) => onProgress(f * 0.2)),
      this.loadTextures(assets, sizeIndex, (f) => onProgress(0.2 + f * 0.8)),
    ]);
    this.build(scene);
    onProgress(1);
  }

  /** Swap the wall textures for another size. The newest request wins. */
  async loadTextures(assets: Assets, sizeIndex: number, onProgress?: (fraction: number) => void): Promise<void> {
    if (sizeIndex === this.sizeIndex) return;
    this.sizeIndex = sizeIndex;
    const set = await assets.houseTextures(sizeIndex, onProgress);
    if (sizeIndex !== this.sizeIndex) { for (const t of [set.color, set.normal, set.orm]) t.dispose(); return; }
    const old = this.textures;
    this.textures = set;
    this.layers = set.layers.map((l) => l.name as LayerName);
    this.uniforms.houseColor.value = set.color;
    this.uniforms.houseNormal.value = set.normal;
    this.uniforms.houseOrm.value = set.orm;
    const tile = set.layers.map((l) => 1 / l.tileMetres), level = set.layers.map((l) => l.level);
    this.uniforms.houseTile.value.set(tile[0] ?? 1, tile[1] ?? 1, tile[2] ?? 1, tile[3] ?? 1);
    this.uniforms.houseLevel.value.set(level[0] ?? 1, level[1] ?? 1, level[2] ?? 1, level[3] ?? 1);
    if (old) for (const t of [old.color, old.normal, old.orm]) t.dispose();
  }

  update(t: RenderTuning, q?: QualityTuning, camera?: THREE.Camera): void {
    if (q && camera) this.updateDetail(t, q, camera);
    this.uniforms.houseLook.value.set(t.houseTexture, t.houseNormalStrength, t.houseRoughness, t.houseSaturation);
    this.uniforms.houseExtra.value.set(t.houseBrightness, t.houseGlassRoughness, t.houseGlassReflection);
  }

  /** Each building's detail level by its distance from the camera, and whether it casts a shadow (R6). */
  private updateDetail(t: RenderTuning, q: QualityTuning, camera: THREE.Camera): void {
    const mesh = this.mesh, culler = this.culler;
    if (!mesh || !culler) return;
    const k = q.detailRange;
    const near2 = (t.houseLodNear * k) ** 2, far2 = (t.houseLodFar * k) ** 2, shadow2 = (t.houseShadowRange * k) ** 2;
    // On the real map nothing is drawn beyond the draw range (tall blocks are seen from further off).
    const draw = this.real ? t.houseDrawRange * k : Infinity;
    const cx = camera.position.x, cz = camera.position.z;
    for (const inst of this.instances) {
      const d2 = (inst.x - cx) ** 2 + (inst.z - cz) ** 2;
      const level = Math.min(inst.levels.length - 1, d2 < near2 ? 0 : d2 < far2 ? 1 : 2);
      if (level !== inst.level) { inst.level = level; mesh.setGeometryIdAt(inst.id, inst.levels[level]!); }
      const shadow = d2 < shadow2, hidden = d2 > (draw * inst.reach) ** 2;
      if (shadow !== inst.shadow || hidden !== inst.hidden) {
        inst.shadow = shadow;
        inst.hidden = hidden;
        culler.mask[inst.id] = hidden ? 0 : shadow ? PASS_MAIN | PASS_SHADOWS : PASS_MAIN;
      }
    }
    culler.touch();
  }

  private build(scene: THREE.Object3D): void {
    // The pack's houses, in metres, as plain float attributes (the file stores them packed and scaled by the node).
    scene.updateMatrixWorld(true);
    const models: HouseModelInfo[] = [];
    const geometries = new Map<string, THREE.BufferGeometry>();
    let levelCount = 1;
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g = unpack(o.geometry as THREE.BufferGeometry, o.matrixWorld);
      const lod = o.userData as { lodOf?: string; level?: number };
      if (lod.lodOf) {
        // A lower detail level of a house (R6): `<name>~lod<n>`, and its mirror image.
        geometries.set(`${lod.lodOf}~lod${lod.level}`, g);
        geometries.set(`${lod.lodOf}~lod${lod.level}~mirror`, mirrored(g));
        levelCount = Math.max(levelCount, (lod.level ?? 0) + 1);
        return;
      }
      const info = { name: o.name, ...(o.userData as Omit<HouseModelInfo, 'name'>) };
      models.push(info);
      geometries.set(info.name, g);
      geometries.set(`${info.name}~mirror`, mirrored(g));
    });
    this.models = models;
    const real = this.real?.(models) ?? null;
    this.realLayout = real;
    if (!real) this.town = townLayout(this.world, models);
    const layout: Layout = real ? { houses: real.houses, garages: real.garages, school: null } : this.town!.layout;
    this.layout = layout;
    const lots = new Map(townLots(this.world).map(({ lot }) => [lot.id, lot]));
    for (const g of layout.garages) {
      const key = garageKey(g.width, g.depth);
      if (!geometries.has(key)) geometries.set(key, garageGeometry(g.width, g.depth));
    }
    if (layout.school) geometries.set('school', schoolGeometry(layout.school.width, layout.school.depth));
    real?.blocks.forEach((b, i) => geometries.set(`block-${i}`, blockGeometry(b.outline, b.height, b.levels, { plain: b.backdrop, doors: b.exam, front: b.front })));

    let vertices = 0, indices = 0;
    for (const g of geometries.values()) { vertices += g.getAttribute('position').count; indices += g.getIndex()!.count; }
    const count = layout.houses.length + layout.garages.length + (layout.school ? 1 : 0) + (real?.blocks.length ?? 0);
    const mesh = new THREE.BatchedMesh(count, vertices, indices, this.material);
    mesh.name = 'houses';
    const ids = new Map<string, number>();
    for (const [key, g] of geometries) ids.set(key, mesh.addGeometry(g));

    const palette = new Float32Array(SLOT_COUNT * TEXELS * 4 * count);
    const ground = this.world.road.grassHeight;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const place = (key: string, x: number, z: number, rotation: number, scale: number, row: Row, levels: string[] = [key], y = ground, reach = 1): void => {
      const id = mesh.addInstance(ids.get(levels[0] ?? key) ?? ids.get(key)!);
      first.set(id, ids.get(levels[0] ?? key) ?? ids.get(key)!);
      this.instances.push({ id, x, z, levels: levels.map((l) => ids.get(l) ?? ids.get(key)!), level: 0, shadow: true, hidden: false, reach });
      mesh.setMatrixAt(id, m.compose(v.set(x, y, z), q.setFromAxisAngle(up, rotation), sc.setScalar(scale)));
      palette.set(row, id * SLOT_COUNT * TEXELS * 4);
    };
    /** Each instance's fullest geometry, for its bounding sphere. */
    const first = new Map<number, number>();
    const rows = new Map<string, Row>();
    for (const h of layout.houses) {
      const r = h as Partial<RealHouse>;
      const seed = r.seed ?? lots.get(h.lotId)!.seed;
      const row = this.houseRow(seed);
      rows.set(h.lotId, row);
      const all = Array.from({ length: levelCount }, (_, l) => `${h.model}${l ? `~lod${l}` : ''}${h.mirror ? '~mirror' : ''}`);
      // Backdrop houses stay at the lowest detail whatever the distance.
      const keys = r.backdrop ? [all[all.length - 1]!] : all;
      place(all[0]!, h.x, h.z, h.rotation, h.scale, row, keys, r.y ?? ground);
    }
    for (const g of layout.garages) {
      const r = g as Partial<RealGarage>;
      const seed = r.seed ?? lots.get(g.lotId)!.seed;
      place(garageKey(g.width, g.depth), g.x, g.z, g.rotation, 1, this.garageRow(rows.get(g.lotId) ?? this.houseRow(seed), seed), undefined, r.y ?? ground);
    }
    real?.blocks.forEach((b, i) => place(`block-${i}`, b.x, b.z, 0, 1, b.exam ? this.examRow() : this.blockRow(b.seed), undefined, b.y, 1.6));
    if (layout.school) place('school', layout.school.x, layout.school.z, layout.school.rotation, 1, this.schoolRow());

    const texture = new THREE.DataTexture(palette, SLOT_COUNT * TEXELS, count, THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    this.uniforms.housePalette.value = texture;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    for (const g of geometries.values()) g.dispose();
    const culler = new BatchCuller(mesh, this.instances.map((i) => i.id), (id) => first.get(id)!);
    for (const inst of this.instances) culler.mask[inst.id] = PASS_MAIN | PASS_SHADOWS;
    this.culler = culler;
    const render = mesh.onBeforeRender.bind(mesh);
    const shadow = mesh.onBeforeShadow.bind(mesh);
    mesh.onBeforeRender = (...args) => { culler.prepare(args[2], PASS_MAIN); render(...args); };
    mesh.onBeforeShadow = (...args) => { culler.prepare(args[3], PASS_SHADOW); shadow(...args); };
    this.mesh = mesh;
    this.group.add(mesh);
    const exam = real?.blocks.find((b) => b.exam);
    if (exam) this.group.add(examSign(exam));
  }

  private layerIndex(name: LayerName): number {
    return Math.max(0, this.layers.indexOf(name));
  }

  /** A slot's two texels. `colour` is the wanted final colour (linear); textured layers are divided by their level. */
  private slot(row: Row, slot: number, colour: readonly number[], layer: LayerName | null, rough: number): void {
    const level = layer ? [this.uniforms.houseLevel.value.x, this.uniforms.houseLevel.value.y, this.uniforms.houseLevel.value.z, this.uniforms.houseLevel.value.w][this.layerIndex(layer)]! : 1;
    const o = slot * TEXELS * 4;
    row[o] = colour[0]! / level; row[o + 1] = colour[1]! / level; row[o + 2] = colour[2]! / level;
    row[o + 3] = layer ? this.layerIndex(layer) : -1;
    row[o + 4] = rough;
  }

  /** Brick is tinted by multiplying its own colour, not by a target colour. */
  private brickSlot(row: Row, slot: number, multiply: readonly number[]): void {
    const o = slot * TEXELS * 4;
    row[o] = multiply[0]!; row[o + 1] = multiply[1]!; row[o + 2] = multiply[2]!;
    row[o + 3] = this.layerIndex('brick');
    row[o + 4] = ROUGH.wall;
  }

  private wall(row: Row, slot: number, layer: LayerName, siding: string, stucco: string, brick: readonly number[]): void {
    if (layer === 'brick') this.brickSlot(row, slot, brick);
    else this.slot(row, slot, linear(layer === 'siding' ? siding : stucco), layer, ROUGH.wall);
  }

  private houseRow(seed: number): Row {
    const r = rng(seed ^ 0x70a1e7);
    const row = new Float32Array(SLOT_COUNT * TEXELS * 4);
    let w = r() * SCHEMES.reduce((s, x) => s + x.weight, 0);
    const scheme = SCHEMES.find((x) => (w -= x.weight) < 0) ?? SCHEMES[0]!;
    const siding = pick(SIDING, r), stucco = pick(STUCCO, r), brick = pick(BRICK, r);
    this.wall(row, SLOT.accent, scheme.accent, siding, stucco, brick);
    // Two-tone houses: the cladding takes its own colour when both are the same layer, a third of the time.
    const siding2 = scheme.accent === scheme.cladding && r() < 0.35 ? pick(SIDING, r) : siding;
    this.wall(row, SLOT.cladding, scheme.cladding, siding2, stucco, brick);
    this.slot(row, SLOT.roof, linear(pick(ROOF, r)), 'shingles', ROUGH.roof);
    this.slot(row, SLOT.trim, linear(pick(TRIM, r)), null, ROUGH.trim);
    this.slot(row, SLOT.glass, linear(GLASS), null, 0.08);
    this.slot(row, SLOT.metal, linear('#1d1d1e'), null, ROUGH.metal);
    this.slot(row, SLOT.slab, linear('#9c9a94'), null, ROUGH.slab);
    this.slot(row, SLOT.door, linear(pick(GARAGE_DOOR, r)), null, ROUGH.door);
    return row;
  }

  /** A garage matches its house: its walls are the house's main walls, with the same roof and trim. */
  private garageRow(house: Row, seed: number): Row {
    const r = rng(seed ^ 0x6a7a6e);
    const row = house.slice();
    this.slot(row, SLOT.door, linear(pick(GARAGE_DOOR, r)), null, ROUGH.door);
    return row;
  }

  /** A downtown or mid-size block: brick or stucco in a muted colour, a dark flat roof, pale trim. */
  private blockRow(seed: number): Row {
    const r = rng(seed ^ 0xb10c);
    const row = new Float32Array(SLOT_COUNT * TEXELS * 4);
    const stucco = pick(STUCCO, r), brick = pick(BRICK, r), layer: LayerName = r() < 0.55 ? 'brick' : 'stucco';
    this.wall(row, SLOT.accent, layer, stucco, stucco, brick);
    this.wall(row, SLOT.cladding, layer, stucco, stucco, brick);
    this.slot(row, SLOT.roof, linear('#3a3a3a'), null, 0.9);
    this.slot(row, SLOT.trim, linear(pick(TRIM, r)), null, ROUGH.trim);
    this.slot(row, SLOT.glass, linear(GLASS), null, 0.08);
    this.slot(row, SLOT.metal, linear('#3a3632'), null, ROUGH.metal);
    this.slot(row, SLOT.slab, linear('#9c9a94'), null, ROUGH.slab);
    this.slot(row, SLOT.door, linear('#3b3128'), null, 0.4);
    return row;
  }

  /** The driver exam centre: plain pale stucco with a dark blue canopy and trim. Generic: no name, no logo. */
  private examRow(): Row {
    const row = new Float32Array(SLOT_COUNT * TEXELS * 4);
    this.slot(row, SLOT.accent, linear('#d9d4c8'), 'stucco', ROUGH.wall);
    this.slot(row, SLOT.cladding, linear('#d9d4c8'), 'stucco', ROUGH.wall);
    this.slot(row, SLOT.roof, linear('#3a3a3a'), null, 0.9);
    this.slot(row, SLOT.trim, linear('#1f3a5f'), null, 0.6);
    this.slot(row, SLOT.glass, linear(GLASS), null, 0.08);
    this.slot(row, SLOT.metal, linear('#2a2a2c'), null, ROUGH.metal);
    this.slot(row, SLOT.slab, linear('#9c9a94'), null, ROUGH.slab);
    this.slot(row, SLOT.door, linear('#22364f'), null, 0.3);
    return row;
  }

  private schoolRow(): Row {
    const row = new Float32Array(SLOT_COUNT * TEXELS * 4);
    this.brickSlot(row, SLOT.accent, [0.5, 0.42, 0.38]);
    this.brickSlot(row, SLOT.cladding, [0.5, 0.42, 0.38]);
    this.slot(row, SLOT.roof, linear('#3a3a3a'), null, 0.9);
    this.slot(row, SLOT.trim, linear('#d3cec4'), null, 0.7);
    this.slot(row, SLOT.glass, linear(GLASS), null, 0.08);
    this.slot(row, SLOT.metal, linear('#3a3632'), null, ROUGH.metal);
    this.slot(row, SLOT.slab, linear('#9c9a94'), null, ROUGH.slab);
    this.slot(row, SLOT.door, linear('#3b3128'), null, 0.4);
    return row;
  }
}

/** The board over the exam centre's doors. Generic words only: no agency name, no logo. */
function examSign(b: RealBlock): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#1f3a5f';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#f2f0ea';
  g.font = '600 76px system-ui, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('DRIVER EXAM CENTRE', canvas.width / 2, canvas.height / 2 + 4);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 0.8), new THREE.MeshStandardMaterial({ map, roughness: 0.7, metalness: 0 }));
  mesh.name = 'exam-sign';
  const a = b.front.a, e = b.front.b, l = Math.hypot(e[0] - a[0], e[1] - a[1]) || 1;
  const out: [number, number] = [(e[1] - a[1]) / l, -(e[0] - a[0]) / l];
  // On the wall above the canopy, facing the street.
  mesh.position.set(b.x + (a[0] + e[0]) / 2 + out[0] * 0.08, b.y + 4.1, b.z + (a[1] + e[1]) / 2 + out[1] * 0.08);
  mesh.rotation.y = Math.atan2(out[0], out[1]);
  return mesh;
}

const garageKey = (width: number, depth: number): string => `garage-${width.toFixed(2)}x${depth.toFixed(2)}`;

/** A loaded mesh's geometry in plain float attributes with its node transform applied (the file stores positions
    packed into small integers and scaled back by the node). Keeps position, normal and _slot. */
function unpack(source: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = source.getAttribute('position'), nrm = source.getAttribute('normal'), slot = source.getAttribute('_slot');
  const p = new Float32Array(pos.count * 3), n = new Float32Array(pos.count * 3), s = new Float32Array(pos.count);
  const v = new THREE.Vector3(), normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    p.set([v.x, v.y, v.z], i * 3);
    v.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
    n.set([v.x, v.y, v.z], i * 3);
    s[i] = slot.getX(i);
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('_slot', new THREE.BufferAttribute(s, 1));
  g.setIndex(Array.from(source.getIndex()!.array));
  return g;
}
