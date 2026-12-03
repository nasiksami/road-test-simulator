import * as THREE from 'three';
import type { Lot, World } from '../world/types';
import { box, flat, lam, mergeStatic, put, sceneryRng } from './helpers';
import { addSign } from './signs';
import { streetSurfaces } from './street';
import { setWorldUvs, surfaceMaterial } from './surfaces';

/* The static scene: the ground, the street from the road mesh generator (R5 stage (a)), signs, the pull-over marker,
   and placeholder houses and trees standing on the lots from the world data. Houses arrive in R5 stage (b) and trees
   in stage (c); until then they are boxes and balls, but in the right places. */

const HOUSE_COLORS = [0xd9cbb0, 0xc7b299, 0xb8c4c9, 0xd6d1c4, 0xa9b7a1, 0xc9a98a];

/** Ground sheet: overall size, the size of the finely tiled middle, and its height (m). */
const GROUND_SIZE = 4000, GROUND_Y = -0.05;
/** The finely tiled middle reaches past the drawn road ends (900 m): the coarse rim's long triangles lose depth
    precision and showed through the road where they met it. 2000 m in 25 m tiles = 12,800 triangles, one draw call. */
const GROUND_TILED = 2000, GROUND_TILE = 25;

function buildGround(scene: THREE.Object3D): void {
  const grass = surfaceMaterial('grass');
  // The ground lies under the street and reaches the horizon. As two triangles 4 km across its depth was not exact
  // enough from a low eye point, so the part round the streets is cut into 20 m tiles, and all of it is pushed back a
  // little in depth.
  grass.polygonOffset = true;
  grass.polygonOffsetFactor = 4;
  grass.polygonOffsetUnits = 16;
  const tiled = new THREE.PlaneGeometry(GROUND_TILED, GROUND_TILED, GROUND_TILED / GROUND_TILE, GROUND_TILED / GROUND_TILE);
  tiled.rotateX(-Math.PI / 2);
  put(new THREE.Mesh(tiled, grass), 0, GROUND_Y, 0, scene);
  const rim = (GROUND_SIZE - GROUND_TILED) / 2, out = (GROUND_TILED + rim) / 2;
  for (const side of [-1, 1]) {
    flat(scene, GROUND_SIZE, rim, grass, 0, side * out, GROUND_Y);
    flat(scene, rim, GROUND_TILED, grass, side * out, 0, GROUND_Y);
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

function buildPlaceholders(scene: THREE.Object3D, world: World): void {
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.24, 2.4, 6);
  const leafGeo = new THREE.SphereGeometry(1.7, 8, 6);
  const trunkMat = lam(0x6b4a2f);
  const leafMats = [lam(0x4a8a44), lam(0x5a9a50), lam(0x427a3e)];
  const G = world.road.grassHeight;
  const boulevardMid = world.road.halfWidth + world.road.curb.top + world.road.boulevard / 2;
  const setback = world.lotPlan.setback;

  const tree = (x: number, z: number, rnd: () => number): void => {
    put(new THREE.Mesh(trunkGeo, trunkMat), x, G + 1.2, z, scene);
    const s = 0.8 + rnd() * 0.6;
    const leaf = new THREE.Mesh(leafGeo, leafMats[Math.floor(rnd() * 3)]);
    leaf.scale.set(s, s, s);
    put(leaf, x, G + 3.1 + s * 0.5, z, scene);
  };
  // Keep trees off sign posts and the pull-over marker's post (east boulevard, middle of the zone).
  const posts = [...world.signs.map((s) => [s.x, s.z]), [boulevardMid, (world.pullOver.nearZ + world.pullOver.farZ) / 2]];
  const clearOfSigns = (x: number, z: number): boolean => posts.every(([px, pz]) => Math.hypot(px! - x, pz! - z) > 3);

  for (const lot of world.lots) {
    const rnd = sceneryRng(lot.seed);
    const f = lotFrame(lot);
    const frontage = f.a1 - f.a0;
    const at = (into: number, along: number): [number, number] =>
      f.alongZ ? [f.front + f.inX * into, along] : [along, f.front + f.inZ * into];

    if (lot.kind === 'school') {
      const depth = 22, width = Math.min(46, frontage - 10), mid = (f.a0 + f.a1) / 2;
      const [x, z] = at(12 + depth / 2, mid);
      const [w, d] = f.alongZ ? [depth, width] : [width, depth];
      put(box(w, 7, d, 0xa8573a), x, G + 3.5, z, scene);
      put(box(w + 0.6, 0.5, d + 0.6, 0x4a3b36), x, G + 7.25, z, scene);
      const [fx, fz] = at(4, mid + width / 2);
      put(box(0.1, 9, 0.1, 0xd0d4d6), fx, G + 4.5, fz, scene);
      put(box(0.05, 0.9, 1.6, 0xc4161c), fx, G + 8.4, fz + 0.8, scene);
      continue;
    }

    // House box: set back from the property line, with side yards, taller for bi-levels and two-storeys.
    const depth = 9 + rnd() * 3;
    const width = Math.max(7, frontage - 3 - rnd() * 1.5);
    const height = lot.kind === 'bungalow' ? 3.6 + rnd() * 0.6 : lot.kind === 'bilevel' ? 4.6 + rnd() * 0.6 : 6.2 + rnd() * 0.8;
    const color = HOUSE_COLORS[Math.floor(rnd() * HOUSE_COLORS.length)] ?? HOUSE_COLORS[0]!;
    const [x, z] = at(setback + depth / 2, (f.a0 + f.a1) / 2);
    const [w, d] = f.alongZ ? [depth, width] : [width, depth];
    put(box(w, height, d, color), x, G + height / 2, z, scene);
    put(box(w + 0.6, 0.35, d + 0.6, 0x5a4a42), x, G + height + 0.17, z, scene);

    // A boulevard tree in front of the lot, clear of the driveway, and one in the back yard.
    let along = (f.a0 + f.a1) / 2;
    if (lot.driveway && along > lot.driveway.from - 2.5 && along < lot.driveway.to + 2.5) {
      along = lot.driveway.from - f.a0 > f.a1 - lot.driveway.to ? (f.a0 + lot.driveway.from) / 2 : (lot.driveway.to + f.a1) / 2;
    }
    const sx = f.alongZ ? Math.sign(f.inX) : 0, sz = f.alongZ ? 0 : Math.sign(f.inZ);
    const bx = f.alongZ ? sx * boulevardMid : along, bz = f.alongZ ? along : sz * boulevardMid;
    if (clearOfSigns(bx, bz)) tree(bx, bz, rnd);
    const [tx, tz] = at(setback + depth + 6 + rnd() * 8, f.a0 + frontage * (0.25 + rnd() * 0.5));
    tree(tx, tz, rnd);
  }
}

/** Build the whole static scene, merged so it costs one draw call per material. */
export function buildScenery(world: World): THREE.Group {
  const parts = new THREE.Group();
  buildGround(parts);
  const street = streetSurfaces(world);
  for (const mesh of street.surfaces) parts.add(mesh);
  for (const sign of world.signs) addSign(parts, sign);
  buildPullOverMarker(parts, world);
  buildPlaceholders(parts, world);
  const merged = mergeStatic(parts);
  // Textured surfaces tile by world position, so their texture coordinates are set after merging.
  merged.traverse((o) => {
    if (o instanceof THREE.Mesh && (o.material as THREE.Material).userData.surface) setWorldUvs(o.geometry as THREE.BufferGeometry);
  });
  // Decals keep their own atlas coordinates, so they stay out of the merge.
  merged.add(street.decals);
  return merged;
}
