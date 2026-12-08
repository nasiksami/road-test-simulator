import * as THREE from 'three';
import type { Grid, Lot, World } from '../world/types';
import { townLots } from '../world/grid';
import { box, flat, mergeStatic, put } from './helpers';
import { streetSurfaces } from './street';
import { setWorldUvs, surfaceMaterial } from './surfaces';

/* The static scene: the ground, the street from the road mesh generator (R5 stage (a)), the pull-over marker
   and the school's flagpole. The houses are in houses.ts (R5 stage (b)), the trees and shrubs in trees.ts (stage (c)),
   signs, street furniture and parked cars in signs.ts, furniture.ts and parked.ts (stage (d)). */

/** Ground sheet: overall size, the size of the finely tiled middle, and its height (m). */
const GROUND_SIZE = 4000, GROUND_Y = -0.05;
/** The finely tiled middle reaches past the drawn road ends (900 m): the coarse rim's long triangles lose depth
    precision and showed through the road where they met it. 2000 m in 25 m tiles = 12,800 triangles, one draw call. */
const GROUND_TILED = 2000, GROUND_TILE = 25;

export function buildGround(scene: THREE.Object3D, cx = 0, cz = 0, y = GROUND_Y): void {
  const grass = surfaceMaterial('grass');
  // The ground lies under the street and reaches the horizon. As two triangles 4 km across its depth was not exact
  // enough from a low eye point, so the part round the streets is cut into 20 m tiles, and all of it is pushed back a
  // little in depth.
  grass.polygonOffset = true;
  grass.polygonOffsetFactor = 4;
  grass.polygonOffsetUnits = 16;
  const tiled = new THREE.PlaneGeometry(GROUND_TILED, GROUND_TILED, GROUND_TILED / GROUND_TILE, GROUND_TILED / GROUND_TILE);
  tiled.rotateX(-Math.PI / 2);
  put(new THREE.Mesh(tiled, grass), cx, y, cz, scene);
  const rim = (GROUND_SIZE - GROUND_TILED) / 2, out = (GROUND_TILED + rim) / 2;
  for (const side of [-1, 1]) {
    flat(scene, GROUND_SIZE, rim, grass, cx, cz + side * out, y);
    flat(scene, rim, GROUND_TILED, grass, cx + side * out, cz, y);
  }
}

/** A green patch in the parking lane and a post on the boulevard beside it. */
function buildPullOverMarker(scene: THREE.Object3D, world: World): void {
  const { nearZ, farZ } = world.pullOver;
  const { halfWidth: H, curb } = world.road;
  const mid = (nearZ + farZ) / 2;
  const width = 2.3, x = H - curb.gutter - width / 2;
  const tint = new THREE.MeshStandardMaterial({ color: 0x2fbf71, transparent: true, opacity: 0.38, roughness: 0.8 });
  flat(scene, width, nearZ - farZ, tint, x, mid, 0.035);
  const postX = H + curb.top + 0.9;
  put(box(0.12, 3.2, 0.12, 0x1f8f55), postX, 1.6 + world.road.grassHeight, mid, scene);
  put(box(0.9, 0.55, 0.06, 0x2fbf71), postX + 0.5, 2.9, mid, scene);
}

/** Where a lot's front edge is, which way is "in" from it, and its frontage range. */
function lotFrame(lot: Lot): { alongZ: boolean; inX: number; inZ: number; front: number; a0: number; a1: number } {
  switch (lot.faces) {
    case 'west': return { alongZ: true, inX: 1, inZ: 0, front: lot.x0, a0: lot.z0, a1: lot.z1 };
    case 'east': return { alongZ: true, inX: -1, inZ: 0, front: lot.x1, a0: lot.z0, a1: lot.z1 };
    case 'north': return { alongZ: false, inX: 0, inZ: 1, front: lot.z0, a0: lot.x0, a1: lot.x1 };
    case 'south': return { alongZ: false, inX: 0, inZ: -1, front: lot.z1, a0: lot.x0, a1: lot.x1 };
  }
}

/** The school's flagpole by the front walk, toward one end of the school's frontage. */
function buildFlagpole(scene: THREE.Object3D, world: Grid): void {
  const G = world.road.grassHeight;
  for (const { lot } of townLots(world)) {
    if (lot.kind !== 'school') continue;
    const f = lotFrame(lot);
    const frontage = f.a1 - f.a0;
    const mid = (f.a0 + f.a1) / 2;
    const along = mid + Math.min(23, frontage / 2 - 6), into = 4;
    const [fx, fz] = f.alongZ ? [f.front + f.inX * into, along] : [along, f.front + f.inZ * into];
    put(box(0.1, 9, 0.1, 0xd0d4d6), fx, G + 4.5, fz, scene);
    put(box(0.05, 0.9, 1.6, 0xc4161c), fx, G + 8.4, fz + 0.8, scene);
  }
}

/** Build the whole static scene, merged so it costs one draw call per material. */
export function buildScenery(world: Grid): THREE.Group {
  const parts = new THREE.Group();
  buildGround(parts);
  const street = streetSurfaces(world);
  for (const mesh of street.surfaces) parts.add(mesh);
  buildPullOverMarker(parts, world);
  buildFlagpole(parts, world);
  const merged = mergeStatic(parts);
  // Textured surfaces tile by world position, so their texture coordinates are set after merging.
  merged.traverse((o) => {
    if (o instanceof THREE.Mesh && (o.material as THREE.Material).userData.surface) setWorldUvs(o.geometry as THREE.BufferGeometry);
  });
  // Decals keep their own atlas coordinates, so they stay out of the merge.
  merged.add(street.decals);
  return merged;
}
