import * as THREE from 'three';
import type { RenderTuning } from '../config/tuning';
import type { Assets, Progress, TextureSet } from './assets';

/* The three textured ground materials: asphalt, concrete (sidewalk and curb) and grass.
   Each is one shared material. It starts as a flat colour and gets its texture maps when they load,
   so the scene can be built before any download finishes. Lane paint, wear and decals are R5. */

export type SurfaceName = 'asphalt' | 'concrete' | 'grass';

const SURFACES: Record<SurfaceName, { fallback: number; castsShadow: boolean; normalStrength: number }> = {
  asphalt: { fallback: 0x3b3e43, castsShadow: false, normalStrength: 1 },
  concrete: { fallback: 0xb9bdc0, castsShadow: true, normalStrength: 1 },
  grass: { fallback: 0x6f9a58, castsShadow: false, normalStrength: 0.7 },
};
const NAMES = Object.keys(SURFACES) as SurfaceName[];

/** Anisotropic filtering for each texture size (512, 1024, 2048): keeps the road sharp at grazing angles. */
const ANISOTROPY = [2, 4, 8] as const;

const materials = new Map<SurfaceName, THREE.MeshStandardMaterial>();

export function surfaceMaterial(name: SurfaceName): THREE.MeshStandardMaterial {
  let material = materials.get(name);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color: SURFACES[name].fallback, roughness: 0.9, metalness: 0 });
    material.userData.surface = name;
    material.userData.noCast = !SURFACES[name].castsShadow;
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

  /** Apply the live brightness sliders. Only once textures are on: before that the flat colours stand in. */
  update(t: RenderTuning): void {
    if (this.loaded.length === 0) return;
    surfaceMaterial('asphalt').color.setScalar(t.asphaltBrightness);
    surfaceMaterial('concrete').color.setScalar(t.concreteBrightness);
    surfaceMaterial('grass').color.setScalar(t.grassBrightness);
  }

  private apply(name: SurfaceName, set: TextureSet): void {
    const material = surfaceMaterial(name);
    for (const texture of [set.color, set.normal, set.orm]) texture.repeat.setScalar(1 / set.tileMetres);
    material.color.set(0xffffff);
    material.map = set.color;
    material.normalMap = set.normal;
    material.normalScale.setScalar(SURFACES[name].normalStrength);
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
