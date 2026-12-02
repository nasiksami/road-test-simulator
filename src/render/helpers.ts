import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* Small mesh-building helpers for the placeholder scene.
   Everything here is throwaway: R2 and R5 replace boxes with real models and a road mesh generator. */

export interface SurfaceOptions {
  /** Flat ground-level surfaces and paint do not need to cast shadows. */
  noCast?: boolean;
}

const materials = new Map<string, THREE.MeshStandardMaterial>();

/** A plain surface that reacts to the sky and sun (physically based).
    Materials are shared by value, so static geometry can be merged into a few draw calls. */
export function lam(color: number, roughness = 0.9, metalness = 0, options: SurfaceOptions = {}): THREE.MeshStandardMaterial {
  const key = `${color}/${roughness}/${metalness}/${options.noCast ? 1 : 0}`;
  let material = materials.get(key);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    material.userData.noCast = options.noCast === true;
    materials.set(key, material);
  }
  return material;
}

/** Road paint: lit like everything else, a little smoother than asphalt. */
export function paint(color: number): THREE.MeshStandardMaterial {
  return lam(color, 0.7, 0, { noCast: true });
}

export function box(w: number, h: number, d: number, color: number, roughness = 0.9, metalness = 0): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lam(color, roughness, metalness));
}

export function put<T extends THREE.Object3D>(obj: T, x: number, y: number, z: number, parent: THREE.Object3D): T {
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}

/** A horizontal rectangle, w metres east-west by d metres north-south. */
export function flat(parent: THREE.Object3D, w: number, d: number, material: THREE.Material, x: number, z: number, y = 0): THREE.Mesh {
  const g = new THREE.PlaneGeometry(w, d);
  g.rotateX(-Math.PI / 2);
  return put(new THREE.Mesh(g, material), x, y, z, parent);
}

/** Bake every mesh under `root` into world space and merge the ones that share a material,
    so a street of boxes costs one draw call per material, not one per box. */
export function mergeStatic(root: THREE.Object3D): THREE.Group {
  root.updateMatrixWorld(true);
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    const geometry = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
    const list = byMaterial.get(o.material as THREE.Material) ?? [];
    list.push(geometry);
    byMaterial.set(o.material as THREE.Material, list);
  });
  const merged = new THREE.Group();
  for (const [material, geometries] of byMaterial) {
    const geometry = mergeGeometries(geometries, false);
    for (const g of geometries) g.dispose();
    if (geometry) merged.add(new THREE.Mesh(geometry, material));
  }
  return merged;
}

/** Small deterministic generator for scenery layout, so every visit looks the same.
    Rendering only: the simulation has its own seeded RNG. */
export function sceneryRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}
