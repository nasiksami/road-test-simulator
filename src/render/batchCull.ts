import * as THREE from 'three';

/* Chooses which instances of a BatchedMesh are drawn in each pass (main view, a mirror, a shadow cascade).

   Three.js does this itself, but by walking every instance in every pass: reading its matrix, moving its bounding
   sphere, testing it and sorting the survivors. With thousands of buildings and trees and seven or eight passes a
   frame, that walk was most of the page's own work per frame (measured, R8). Here each instance's sphere is worked
   out once, the instances are sorted into ground cells, and a pass tests whole cells first: its cost follows what is
   in view, not what is on the map. When nothing changes between two frames, nothing is sent to the graphics card.

   Each instance carries a set of bits, one per kind of pass, saying where it may be drawn (set by its owner: distance
   limits, detail levels, which shadow cascades it reaches). An instance is drawn in a pass if its bit for that pass
   is set and its sphere touches the pass's view. */

const CELL = 96;   // m
/** Pass bits: the main view (and mirrors, and the ambient occlusion pass), then one per shadow cascade. */
export const PASS_MAIN = 1;
export const PASS_SHADOW = 2;
/** Every shadow cascade (up to four). */
export const PASS_SHADOWS = 30;

interface Cell { ids: number[]; box: THREE.Box3 }

const _frustum = new THREE.Frustum();
const _matrix = new THREE.Matrix4();
const _sphere = new THREE.Sphere();

export class BatchCuller {
  /** Per instance id: the passes it may be drawn in (bit i = pass i). Owners write it and call `touch()`. */
  readonly mask: Uint8Array;
  private readonly x: Float32Array;
  private readonly y: Float32Array;
  private readonly z: Float32Array;
  private readonly r: Float32Array;
  private readonly cells: Cell[] = [];
  /** Ids drawn by the mesh as it is set up now, and a flag per id. */
  private shown: number[] = [];
  private spare: number[] = [];
  private readonly isShown: Uint8Array;
  private readonly stamp: Uint32Array;
  private tick = 0;
  private lastCamera: THREE.Camera | null = null;
  private lastBit = 0;
  private dirty = true;

  /** `ids` are the mesh's instance ids, all placed already. `pad` widens every sphere (m), for anything the shader
      moves (trees in the wind). The mesh must sit at the origin, unturned. */
  constructor(private readonly mesh: THREE.BatchedMesh, ids: readonly number[], geometryOf: (id: number) => number, pad = 0) {
    const n = ids.reduce((m, id) => Math.max(m, id + 1), 0);
    this.mask = new Uint8Array(n);
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    this.r = new Float32Array(n);
    this.isShown = new Uint8Array(n);
    this.stamp = new Uint32Array(n);
    const byCell = new Map<string, Cell>();
    for (const id of ids) {
      mesh.getMatrixAt(id, _matrix);
      mesh.getBoundingSphereAt(geometryOf(id), _sphere);
      _sphere.applyMatrix4(_matrix);
      this.x[id] = _sphere.center.x;
      this.y[id] = _sphere.center.y;
      this.z[id] = _sphere.center.z;
      this.r[id] = _sphere.radius + pad;
      const key = `${Math.floor(_sphere.center.x / CELL)},${Math.floor(_sphere.center.z / CELL)}`;
      let cell = byCell.get(key);
      if (!cell) { cell = { ids: [], box: new THREE.Box3() }; byCell.set(key, cell); this.cells.push(cell); }
      cell.ids.push(id);
      const r = this.r[id]!;
      cell.box.expandByPoint(_sphere.center.clone().addScalar(r)).expandByPoint(_sphere.center.clone().addScalar(-r));
      // Start from a known state: nothing drawn until a pass asks.
      mesh.setVisibleAt(id, false);
    }
    // The mesh no longer culls for itself: it draws exactly what is switched on here.
    mesh.perObjectFrustumCulled = false;
    mesh.frustumCulled = false;
  }

  /** The owner changed masks or the cameras moved (call once per frame, before drawing). */
  touch(): void {
    this.dirty = true;
  }

  /** Set the mesh up for one pass: `bit` is the pass's bit in the masks, `camera` its camera. */
  prepare(camera: THREE.Camera, bit: number): void {
    // Near things first in the views that shade (they hide what is behind them before it is shaded: unsorted, the
    // main view cost the AMD chip about 0.3 ms more). The mesh sorts only what is switched on. Shadow maps only write
    // depth, so order does not matter there.
    this.mesh.sortObjects = bit === PASS_MAIN;
    // The same pass twice running (the leaves' two draws, the scene pass then the ambient occlusion pass): no change.
    if (!this.dirty && camera === this.lastCamera && bit === this.lastBit) return;
    this.dirty = false;
    this.lastCamera = camera;
    this.lastBit = bit;
    const mesh = this.mesh, mask = this.mask, stamp = this.stamp, isShown = this.isShown;
    const tick = ++this.tick;
    _frustum.setFromProjectionMatrix(_matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    const planes = _frustum.planes;
    const next = this.spare;
    next.length = 0;
    const x = this.x, y = this.y, z = this.z, r = this.r;
    for (const cell of this.cells) {
      if (!_frustum.intersectsBox(cell.box)) continue;
      const ids = cell.ids;
      for (let k = 0; k < ids.length; k++) {
        const id = ids[k]!;
        if ((mask[id]! & bit) === 0) continue;
        const px = x[id]!, py = y[id]!, pz = z[id]!, limit = -r[id]!;
        let inside = true;
        for (let p = 0; p < 6; p++) {
          const plane = planes[p]!, n = plane.normal;
          if (n.x * px + n.y * py + n.z * pz + plane.constant < limit) { inside = false; break; }
        }
        if (!inside) continue;
        stamp[id] = tick;
        next.push(id);
        if (isShown[id] === 0) { isShown[id] = 1; mesh.setVisibleAt(id, true); }
      }
    }
    const before = this.shown;
    for (let k = 0; k < before.length; k++) {
      const id = before[k]!;
      if (stamp[id] !== tick) { isShown[id] = 0; mesh.setVisibleAt(id, false); }
    }
    this.shown = next;
    this.spare = before;
  }

  /** How many instances the last pass drew. */
  get drawn(): number {
    return this.shown.length;
  }
}
