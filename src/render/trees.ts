import * as THREE from 'three';
import type { QualityTuning, RenderTuning } from '../config/tuning';
import type { World } from '../world/types';
import type { Assets, TreeTextures } from './assets';
import type { HouseModelInfo, Layout } from './houseLayout';
import { layoutTrees, type TreePlacement, type TreeSpecies } from './treeLayout';

/* Trees and shrubs (R5 stage (c)): every tree in the street is one bark BatchedMesh and one leaf BatchedMesh, so all
   of them cost two draw calls in each pass (main view, each shadow cascade, each mirror), and each tree is still
   culled on its own.

   - Detail: each tree shows the level that suits its distance from the camera (`treeLodNear`, `treeLodFar`, scaled by
     its height), switched per instance; the far level of an elm or spruce is a thinned crown, of a maple or lilac the
     pack's billboard. Shrubs and hedges are not drawn past `treeShrubRange`.
   - Leaves: one texture array of leaf cards and one of billboards, chosen per vertex (`_layer`). Alpha is tested, with
     alpha-to-coverage under MSAA for soft edges, and thickened with distance so far crowns keep their fill. The shadow
     pass tests the same alpha, so leaves cast dappled shadows, not cards.
   - Wind: trunks bend more the higher up, leaves flutter; the shadows move with them. Off on the Low preset. */

const VERTEX_DECLARE = /* glsl */ `
attribute float _layer;
uniform float treeTime;
uniform vec4 treeWind;      // sway strength (0 = still), leaf flutter, direction x, direction z
varying vec2 vTreeUv;
varying float vTreeLayer;
vec3 treeWindOffset( vec3 world, vec3 origin, float leaves ) {
  float h = max( world.y - origin.y, 0.0 );
  float phase = dot( origin.xz, vec2( 0.071, 0.113 ) );
  float gust = 0.55 + 0.45 * sin( treeTime * 0.23 + phase * 0.3 );
  float sway = ( sin( treeTime * 1.05 + phase ) * 0.7 + sin( treeTime * 2.31 + phase * 1.7 ) * 0.3 ) * gust + 0.35;
  float bend = treeWind.x * sway * pow( h * 0.1, 1.5 ) * 0.11;
  vec3 offset = vec3( treeWind.z, 0.0, treeWind.w ) * bend;
  float flutter = treeWind.y * leaves * min( h * 0.15, 1.0 ) * 0.035 * gust;
  offset += flutter * vec3( sin( treeTime * 6.1 + dot( world, vec3( 1.3, 1.7, 1.1 ) ) ), 0.6 * sin( treeTime * 7.3 + dot( world, vec3( 1.9, 0.7, 1.3 ) ) ), sin( treeTime * 5.3 + dot( world, vec3( 0.9, 1.5, 1.7 ) ) ) );
  return offset;
}
`;
/** Replaces three's project_vertex: the same, with the wind added in world space (the meshes sit at the origin). */
const projectVertex = (leaves: boolean): string => /* glsl */ `
vTreeUv = uv;
vTreeLayer = _layer;
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
  mvPosition.xyz += treeWindOffset( mvPosition.xyz, batchingMatrix[ 3 ].xyz, ${leaves ? '1.0' : '0.0'} );
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;
const FRAGMENT_DECLARE = /* glsl */ `
uniform highp sampler2DArray treeBark;
uniform highp sampler2DArray treeCards;
uniform highp sampler2DArray treeBillboards;
uniform vec4 treeLeaf;      // brightness, saturation, alpha cut-off, alpha thickening per mip level
uniform vec2 treeExtra;     // number of card layers, bark brightness
varying vec2 vTreeUv;
varying float vTreeLayer;
float treeMip( vec2 uv, vec2 size ) {
  vec2 dx = dFdx( uv * size ), dy = dFdy( uv * size );
  return max( 0.0, 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) ) );
}
vec4 treeLeafTexel() {
  float layer = floor( vTreeLayer + 0.5 );
  vec4 t;
  float mip;
  if ( layer < treeExtra.x - 0.5 ) {
    t = texture( treeCards, vec3( vTreeUv, layer ) );
    mip = treeMip( vTreeUv, vec2( textureSize( treeCards, 0 ).xy ) );
  } else {
    t = texture( treeBillboards, vec3( vTreeUv, layer - treeExtra.x ) );
    mip = treeMip( vTreeUv, vec2( textureSize( treeBillboards, 0 ).xy ) );
  }
  // Mipmaps average a leaf's edge with the clear space round it, so a far crown would thin out: lift alpha per level.
  t.a = clamp( t.a * ( 1.0 + mip * treeLeaf.w ), 0.0, 1.0 );
  return t;
}
`;
const LEAF_COLOUR = /* glsl */ `
{
  vec4 t = treeLeafTexel();
  vec3 c = mix( vec3( dot( t.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), t.rgb, treeLeaf.y );
  diffuseColor.rgb *= c * treeLeaf.x;
  diffuseColor.a = t.a;
}
`;
const BARK_COLOUR = /* glsl */ `
diffuseColor.rgb *= texture( treeBark, vec3( vTreeUv, floor( vTreeLayer + 0.5 ) ) ).rgb * treeExtra.y;
`;
/** Leaf normals are bent outward from the crown by `npm run assets`: keep them on both faces of a card. */
const LEAF_NORMAL = /* glsl */ `
#include <normal_fragment_begin>
normal = normalize( vNormal );
`;
const DEPTH_ALPHA = /* glsl */ `
diffuseColor.a = treeLeafTexel().a;
`;

type Shader = { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string };

function placeholderArray(rgba: [number, number, number, number]): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint8Array(rgba), 1, 1, 1);
  t.needsUpdate = true;
  return t;
}

/** One level of one variant: the geometry ids in the two meshes (-1 if the level has no bark). */
interface Level { bark: number; leaves: number }

interface Instance {
  placement: TreePlacement;
  species: TreeSpecies;
  levels: Level[];
  /** Height in metres, for scaling the detail distances. */
  height: number;
  shrub: boolean;
  bark: number;
  leaves: number;
  level: number;
  visible: boolean;
}

export class Trees {
  readonly group = new THREE.Group();
  private readonly uniforms = {
    treeTime: { value: 0 },
    treeWind: { value: new THREE.Vector4(0, 0, 1, 0) },
    treeBark: { value: placeholderArray([110, 95, 80, 255]) as THREE.Texture },
    treeCards: { value: placeholderArray([70, 100, 50, 0]) as THREE.Texture },
    treeBillboards: { value: placeholderArray([70, 100, 50, 0]) as THREE.Texture },
    treeLeaf: { value: new THREE.Vector4(1, 1, 0.42, 0.3) },
    treeExtra: { value: new THREE.Vector2(5, 0.75) },
  };
  private readonly barkMaterial: THREE.MeshStandardMaterial;
  private readonly leafMaterial: THREE.MeshStandardMaterial;
  private readonly barkDepth: THREE.MeshDepthMaterial;
  private readonly leafDepth: THREE.MeshDepthMaterial;
  private bark: THREE.BatchedMesh | null = null;
  private leaves: THREE.BatchedMesh | null = null;
  private instances: Instance[] = [];
  private textures: TreeTextures | null = null;
  private sizeIndex = -1;
  private readonly lastCamera = new THREE.Vector3(Infinity, 0, 0);
  private lastLod = '';
  placements: TreePlacement[] = [];

  constructor(private readonly world: World) {
    const patchLit = (leaves: boolean) => (shader: Shader): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <project_vertex>', projectVertex(leaves));
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLARE}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${leaves ? LEAF_COLOUR : BARK_COLOUR}`);
      if (leaves) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', LEAF_NORMAL);
    };
    this.barkMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    this.barkMaterial.userData.patch = patchLit(false);
    this.barkMaterial.customProgramCacheKey = () => 'tree-bark';
    this.leafMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.42 });
    this.leafMaterial.userData.patch = patchLit(true);
    this.leafMaterial.customProgramCacheKey = () => 'tree-leaves';

    const patchDepth = (leaves: boolean) => (shader: Shader): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <project_vertex>', projectVertex(leaves));
      if (leaves) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLARE}`)
          .replace('#include <alphatest_fragment>', `${DEPTH_ALPHA}\n#include <alphatest_fragment>`);
      }
    };
    this.barkDepth = new THREE.MeshDepthMaterial();
    this.barkDepth.onBeforeCompile = patchDepth(false);
    this.barkDepth.customProgramCacheKey = () => 'tree-bark-depth';
    this.leafDepth = new THREE.MeshDepthMaterial();
    this.leafDepth.onBeforeCompile = patchDepth(true);
    this.leafDepth.customProgramCacheKey = () => 'tree-leaves-depth';
  }

  /** Fetch the tree file and textures, then plant the street around the houses already laid out. */
  async load(assets: Assets, sizeIndex: number, houses: Layout, houseModels: HouseModelInfo[], onProgress: (fraction: number) => void = () => {}): Promise<void> {
    const [scene] = await Promise.all([
      assets.model('trees', (f) => onProgress(f * 0.6)),
      this.loadTextures(assets, sizeIndex, (f) => onProgress(0.6 + f * 0.4)),
    ]);
    this.build(scene, houses, houseModels);
    onProgress(1);
  }

  async loadTextures(assets: Assets, sizeIndex: number, onProgress?: (fraction: number) => void): Promise<void> {
    if (sizeIndex === this.sizeIndex) return;
    this.sizeIndex = sizeIndex;
    const set = await assets.treeTextures(sizeIndex, onProgress);
    if (sizeIndex !== this.sizeIndex) { for (const t of [set.bark, set.cards, set.billboards]) t.dispose(); return; }
    const old = this.textures;
    this.textures = set;
    this.uniforms.treeBark.value = set.bark;
    this.uniforms.treeCards.value = set.cards;
    this.uniforms.treeBillboards.value = set.billboards;
    this.uniforms.treeExtra.value.x = set.cardLayers;
    if (old) for (const t of [old.bark, old.cards, old.billboards]) t.dispose();
  }

  /** Per frame: wind, looks, and each tree's detail level for the camera's position. */
  update(t: RenderTuning, q: QualityTuning, camera: THREE.Vector3, time: number): void {
    const sway = q.treeSway === 1;
    const bearing = (t.treeWindDirDeg * Math.PI) / 180;
    // Wind blows from the bearing: toward bearing + 180. x = east, z = south.
    this.uniforms.treeWind.value.set(sway ? t.treeWind : 0, sway ? t.treeFlutter : 0, -Math.sin(bearing), Math.cos(bearing));
    this.uniforms.treeTime.value = time;
    this.uniforms.treeLeaf.value.set(t.treeLeafBrightness, t.treeLeafSaturation, t.treeAlphaCut, t.treeMipAlpha);
    this.uniforms.treeExtra.value.y = t.treeBarkBrightness;
    if (this.leafMaterial.alphaTest !== t.treeAlphaCut) this.leafMaterial.alphaTest = t.treeAlphaCut;
    // Alpha-to-coverage only helps with MSAA; without it, it would draw a card's faint fringe solid.
    const a2c = q.antialiasing === 2;
    if (this.leafMaterial.alphaToCoverage !== a2c) { this.leafMaterial.alphaToCoverage = a2c; this.leafMaterial.needsUpdate = true; }
    this.updateLevels(t, camera);
  }

  private updateLevels(t: RenderTuning, camera: THREE.Vector3): void {
    const bark = this.bark, leaves = this.leaves;
    if (!bark || !leaves) return;
    const key = `${t.treeLodNear}/${t.treeLodFar}/${t.treeShrubRange}`;
    if (key === this.lastLod && camera.distanceToSquared(this.lastCamera) < 1) return;
    this.lastLod = key;
    this.lastCamera.copy(camera);
    for (const inst of this.instances) {
      const p = inst.placement;
      const d = Math.hypot(p.x - camera.x, p.z - camera.z);
      const visible = !inst.shrub || d < t.treeShrubRange;
      // Distances are for a 10 m tree; a taller tree keeps its detail further out, a shrub drops it sooner.
      const k = Math.max(0.45, Math.sqrt(inst.height / 10));
      const near = t.treeLodNear * k, far = t.treeLodFar * k;
      // A band either side of each switch, so a tree at the edge does not flick between levels.
      const band = inst.level === 0 ? 1.06 : 0.94;
      const band2 = inst.level <= 1 ? 1.06 : 0.94;
      let level = d < near * band ? 0 : d < far * band2 ? 1 : 2;
      level = Math.min(level, inst.levels.length - 1);
      if (level !== inst.level) {
        inst.level = level;
        const l = inst.levels[level]!;
        leaves.setGeometryIdAt(inst.leaves, l.leaves);
        if (l.bark >= 0) bark.setGeometryIdAt(inst.bark, l.bark);
      }
      const barkVisible = visible && inst.levels[inst.level]!.bark >= 0;
      if (visible !== inst.visible) { inst.visible = visible; leaves.setVisibleAt(inst.leaves, visible); }
      if (bark.getVisibleAt(inst.bark) !== barkVisible) bark.setVisibleAt(inst.bark, barkVisible);
    }
  }

  private build(scene: THREE.Object3D, houses: Layout, houseModels: HouseModelInfo[]): void {
    scene.updateMatrixWorld(true);
    const geometries = new Map<string, THREE.BufferGeometry>();
    const species = new Map<string, TreeSpecies>();
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const extras = o.userData as TreeSpecies & { level: number; part: string };
      // Keyed from the extras: the loader strips the '/' from node names.
      geometries.set(`${extras.variant}/${extras.level}/${extras.part}`, unpack(o.geometry as THREE.BufferGeometry, o.matrixWorld));
      if (extras.level === 0 && extras.part === 'leaves') species.set(extras.variant, { ...extras });
    });
    this.placements = layoutTrees(this.world, houses, houseModels, [...species.values()]);

    const vertexCount = (part: string): [number, number] => {
      let v = 0, i = 0;
      for (const [name, g] of geometries) if (name.endsWith(`/${part}`)) { v += g.getAttribute('position').count; i += g.getIndex()!.count; }
      return [v, i];
    };
    const count = Math.max(1, this.placements.length);
    const bark = new THREE.BatchedMesh(count, ...vertexCount('bark'), this.barkMaterial);
    const leaves = new THREE.BatchedMesh(count, ...vertexCount('leaves'), this.leafMaterial);
    bark.name = 'tree-bark';
    leaves.name = 'tree-leaves';
    bark.customDepthMaterial = this.barkDepth;
    leaves.customDepthMaterial = this.leafDepth;
    leaves.userData.noAO = true;   // see-through cards would darken the ambient occlusion as solid boards
    const ids = new Map<string, number>();
    for (const [name, g] of geometries) ids.set(name, (name.endsWith('/bark') ? bark : leaves).addGeometry(g));
    const levelsOf = (variant: string, n: number): Level[] =>
      Array.from({ length: n }, (_, i) => ({ bark: ids.get(`${variant}/${i}/bark`) ?? -1, leaves: ids.get(`${variant}/${i}/leaves`)! }));

    const ground = this.world.road.grassHeight;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3();
    const colour = new THREE.Color(), barkColour = new THREE.Color();
    // Some trees run yellower or bluer, lighter or darker, as real ones do.
    const leafTints = [new THREE.Color('#fbfff0'), new THREE.Color('#eef8e8'), new THREE.Color('#fff6dc'), new THREE.Color('#e6f2ea')];
    this.instances = [];
    for (const p of this.placements) {
      const sp = species.get(p.variant)!;
      const levels = levelsOf(p.variant, (sp as TreeSpecies & { levels: number }).levels ?? 3);
      const first = levels[levels.length - 1]!;   // start at the far level; the first update picks the right one
      const leafId = leaves.addInstance(first.leaves);
      const barkId = bark.addInstance(levels.find((l) => l.bark >= 0)?.bark ?? ids.get(`${p.variant}/0/bark`)!);
      m.compose(v.set(p.x, ground, p.z), q.setFromAxisAngle(up, p.rotation), s.set(p.scale * p.spread, p.scale, p.scale * p.spread));
      leaves.setMatrixAt(leafId, m);
      bark.setMatrixAt(barkId, m);
      const tint = leafTints[Math.floor(p.tint * leafTints.length) % leafTints.length]!;
      colour.copy(tint).multiplyScalar(0.88 + ((p.tint * 7.31) % 1) * 0.22);
      leaves.setColorAt(leafId, colour);
      // Grey-brown, lighter or darker per tree (the bark scans are greyer than prairie elm and maple bark).
      barkColour.setRGB(0.8, 0.72, 0.64).multiplyScalar(0.85 + ((p.tint * 3.7) % 1) * 0.3);
      bark.setColorAt(barkId, barkColour);
      bark.setVisibleAt(barkId, first.bark >= 0);
      this.instances.push({ placement: p, species: sp, levels, height: sp.height * p.scale, shrub: p.role === 'shrub' || p.role === 'hedge', bark: barkId, leaves: leafId, level: levels.length - 1, visible: true });
    }
    for (const mesh of [bark, leaves]) {
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
    for (const g of geometries.values()) g.dispose();
    this.bark = bark;
    this.leaves = leaves;
    this.lastLod = '';
  }
}

/** A loaded mesh's geometry as plain float attributes with its node transform applied (the file stores positions
    packed into small integers and scaled back by the node). Keeps position, normal, uv and _layer. */
function unpack(source: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = source.getAttribute('position'), nrm = source.getAttribute('normal'), uv = source.getAttribute('uv'), layer = source.getAttribute('_layer');
  const p = new Float32Array(pos.count * 3), n = new Float32Array(pos.count * 3), t = new Float32Array(pos.count * 2), l = new Float32Array(pos.count);
  const v = new THREE.Vector3(), normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    p.set([v.x, v.y, v.z], i * 3);
    v.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
    n.set([v.x, v.y, v.z], i * 3);
    t[i * 2] = uv.getX(i);
    t[i * 2 + 1] = uv.getY(i);
    l[i] = layer.getX(i);
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(t, 2));
  g.setAttribute('_layer', new THREE.BufferAttribute(l, 1));
  g.setIndex(Array.from(source.getIndex()!.array));
  return g;
}
