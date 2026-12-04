import * as THREE from 'three';
import { lam, mergeStatic, put } from './helpers';

/* The peg pedestrian from the Phase 0 prototype. It stands in for the scored pedestrian at the crosswalk until real
   people arrive (R6 stages (c3) and (d)). Traffic cars are the real models in traffic.ts. */

export function makePedestrian(): THREE.Group {
  const parts = new THREE.Group();
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 1.15, 8), lam(0xe0622a)), 0, 0.78, 0, parts);
  put(new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), lam(0xd8b08c)), 0, 1.55, 0, parts);
  const group = mergeStatic(parts);
  group.visible = false;
  return group;
}
