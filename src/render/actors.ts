import * as THREE from 'three';
import type { World } from '../world/types';
import { box, lam, mergeStatic, put } from './helpers';

/* Placeholder box cars and a peg pedestrian, as in the Phase 0 prototype. */

export const AI_COLORS = [0x2f6db5, 0xb23a3a, 0x3a8f6b, 0xd9a520, 0x6a5acd, 0x8c8f94];
export const PLAYER_COLOR = 0xe9e4d4;

export interface CarMesh {
  group: THREE.Group;
  /** The cabin box, hidden in the cockpit view so it does not block the camera. */
  cabin: THREE.Mesh;
}

export function makeCar(color: number, world: World): CarMesh {
  const { length, width } = world.vehicle;
  const group = new THREE.Group();
  // Placeholder paint and glass: glossy enough to pick up the sky. The real car arrives in R2.
  put(box(width, 0.55, length, color, 0.35, 0.2), 0, 0.52, 0, group);
  const cabin = put(box(1.6, 0.52, 2.3, 0x4a5868, 0.1, 0.15), 0, 1.04, 0.3, group);

  // Wheels and lamps are merged into one mesh per material: every separate mesh is drawn again
  // for each shadow cascade, so a car made of eight boxes would cost eight times the draw calls.
  const small = new THREE.Group();
  for (const [wx, wz] of [[-0.86, 1.4], [0.86, 1.4], [-0.86, -1.4], [0.86, -1.4]] as const) {
    put(box(0.24, 0.62, 0.62, 0x4a4d52), wx, 0.31, wz, small);
  }
  const lamp = (c: number, z: number): THREE.Mesh =>
    put(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, 0.06), lam(c, 0.4, 0, { noCast: true })), 0, 0.6, z, small);
  lamp(0xfff6cf, -length / 2);   // headlights (front is -z)
  lamp(0xb01818, length / 2);    // tail lights
  group.add(mergeStatic(small));
  return { group, cabin };
}

export function makePedestrian(): THREE.Group {
  const parts = new THREE.Group();
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 1.15, 8), lam(0xe0622a)), 0, 0.78, 0, parts);
  put(new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), lam(0xd8b08c)), 0, 1.55, 0, parts);
  const group = mergeStatic(parts);
  group.visible = false;
  return group;
}
