import * as THREE from 'three';

/* Small mesh-building helpers for the placeholder scene.
   Everything here is throwaway: M2 replaces boxes with real models and a road mesh generator. */

/** A plain matte surface that reacts to the sky and sun (physically based). */
export function lam(color: number, roughness = 0.9, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

/** Road paint: lit like everything else, a little smoother than asphalt. */
export function paint(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0 });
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

/** Small deterministic generator for scenery layout, so every visit looks the same.
    Rendering only: the simulation has its own seeded RNG. */
export function sceneryRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}
