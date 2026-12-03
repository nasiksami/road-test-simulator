import * as THREE from 'three';
import type { World } from '../world/types';
import { box, flat, lam, mergeStatic, paint, put, sceneryRng } from './helpers';
import { addSign } from './signs';
import { setWorldUvs, surfaceMaterial } from './surfaces';

/* The static placeholder scene from the Phase 0 prototype: ground, two crossing roads, markings,
   signs, box houses, ball trees and a box school. Road geometry and signs come from the world data;
   the decoration (houses, trees, school) is a fixed layout that M2 replaces. */

const HOUSE_COLORS = [0xd9cbb0, 0xc7b299, 0xb8c4c9, 0xd6d1c4, 0xa9b7a1, 0xc9a98a];

/** Ground sheet: overall size, the size of the finely tiled middle, and its height (m). */
const GROUND_SIZE = 4000, GROUND_TILED = 480, GROUND_Y = -0.05;

function buildRoads(scene: THREE.Object3D, world: World): void {
  const L = world.road.legLength, H = world.road.halfWidth;
  // Road, sidewalk and ground use the three textured surface materials (see surfaces.ts).
  const grass = surfaceMaterial('grass');
  // The ground lies 5 cm under the road and reaches the horizon. As two triangles 4 km across its depth was not
  // exact enough from a low eye point, and it drew over the asphalt from the driver's seat. So the part around
  // the roads is cut into 20 m tiles, and all of it is pushed back a little in depth.
  grass.polygonOffset = true;
  grass.polygonOffsetFactor = 4;
  grass.polygonOffsetUnits = 16;
  const tiled = new THREE.PlaneGeometry(GROUND_TILED, GROUND_TILED, GROUND_TILED / 20, GROUND_TILED / 20);
  tiled.rotateX(-Math.PI / 2);
  put(new THREE.Mesh(tiled, grass), 0, GROUND_Y, 0, scene);
  const rim = (GROUND_SIZE - GROUND_TILED) / 2, out = (GROUND_TILED + rim) / 2;
  for (const side of [-1, 1]) {
    flat(scene, GROUND_SIZE, rim, grass, 0, side * out, GROUND_Y);
    flat(scene, rim, GROUND_TILED, grass, side * out, 0, GROUND_Y);
  }
  const asphalt = surfaceMaterial('asphalt');
  const slab = (w: number, d: number, x: number, z: number): THREE.Mesh =>
    put(new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, d), surfaceMaterial('concrete')), x, 0.07, z, scene);
  flat(scene, H * 2, L * 2, asphalt, 0, 0, 0);
  flat(scene, L * 2, H * 2, asphalt, 0, 0, 0.004);

  // Sidewalks in the four quadrants.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    slab(2, L - H, sx * (H + 1), sz * (H + (L - H) / 2));
    slab(L - H - 2, 2, sx * (H + 2 + (L - H - 2) / 2), sz * (H + 1));
  }

  const yellow = paint(0xf2c230), white = paint(0xf4f4f0);
  // Centre lines stop short of the intersection.
  const nsGap = world.stopLineZ + 0.5, ewGap = H + 0.5;
  for (const sz of [-1, 1]) flat(scene, 0.14, L - nsGap, yellow, 0, sz * (nsGap + (L - nsGap) / 2), 0.03);
  for (const sx of [-1, 1]) flat(scene, L - ewGap, 0.14, yellow, sx * (ewGap + (L - ewGap) / 2), 0, 0.03);
  // Stop lines for both directions on the north-south road.
  flat(scene, H, 0.45, white, world.road.laneOffset, world.stopLineZ - 0.22, 0.03);
  flat(scene, H, 0.45, white, -world.road.laneOffset, -(world.stopLineZ - 0.22), 0.03);
  // Crosswalk edge lines, north and south of the intersection.
  const cw = world.crosswalk;
  for (const z of [cw.nearZ - 0.5, cw.farZ, -(cw.nearZ - 0.5), -cw.farZ]) flat(scene, H * 2, 0.2, white, 0, z, 0.03);
}

function buildPullOverMarker(scene: THREE.Object3D, world: World): void {
  const { nearZ, farZ } = world.pullOver;
  const mid = (nearZ + farZ) / 2;
  const tint = new THREE.MeshStandardMaterial({ color: 0x2fbf71, transparent: true, opacity: 0.38, roughness: 0.8 });
  flat(scene, 2.6, nearZ - farZ, tint, 2.2, mid, 0.035);
  put(box(0.12, 3.2, 0.12, 0x1f8f55), 4.4, 1.6, mid, scene);
  put(box(0.9, 0.55, 0.06, 0x2fbf71), 4.9, 2.9, mid, scene);
}

function buildDecoration(scene: THREE.Object3D, world: World): void {
  const L = world.road.legLength;
  const zone = world.schoolZone;
  const rnd = sceneryRng(20261202);
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.24, 2.4, 6);
  const leafGeo = new THREE.SphereGeometry(1.7, 8, 6);
  const trunkMat = lam(0x6b4a2f);
  const leafMats = [lam(0x4a8a44), lam(0x5a9a50), lam(0x427a3e)];

  const tree = (x: number, z: number): void => {
    put(new THREE.Mesh(trunkGeo, trunkMat), x, 1.2, z, scene);
    const s = 0.8 + rnd() * 0.6;
    const leaf = new THREE.Mesh(leafGeo, leafMats[Math.floor(rnd() * 3)]);
    leaf.scale.set(s, s, s);
    put(leaf, x, 3.1 + s * 0.5, z, scene);
  };
  const house = (x: number, z: number, alongX: boolean): void => {
    const w = 8 + rnd() * 4, d = 8 + rnd() * 3, h = 3.4 + rnd() * 2.6;
    const color = HOUSE_COLORS[Math.floor(rnd() * HOUSE_COLORS.length)] ?? HOUSE_COLORS[0]!;
    put(box(alongX ? w : d, h, alongX ? d : w, color), x, h / 2, z, scene);
    put(box((alongX ? w : d) + 0.6, 0.35, (alongX ? d : w) + 0.6, 0x5a4a42), x, h + 0.17, z, scene);
  };

  for (const side of [-1, 1]) {
    for (let pos = 20; pos < L - 6; pos += 17) {
      for (const dirn of [-1, 1]) {
        const z = dirn * pos, x = dirn * pos;
        // Leave room for the school on the west side of the school zone.
        const schoolLot = side === -1 && z < zone.startZ - 5 && z > zone.endZ + 5;
        if (!schoolLot) house(side * (13 + rnd() * 3), z + rnd() * 3, false);
        house(x + rnd() * 3, side * (13 + rnd() * 3), true);
        tree(side * 7.2, z + 8);
        tree(x + 8, side * 7.2);
      }
    }
  }

  // School building and flag pole beside the school zone.
  const schoolZ = (zone.startZ + zone.endZ) / 2;
  put(box(22, 7, 46, 0xa8573a), -24, 3.5, schoolZ, scene);
  put(box(22.6, 0.5, 46.6, 0x4a3b36), -24, 7.25, schoolZ, scene);
  put(box(0.1, 9, 0.1, 0xd0d4d6), -9.5, 4.5, schoolZ + 23, scene);
  put(box(1.6, 0.9, 0.05, 0xc4161c), -8.7, 8.4, schoolZ + 23, scene);
}

/** Build the whole static scene, merged so it costs one draw call per material. */
export function buildScenery(world: World): THREE.Group {
  const parts = new THREE.Group();
  buildRoads(parts, world);
  for (const sign of world.signs) addSign(parts, sign);
  buildPullOverMarker(parts, world);
  buildDecoration(parts, world);
  const merged = mergeStatic(parts);
  // Textured surfaces tile by world position, so their texture coordinates are set after merging.
  merged.traverse((o) => {
    if (o instanceof THREE.Mesh && (o.material as THREE.Material).userData.surface) setWorldUvs(o.geometry as THREE.BufferGeometry);
  });
  return merged;
}
