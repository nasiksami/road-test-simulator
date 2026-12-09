import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BatchCuller, PASS_MAIN, PASS_SHADOW } from '../src/render/batchCull';
import { RouteFollower } from '../src/ui/perfRun';

/* The per-pass culler must draw exactly what Three.js's own per-instance culling would: no more (wasted work) and,
   above all, no less (a building missing from the picture). */

function batch(count: number, spread: number): { mesh: THREE.BatchedMesh; ids: number[]; box: number } {
  const g = new THREE.BoxGeometry(6, 5, 8);
  const mesh = new THREE.BatchedMesh(count, g.getAttribute('position').count, g.getIndex()!.count, new THREE.MeshBasicMaterial());
  const box = mesh.addGeometry(g);
  const ids: number[] = [];
  let seed = 7;
  const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count; i++) {
    const id = mesh.addInstance(box);
    mesh.setMatrixAt(id, m.compose(new THREE.Vector3((rnd() - 0.5) * spread, 0, (rnd() - 0.5) * spread), q.setFromAxisAngle(up, rnd() * 6), new THREE.Vector3(1, 1 + rnd(), 1)));
    ids.push(id);
  }
  return { mesh, ids, box };
}

function camera(x: number, z: number, yaw: number, far = 3000): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(68, 16 / 9, 0.2, far);
  c.rotation.order = 'YXZ';
  c.position.set(x, 1.1, z);
  c.rotation.set(-0.07, yaw, 0);
  c.updateMatrixWorld(true);
  return c;
}

/** What Three.js would draw: each instance's sphere against the camera's frustum. */
function expected(mesh: THREE.BatchedMesh, ids: number[], box: number, cam: THREE.Camera, allowed: (id: number) => boolean): number[] {
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  const m = new THREE.Matrix4(), s = new THREE.Sphere();
  return ids.filter((id) => {
    mesh.getMatrixAt(id, m);
    mesh.getBoundingSphereAt(box, s)!.applyMatrix4(m);
    return allowed(id) && frustum.intersectsSphere(s);
  });
}

const drawn = (mesh: THREE.BatchedMesh, ids: number[]): number[] => ids.filter((id) => mesh.getVisibleAt(id));

describe('BatchCuller', () => {
  it('draws exactly the instances whose spheres touch the view, from many cameras', () => {
    const { mesh, ids, box } = batch(1500, 1800);
    const culler = new BatchCuller(mesh, ids, () => box);
    culler.mask.fill(PASS_MAIN);
    for (let k = 0; k < 40; k++) {
      const cam = camera(Math.sin(k * 1.7) * 700, Math.cos(k * 2.3) * 700, k * 0.61, k % 3 === 0 ? 150 : 3000);
      culler.touch();
      culler.prepare(cam, PASS_MAIN);
      const want = expected(mesh, ids, box, cam, () => true);
      expect(drawn(mesh, ids)).toEqual(want);
      expect(culler.drawn).toBe(want.length);
    }
  });

  it('keeps each pass to the instances that carry its bit, and switches between passes cleanly', () => {
    const { mesh, ids, box } = batch(600, 600);
    const culler = new BatchCuller(mesh, ids, () => box);
    ids.forEach((id) => { culler.mask[id] = id % 3 === 0 ? 0 : id % 3 === 1 ? PASS_MAIN : PASS_MAIN | PASS_SHADOW; });
    const main = camera(0, 0, 0.4);
    const light = new THREE.OrthographicCamera(-80, 80, 80, -80, 0.1, 700);
    light.position.set(60, 200, 40);
    light.lookAt(0, 0, 0);
    light.updateMatrixWorld(true);
    for (let round = 0; round < 3; round++) {
      culler.touch();
      culler.prepare(light, PASS_SHADOW);
      expect(drawn(mesh, ids)).toEqual(expected(mesh, ids, box, light, (id) => id % 3 === 2));
      culler.prepare(main, PASS_MAIN);
      expect(drawn(mesh, ids)).toEqual(expected(mesh, ids, box, main, (id) => id % 3 !== 0));
    }
  });

  it('follows a mask change after touch(), and an empty mask draws nothing', () => {
    const { mesh, ids, box } = batch(200, 200);
    const culler = new BatchCuller(mesh, ids, () => box);
    const cam = camera(0, 150, 0);
    culler.prepare(cam, PASS_MAIN);
    expect(drawn(mesh, ids)).toEqual([]);
    culler.mask.fill(PASS_MAIN);
    culler.touch();
    culler.prepare(cam, PASS_MAIN);
    expect(drawn(mesh, ids).length).toBeGreaterThan(50);
    expect(mesh.sortObjects).toBe(true);
    expect(mesh.perObjectFrustumCulled).toBe(false);
  });
});

describe('RouteFollower (performance runs)', () => {
  it('follows the line to its end, slowing for a corner and ignoring doubled points', () => {
    const f = new RouteFollower([[0, 0], [0, -100], [0, -100], [80, -100]], 14);
    expect(f.length).toBeCloseTo(180, 6);
    let slowest = Infinity, t = 0, last = { x: 0, z: 0, h: 0, v: 0 };
    while (!f.done && t < 120) { last = f.advance(1 / 60); slowest = Math.min(slowest, last.v); t += 1 / 60; }
    expect(f.done).toBe(true);
    expect(last.x).toBeCloseTo(80, 3);
    expect(last.z).toBeCloseTo(-100, 3);
    expect(slowest).toBeCloseTo(5.5, 6);
    // North first (heading 0), east at the end (a quarter turn clockwise).
    expect(last.h).toBeCloseTo(Math.PI / 2, 2);
    expect(t).toBeGreaterThan(180 / 14);
  });
});
