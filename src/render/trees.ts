import * as THREE from 'three';
import type { QualityTuning, RenderTuning } from '../config/tuning';
import type { Grid } from '../world/types';
import type { Assets, TreeTextures } from './assets';
import type { HouseModelInfo, TownLayout } from './houseLayout';
import { townTrees, treeSize, type TreePlacement, type TreeSpecies } from './treeLayout';
import { detailLevel, fadeCodes, shadowCascades } from './treeLod';
import { BatchCuller, PASS_MAIN, PASS_SHADOW } from './batchCull';

/* Trees and shrubs (R5 stage (c)): every tree in the street is one bark BatchedMesh and one leaf BatchedMesh, so all
   of them cost two draw calls in each pass (main view, each shadow cascade, each mirror), and each tree is still
   culled on its own.

   - Detail: each tree shows the level that suits its distance from the camera (`treeLodNear`, `treeLodFar`, scaled by
     its height); the far level is a billboard (the packs' own, or baked by `npm run assets` for the elm and spruce).
     Shrubs and hedges are not drawn past `treeShrubRange`. Every tree has two instances: across a band either side of
     each switch (`treeLodFade`) both levels are drawn, each keeping its share of a screen-space dither pattern that
     the other leaves out, so one level gives way to the next with no snap.
   - Shadows: each pass picks its own trees. The far level casts none. Every other tree is drawn only into the
     cascades its shadow can fall in (from the sun's direction and the cascade's depth range), so a tree beyond the
     middle distance goes into the far cascade only.
   - Each tree is turned, tilted, stretched across and sometimes mirrored (treeLayout.ts), so one model repeats less.
   - Leaves: one texture array of leaf cards and one of billboards, chosen per vertex (`_layer`). Alpha is tested, with
     alpha-to-coverage under MSAA for soft edges, and thickened with distance so far crowns keep their fill. The shadow
     pass tests the same alpha, so leaves cast dappled shadows, not cards.
   - Wind: trunks bend more the higher up, leaves flutter; the shadows move with them. Off on the Low preset. */

const VERTEX_DECLARE = /* glsl */ `
// The leaves' depth pre-pass and lit pass must put every vertex at exactly the same depth (the lit pass tests EQUAL).
invariant gl_Position;
attribute float _layer;
varying float vTreeFade;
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
const projectVertex = (leaves: boolean, lit: boolean): string => /* glsl */ `
vTreeUv = uv;
vTreeLayer = _layer;
// The instance colour's alpha carries the cross-fade (see FADE), not see-through-ness.
#ifdef USE_BATCHING_COLOR
  vTreeFade = getBatchingColor( getIndirectIndex( gl_DrawID ) ).a;
  ${lit ? 'vColor.a = 1.0;' : ''}
#else
  vTreeFade = 1.0;
#endif
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
  mvPosition.xyz += treeWindOffset( mvPosition.xyz, batchingMatrix[ 3 ].xyz, ${leaves ? '1.0' : '0.0'} );
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;
/** Cross-fade: a fade value f in [0, 1) keeps the pixels whose dither is below f; 1 + f keeps those at or above f;
    exactly 1 keeps all. The two instances of a fading tree get f and 1 + f, so between them every pixel is drawn once. */
const FADE_DECLARE = /* glsl */ `
varying float vTreeFade;
void treeFadeClip() {
  if ( vTreeFade > 0.999 && vTreeFade < 1.001 ) return;
  float dither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  if ( vTreeFade < 1.0 ? dither >= vTreeFade : dither < vTreeFade - 1.0 ) discard;
}
`;
const FADE_CLIP = '#include <clipping_planes_fragment>\ntreeFadeClip();';
/** With the depth pre-pass on, the pre-pass has already cut the fade and the leaf outline: the lit pass discards nothing. */
const LEAF_FADE_CLIP = '#include <clipping_planes_fragment>\n#ifndef TREE_DEPTH_DONE\ntreeFadeClip();\n#endif';
const FRAGMENT_DECLARE = /* glsl */ `
uniform highp sampler2DArray treeBark;
uniform highp sampler2DArray treeCards;
uniform highp sampler2DArray treeBillboards;
uniform vec4 treeLeaf;      // brightness, saturation, alpha cut-off, alpha thickening per mip level
uniform vec4 treeExtra;     // number of card layers, bark brightness, deeper summer green (0 to 1)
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
  // Toward a deeper summer green: less red and blue, so sunlit tops do not wash out pale yellow.
  c *= mix( vec3( 1.0 ), vec3( 0.78, 0.95, 0.62 ), treeExtra.z );
  diffuseColor.rgb *= c * treeLeaf.x;
  diffuseColor.a = t.a;
}
`;
const BARK_COLOUR = /* glsl */ `
diffuseColor.rgb *= texture( treeBark, vec3( vTreeUv, floor( vTreeLayer + 0.5 ) ) ).rgb * treeExtra.y;
`;
/** Leaf normals are bent outward from the crown by `npm run assets`: keep them on both faces of a card. Bark too: a
    mirrored tree's faces wind the other way, so the face side would point its normals inward. */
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

/** One of a tree's two instances (the same id in both meshes' order of adding). */
interface Slot {
  leaves: number;
  bark: number;
  /** Detail level shown, or -1 before the first update. */
  level: number;
  /** Cross-fade code (see FADE_DECLARE); 1 = whole. */
  fade: number;
  /** Drawn in the main view. */
  on: boolean;
  /** Bit i: drawn into shadow cascade i. */
  shadow: number;
}

interface Instance {
  placement: TreePlacement;
  levels: Level[];
  /** Height and widest crown radius in metres, for the detail distances and the shadow's reach. */
  height: number;
  crown: number;
  shrub: boolean;
  tint: THREE.Color;
  barkTint: THREE.Color;
  slots: [Slot, Slot];
}

/** What the shadow passes need to know about the cascades: their cameras and depth ranges along the view (m). */
export interface CascadeInfo { cameras: THREE.Camera[]; ranges: Array<[number, number]> }


export class Trees {
  readonly group = new THREE.Group();
  private readonly uniforms = {
    treeTime: { value: 0 },
    treeWind: { value: new THREE.Vector4(0, 0, 1, 0) },
    treeBark: { value: placeholderArray([110, 95, 80, 255]) as THREE.Texture },
    treeCards: { value: placeholderArray([70, 100, 50, 0]) as THREE.Texture },
    treeBillboards: { value: placeholderArray([70, 100, 50, 0]) as THREE.Texture },
    treeLeaf: { value: new THREE.Vector4(1, 1, 0.42, 0.3) },
    treeExtra: { value: new THREE.Vector4(5, 0.75, 0.5, 0) },
  };
  private readonly barkMaterial: THREE.MeshStandardMaterial;
  private readonly leafMaterial: THREE.MeshStandardMaterial;
  /** Depth only, drawn just before the lit leaves (see LEAF_FADE_CLIP and setPrepass). */
  private readonly leafPrepass: THREE.MeshBasicMaterial;
  private prepassOn = false;
  private readonly barkDepth: THREE.MeshDepthMaterial;
  private readonly leafDepth: THREE.MeshDepthMaterial;
  private bark: THREE.BatchedMesh | null = null;
  private leaves: THREE.BatchedMesh | null = null;
  private instances: Instance[] = [];
  private textures: TreeTextures | null = null;
  private sizeIndex = -1;
  private cascades: CascadeInfo = { cameras: [], ranges: [] };
  /** Pick the trees each pass draws, one per mesh (see setSlot for the bits). */
  private barkCuller: BatchCuller | null = null;
  private leafCuller: BatchCuller | null = null;
  private readonly colour = new THREE.Vector4();
  placements: TreePlacement[] = [];

  /** `real` plants a real map's trees in place of the practice town's. */
  constructor(private readonly world: Grid, private readonly real?: (species: TreeSpecies[]) => TreePlacement[]) {
    const patchLit = (leaves: boolean) => (shader: Shader): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <project_vertex>', projectVertex(leaves, true));
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FADE_DECLARE}\n${FRAGMENT_DECLARE}`)
        .replace('#include <clipping_planes_fragment>', leaves ? LEAF_FADE_CLIP : FADE_CLIP)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${leaves ? LEAF_COLOUR : BARK_COLOUR}`)
        .replace('#include <normal_fragment_begin>', LEAF_NORMAL);
    };
    this.barkMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    this.barkMaterial.userData.patch = patchLit(false);
    this.barkMaterial.customProgramCacheKey = () => 'tree-bark';
    // Leaves are alpha-tested cards. Discarding pixels stops the GPU from skipping hidden ones early, so without help
    // every layer of a crown is lit in full. The pre-pass writes the leaves' depth with a cheap shader (alpha test and
    // fade only); the lit pass then draws only where its depth is EQUAL: one lit pixel per screen pixel. Made before the
    // lit material so its lower id sorts it first. Two geometry groups on the leaf BatchedMesh draw it twice.
    this.leafPrepass = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, alphaTest: 0.42 });
    this.leafPrepass.onBeforeCompile = (shader): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <project_vertex>', projectVertex(true, false));
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FADE_DECLARE}${FRAGMENT_DECLARE}`)
        .replace('#include <clipping_planes_fragment>', FADE_CLIP)
        .replace('#include <alphatest_fragment>', `${DEPTH_ALPHA}\n#include <alphatest_fragment>`);
    };
    this.leafPrepass.customProgramCacheKey = () => 'tree-leaves-prepass';
    this.leafMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.42 });
    this.leafMaterial.userData.patch = patchLit(true);
    this.leafMaterial.customProgramCacheKey = () => 'tree-leaves';

    const patchDepth = (leaves: boolean) => (shader: Shader): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <project_vertex>', projectVertex(leaves, false));
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FADE_DECLARE}${leaves ? FRAGMENT_DECLARE : ''}`)
        .replace('#include <clipping_planes_fragment>', FADE_CLIP);
      if (leaves) shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `${DEPTH_ALPHA}\n#include <alphatest_fragment>`);
    };
    this.barkDepth = new THREE.MeshDepthMaterial();
    this.barkDepth.onBeforeCompile = patchDepth(false);
    this.barkDepth.customProgramCacheKey = () => 'tree-bark-depth';
    this.leafDepth = new THREE.MeshDepthMaterial();
    this.leafDepth.onBeforeCompile = patchDepth(true);
    this.leafDepth.customProgramCacheKey = () => 'tree-leaves-depth';
  }

  /** Fetch the tree file and textures, then plant the street around the houses already laid out. */
  async load(assets: Assets, sizeIndex: number, houses: TownLayout | null, houseModels: HouseModelInfo[], onProgress: (fraction: number) => void = () => {}): Promise<void> {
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

  /** Per frame: wind, looks, each tree's detail level and fade for the camera, and which shadow cascades it is drawn
      into. `towardSun`: unit vector to the sun. */
  update(t: RenderTuning, q: QualityTuning, camera: THREE.Camera, time: number, towardSun: THREE.Vector3, cascades: CascadeInfo): void {
    const sway = q.treeSway === 1;
    const bearing = (t.treeWindDirDeg * Math.PI) / 180;
    // Wind blows from the bearing: toward bearing + 180. x = east, z = south.
    this.uniforms.treeWind.value.set(sway ? t.treeWind : 0, sway ? t.treeFlutter : 0, -Math.sin(bearing), Math.cos(bearing));
    this.uniforms.treeTime.value = time;
    this.uniforms.treeLeaf.value.set(t.treeLeafBrightness, t.treeLeafSaturation, t.treeAlphaCut, t.treeMipAlpha);
    this.uniforms.treeExtra.value.y = t.treeBarkBrightness;
    this.uniforms.treeExtra.value.z = t.treeLeafDeepen;
    // Alpha-to-coverage only helps with MSAA; without it, it would draw a card's faint fringe solid. Under MSAA the lit
    // pass needs the leaf alpha for its soft edges, so the depth pre-pass is used only without it.
    const a2c = q.antialiasing === 2;
    this.setPrepass(t.leafPrepass === 1 && !a2c, t.treeAlphaCut);
    if (this.leafMaterial.alphaToCoverage !== a2c) { this.leafMaterial.alphaToCoverage = a2c; this.leafMaterial.needsUpdate = true; }
    this.cascades = cascades;
    this.updateLevels(t, camera, towardSun, q.detailRange);
  }

  /** Switch the leaves' depth pre-pass. Off: one lit pass that tests alpha itself. On: the pre-pass tests alpha and
      writes depth; the lit pass tests nothing and draws where the depth is equal. */
  private setPrepass(on: boolean, alphaCut: number): void {
    const lit = this.leafMaterial, pre = this.leafPrepass;
    pre.alphaTest = alphaCut;
    const litCut = on ? 0 : alphaCut;
    if ((lit.alphaTest > 0) !== (litCut > 0)) lit.needsUpdate = true;
    lit.alphaTest = litCut;
    if (on === this.prepassOn || !this.leaves) return;
    this.prepassOn = on;
    pre.visible = on;
    lit.depthFunc = on ? THREE.EqualDepth : THREE.LessEqualDepth;
    lit.depthWrite = !on;
    if (on) lit.defines = { ...lit.defines, TREE_DEPTH_DONE: '' };
    else delete lit.defines?.TREE_DEPTH_DONE;
    lit.needsUpdate = true;
  }

  /** Levels, fades and shadow cascades for every tree. Cheap (a few arithmetic steps per tree), so it runs every
      frame; meshes and the colour texture are only touched where something changed. */
  private updateLevels(t: RenderTuning, camera: THREE.Camera, towardSun: THREE.Vector3, range: number): void {
    const bark = this.bark, leaves = this.leaves;
    if (!bark || !leaves) return;
    const cam = camera.position;
    const forward = camera.getWorldDirection(_forward);
    // Where a tree's shadow tip lands, per metre of height: away from the sun.
    const lift = Math.max(towardSun.y, 0.12);
    const shadowX = -towardSun.x / lift, shadowZ = -towardSun.z / lift;
    const ranges = this.cascades.ranges;
    for (const inst of this.instances) {
      const p = inst.placement;
      const d = Math.hypot(p.x - cam.x, p.z - cam.z);
      const visible = d < t.treeRange * range && (!inst.shrub || d < t.treeShrubRange * range);
      // Distances are for a 10 m tree; a taller tree keeps its detail further out, a shrub drops it sooner. The quality
      // preset's detail range scales them all.
      const k = Math.max(0.45, Math.sqrt(inst.height / 10)) * range;
      const { level, next, share } = detailLevel(d, [t.treeLodNear * k, t.treeLodFar * k], t.treeLodFade * k, inst.levels.length);
      // View depth of the trunk, and how far along the view its shadow reaches.
      const depth = (p.x - cam.x) * forward.x + (p.z - cam.z) * forward.z - cam.y * forward.y;
      const mask = shadowCascades(depth, (shadowX * forward.x + shadowZ * forward.z) * inst.height, inst.crown, ranges);
      const [fadeOut, fadeIn] = next >= 0 ? fadeCodes(share) : [1, 1];
      this.setSlot(inst, inst.slots[0], level, visible, fadeOut, mask);
      this.setSlot(inst, inst.slots[1], next >= 0 ? next : level, visible && next >= 0, fadeIn, mask);
    }
    this.barkCuller?.touch();
    this.leafCuller?.touch();
  }

  /** Point a slot at a level and fade, and say which passes draw it: the main view if it is on, and the shadow
      cascades its shadow reaches. */
  private setSlot(inst: Instance, slot: Slot, level: number, on: boolean, fade: number, mask: number): void {
    const bark = this.bark!, leaves = this.leaves!;
    // The far level is a billboard: it casts no shadow.
    const shadow = level === inst.levels.length - 1 ? 0 : mask;
    if (level !== slot.level) {
      slot.level = level;
      const l = inst.levels[level]!;
      leaves.setGeometryIdAt(slot.leaves, l.leaves);
      if (l.bark >= 0) bark.setGeometryIdAt(slot.bark, l.bark);
      slot.on = !on;   // the bark's bits depend on the level: set them again below
    }
    // Quantised, so the colour texture is not sent every frame for a change nobody can see.
    const f = Math.round(fade * 64) / 64;
    if (f !== slot.fade) {
      slot.fade = f;
      leaves.setColorAt(slot.leaves, this.colour.set(inst.tint.r, inst.tint.g, inst.tint.b, f));
      bark.setColorAt(slot.bark, this.colour.set(inst.barkTint.r, inst.barkTint.g, inst.barkTint.b, f));
    }
    if (on !== slot.on || shadow !== slot.shadow) {
      slot.on = on;
      slot.shadow = shadow;
      const bits = on ? PASS_MAIN | (shadow * PASS_SHADOW) : 0;
      this.leafCuller!.mask[slot.leaves] = bits;
      this.barkCuller!.mask[slot.bark] = inst.levels[level]!.bark < 0 ? 0 : bits;
    }
  }

  private build(scene: THREE.Object3D, houses: TownLayout | null, houseModels: HouseModelInfo[]): void {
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
    this.placements = this.real ? this.real([...species.values()]) : townTrees(this.world, houses!, houseModels, [...species.values()]);

    const vertexCount = (part: string): [number, number] => {
      let v = 0, i = 0;
      for (const [name, g] of geometries) if (name.endsWith(`/${part}`)) { v += g.getAttribute('position').count; i += g.getIndex()!.count; }
      return [v, i];
    };
    // Two instances per tree: the second draws the next level while the first fades out.
    const count = Math.max(1, this.placements.length) * 2;
    const bark = new THREE.BatchedMesh(count, ...vertexCount('bark'), this.barkMaterial);
    const leaves = new THREE.BatchedMesh(count, ...vertexCount('leaves'), [this.leafPrepass, this.leafMaterial] as unknown as THREE.Material);
    // Each group draws the whole batch (BatchedMesh ignores group ranges): the pre-pass, then the lit leaves.
    leaves.geometry.addGroup(0, Infinity, 0);
    leaves.geometry.addGroup(0, Infinity, 1);
    this.leafPrepass.visible = false;
    this.prepassOn = false;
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
    const m = new THREE.Matrix4(), turn = new THREE.Quaternion(), tilt = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const axis = new THREE.Vector3(), v = new THREE.Vector3(), s = new THREE.Vector3();
    // Some trees run bluer or greener, lighter or darker, as real ones do.
    const leafTints = [new THREE.Color('#f6fdea'), new THREE.Color('#eef8e8'), new THREE.Color('#f0f8e0'), new THREE.Color('#e6f2ea')];
    this.instances = [];
    for (const p of this.placements) {
      const sp = species.get(p.variant)!;
      const levels = levelsOf(p.variant, (sp as TreeSpecies & { levels: number }).levels ?? 3);
      const anyBark = levels.find((l) => l.bark >= 0)?.bark ?? ids.get(`${p.variant}/0/bark`)!;
      // Upright, then turned, then tilted toward the lean bearing (x = east, z = south; bearing 0 = north).
      turn.setFromAxisAngle(up, p.rotation);
      axis.set(Math.sin(p.leanDir), 0, -Math.cos(p.leanDir)).cross(up).negate().normalize();   // up x lean direction
      tilt.setFromAxisAngle(axis, p.lean);
      const across = p.scale * p.spread;
      m.compose(v.set(p.x, ground, p.z), tilt.multiply(turn), s.set(across * p.stretch * (p.mirror ? -1 : 1), p.scale, across / p.stretch));
      const tint = leafTints[Math.floor(p.tint * leafTints.length) % leafTints.length]!.clone().multiplyScalar(0.88 + ((p.tint * 7.31) % 1) * 0.22);
      // Grey-brown, lighter or darker per tree (the bark scans are greyer than prairie elm and maple bark).
      const barkTint = new THREE.Color(0.8, 0.72, 0.64).multiplyScalar(0.85 + ((p.tint * 3.7) % 1) * 0.3);
      const slot = (): Slot => {
        const leafId = leaves.addInstance(levels[levels.length - 1]!.leaves);
        const barkId = bark.addInstance(anyBark);
        leaves.setMatrixAt(leafId, m);
        bark.setMatrixAt(barkId, m);
        return { leaves: leafId, bark: barkId, level: -1, fade: -1, on: false, shadow: 0 };
      };
      const size = treeSize(p, sp);
      this.instances.push({ placement: p, levels, height: size.height, crown: size.crown, shrub: p.role === 'shrub' || p.role === 'hedge', tint, barkTint, slots: [slot(), slot()] });
    }
    // Bounding spheres from each tree's fullest level, widened for the wind.
    const fullLeaves = new Map<number, number>(), fullBark = new Map<number, number>();
    for (const inst of this.instances) for (const slot of inst.slots) {
      fullLeaves.set(slot.leaves, inst.levels[0]!.leaves);
      fullBark.set(slot.bark, inst.levels.find((l) => l.bark >= 0)?.bark ?? 0);
    }
    this.leafCuller = new BatchCuller(leaves, [...fullLeaves.keys()], (id) => fullLeaves.get(id)!, 1);
    this.barkCuller = new BatchCuller(bark, [...fullBark.keys()], (id) => fullBark.get(id)!, 1);
    for (const [mesh, culler] of [[bark, this.barkCuller], [leaves, this.leafCuller]] as const) {
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      // Each pass draws its own set of trees: the main view those that are on, a cascade those whose shadow reaches it.
      const render = mesh.onBeforeRender.bind(mesh);
      const shadow = mesh.onBeforeShadow.bind(mesh);
      mesh.onBeforeRender = (renderer, sceneArg, camera, geometry, material, group) => {
        culler.prepare(camera, PASS_MAIN);
        render(renderer, sceneArg, camera, geometry, material, group);
      };
      mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry, depthMaterial, group) => {
        const cascade = this.cascades.cameras.indexOf(shadowCamera);
        culler.prepare(shadowCamera, cascade < 0 ? PASS_MAIN : PASS_SHADOW << cascade);
        shadow(renderer, object, camera, shadowCamera, geometry, depthMaterial, group);
      };
      this.group.add(mesh);
    }
    for (const g of geometries.values()) g.dispose();
    this.bark = bark;
    this.leaves = leaves;
  }
}

const _forward = new THREE.Vector3();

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
