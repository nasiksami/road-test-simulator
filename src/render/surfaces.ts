import * as THREE from 'three';
import type { RenderTuning } from '../config/tuning';
import type { Assets, Progress, TextureSet } from './assets';

/* The three textured ground materials: asphalt, concrete (sidewalk and curb) and grass.
   Each is one shared material. It starts as a flat colour and gets its texture maps when they load,
   so the scene can be built before any download finishes. Road paint and other decals are in street.ts.

   The asphalt also wears by where it is across its lane (R5): the road mesh gives every vertex its distance from the
   road's centre line and its lane centre (`roadWear`), and the shader lightens and polishes the wheel tracks, darkens
   an oil stripe down the middle of the lane and dusts the parking lane and gutter edge.

   Each material also carries a small shader addition (see `patch`) that can adjust the scanned texture
   live: colour saturation and contrast, roughness contrast, and a large-scale light-and-dark variation
   that hides the repeat of a 2 m tile across a whole street. */

export type SurfaceName = 'asphalt' | 'concrete' | 'grass';

const SURFACES: Record<SurfaceName, { fallback: number; castsShadow: boolean }> = {
  asphalt: { fallback: 0x3b3e43, castsShadow: false },
  concrete: { fallback: 0xb9bdc0, castsShadow: true },
  grass: { fallback: 0x6f9a58, castsShadow: false },
};
const NAMES = Object.keys(SURFACES) as SurfaceName[];

/** Anisotropic filtering for each texture size (512 = Low, 1024 = Medium, 2048 = High): keeps the road sharp at grazing
    angles. 16 asks for the most the graphics card offers; the loader caps it at what the card reports. */
const ANISOTROPY = [2, 16, 16] as const;

/** x = saturation, y = colour contrast, z = large-scale variation, w = roughness contrast. 1, 1, 0, 1 = as scanned. */
type Look = { value: THREE.Vector4 };

const materials = new Map<SurfaceName, THREE.MeshStandardMaterial>();
/** x = wheel tracks lighter, y = oil stripe darker, z = edge dustier, w = tracks less rough. */
const roadWearLook = { value: new THREE.Vector4(0.28, 0.45, 0.15, 0.15) };
const looks = new Map<SurfaceName, Look>();

// The texture's own average (its smallest mip level) is the pivot for contrast, so contrast never shifts brightness.
// The variation re-reads the colour texture stretched about 3.5 and 14 times larger and uses how light or dark it is
// there, relative to the average, to shade whole patches of ground.
const COLOUR_PATCH = /* glsl */ `
#ifdef USE_MAP
{
  const vec3 LUM = vec3( 0.2126, 0.7152, 0.0722 );
  vec3 average = textureLod( map, vMapUv, 20.0 ).rgb;
  float averageLum = max( dot( average, LUM ), 1e-4 );
  float patchA = dot( texture2D( map, vMapUv * 0.283 + 0.37 ).rgb, LUM ) / averageLum;
  float patchB = dot( texture2D( map, vMapUv * 0.071 + 0.11 ).rgb, LUM ) / averageLum;
  float variation = mix( 1.0, clamp( patchA * patchB, 0.45, 1.7 ), surfaceLook.z );
  vec3 pivot = average * diffuse;
  vec3 c = max( vec3( 0.0 ), ( diffuseColor.rgb - pivot ) * surfaceLook.y + pivot );
  c = mix( vec3( dot( c, LUM ) ), c, surfaceLook.x );
  diffuseColor.rgb = c * variation;
}
#endif
`;
// Wear across the lane, from the road mesh's per-vertex `roadWear`: (signed metres from the centre line, lane centre).
// Distances over 50 m mean "not on a lane" (corner fillets): no tracks, edge dust only.
const WEAR_PATCH = /* glsl */ `
{
  float lat = abs( vRoadWear.x );
  float lane = vRoadWear.y;
  float t1 = ( lat - ( lane - 0.78 ) ) / 0.22;
  float t2 = ( lat - ( lane + 0.78 ) ) / 0.22;
  roadTracks = lat > 50.0 ? 0.0 : exp( -t1 * t1 ) + exp( -t2 * t2 );
  float o = ( lat - lane ) / 0.42;
  float oil = lat > 50.0 ? 0.0 : exp( -o * o );
  float edge = lat > 50.0 ? 1.0 : smoothstep( lane + 1.9, lane + 3.2, lat );
  #ifdef USE_MAP
  // Break the stripes up along the road with the colour texture stretched about 40 times: worn in places, not ruled.
  float avgWear = max( dot( textureLod( map, vMapUv, 20.0 ).rgb, vec3( 0.333 ) ), 1e-4 );
  float b1 = dot( texture2D( map, vMapUv * 0.025 + 0.29 ).rgb, vec3( 0.333 ) ) / avgWear;
  float b2 = dot( texture2D( map, vMapUv * 0.009 + 0.61 ).rgb, vec3( 0.333 ) ) / avgWear;
  float breakup = clamp( b1 * b2, 0.25, 2.0 );
  roadTracks *= breakup;
  oil *= 2.0 - breakup;
  #endif
  diffuseColor.rgb *= ( 1.0 - roadWearLook.y * oil ) * ( 1.0 + roadWearLook.x * roadTracks ) * ( 1.0 + roadWearLook.z * edge );
}
`;
const ROUGHNESS_PATCH = /* glsl */ `
#ifdef USE_ROUGHNESSMAP
{
  float averageRoughness = textureLod( roughnessMap, vRoughnessMapUv, 20.0 ).g * roughness;
  roughnessFactor = clamp( ( roughnessFactor - averageRoughness ) * surfaceLook.w + averageRoughness, 0.06, 1.0 );
}
#endif
`;

export function surfaceMaterial(name: SurfaceName): THREE.MeshStandardMaterial {
  let material = materials.get(name);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color: SURFACES[name].fallback, roughness: 0.9, metalness: 0 });
    material.userData.surface = name;
    material.userData.noCast = !SURFACES[name].castsShadow;
    const look: Look = { value: new THREE.Vector4(1, 1, 0, 1) };
    looks.set(name, look);
    // Run by the shadow system's shader hook (shadows.ts), which is the one place materials are compiled through.
    const wear = name === 'asphalt';
    material.userData.patch = (shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }): void => {
      shader.uniforms.surfaceLook = look;
      let colour = COLOUR_PATCH, rough = ROUGHNESS_PATCH, declare = 'uniform vec4 surfaceLook;';
      if (wear) {
        shader.uniforms.roadWearLook = roadWearLook;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec2 roadWear;\nvarying vec2 vRoadWear;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadWear = roadWear;');
        declare += '\nuniform vec4 roadWearLook;\nvarying vec2 vRoadWear;';
        colour = `float roadTracks = 0.0;\n${COLOUR_PATCH}\n${WEAR_PATCH}`;
        rough = `${ROUGHNESS_PATCH}\nroughnessFactor = clamp( roughnessFactor - roadWearLook.w * roadTracks, 0.06, 1.0 );`;
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${declare}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${colour}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${rough}`);
    };
    // Without this, Three.js could reuse a compiled shader between differently patched materials.
    material.customProgramCacheKey = () => `surface-${wear ? 'wear' : 'plain'}`;
    materials.set(name, material);
  }
  return material;
}

/** Give a mesh texture coordinates measured in metres of world position, so a texture tiles at its real
    size across any shape: (east, north) on top faces, (along the wall, up) on sides such as the curb. */
export function setWorldUvs(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    if (Math.abs(normal.getY(i)) > 0.5) { uv[i * 2] = x; uv[i * 2 + 1] = -z; }
    else if (Math.abs(normal.getX(i)) > 0.5) { uv[i * 2] = z; uv[i * 2 + 1] = y; }
    else { uv[i * 2] = x; uv[i * 2 + 1] = y; }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export class Surfaces {
  private loaded: TextureSet[] = [];
  private sizeIndex = -1;

  constructor(private readonly assets: Assets) {}

  /** Load every surface at one of the manifest's texture sizes (index 0 = smallest) and apply them.
      Safe to call again with another size: the newest request wins and the old textures are freed. */
  async load(sizeIndex: number, sizes: readonly number[], progress?: Progress): Promise<void> {
    if (sizeIndex === this.sizeIndex) return;
    this.sizeIndex = sizeIndex;
    const size = sizes[sizeIndex] ?? sizes[sizes.length - 1] ?? 1024;
    const anisotropy = ANISOTROPY[sizeIndex] ?? 4;
    const sets = await Promise.all(NAMES.map((name) =>
      this.assets.textureSet(name, size, anisotropy, progress?.item(this.assets.textureSetBytes(name, size)))));
    if (sizeIndex !== this.sizeIndex) {
      for (const set of sets) this.dispose(set);   // a newer request overtook this one
      return;
    }
    NAMES.forEach((name, i) => this.apply(name, sets[i]!));
    for (const set of this.loaded) this.dispose(set);
    this.loaded = sets;
  }

  /** Apply the live sliders. Only once textures are on: before that the flat colours stand in. */
  update(t: RenderTuning): void {
    roadWearLook.value.set(t.wearTrack, t.wearOil, t.wearEdge, t.wearTrackPolish);
    if (this.loaded.length === 0) return;
    const asphalt = surfaceMaterial('asphalt'), concrete = surfaceMaterial('concrete'), grass = surfaceMaterial('grass');
    asphalt.color.setScalar(t.asphaltBrightness);
    asphalt.normalScale.setScalar(t.asphaltNormalStrength);
    asphalt.roughness = t.asphaltRoughness;
    looks.get('asphalt')?.value.set(1, t.asphaltContrast, t.asphaltVariation, t.asphaltRoughnessContrast);

    concrete.color.setScalar(t.concreteBrightness);

    grass.color.setScalar(t.grassBrightness);
    grass.normalScale.setScalar(0.7);
    looks.get('grass')?.value.set(t.grassSaturation, 1, t.grassVariation, 1);
  }

  private apply(name: SurfaceName, set: TextureSet): void {
    const material = surfaceMaterial(name);
    for (const texture of [set.color, set.normal, set.orm]) texture.repeat.setScalar(1 / set.tileMetres);
    material.color.set(0xffffff);
    material.map = set.color;
    material.normalMap = set.normal;
    // One packed image feeds three inputs; the plain numbers become multipliers of the image.
    material.aoMap = set.orm;
    material.roughnessMap = set.orm;
    material.metalnessMap = set.orm;
    material.roughness = 1;
    material.metalness = 1;
    material.needsUpdate = true;
  }

  private dispose(set: TextureSet): void {
    set.color.dispose();
    set.normal.dispose();
    set.orm.dispose();
  }
}
