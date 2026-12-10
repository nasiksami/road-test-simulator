import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { QualityTuning, RenderTuning } from '../config/tuning';
import { townFurniture, type StreetFurniture } from '../world/furniture';
import type { Grid } from '../world/types';
import { BatchCuller, PASS_MAIN, PASS_SHADOW, PASS_SHADOWS } from './batchCull';

/* Street furniture (R5 stage (d)): street lights, fire hydrants, community mailboxes, garbage, recycling and organics
   carts, back-yard fences and the power poles along the back lanes, all built here from simple shapes with vertex
   colours. One BatchedMesh holds every piece (one draw call per pass, each piece culled on its own); the overhead
   wires are one line mesh that casts no shadow. Where everything stands comes from src/world/furniture.ts. */

const C = (hex: string): THREE.Color => new THREE.Color(hex);
const GALVANISED = C('#9ea4a7'), LUMINAIRE = C('#b8bbbd'), LENS = C('#eef0f1');
const HYDRANT_RED = C('#b3221c'), HYDRANT_CAP = C('#c9c7bf');
const MAILBOX = C('#d8dad6'), MAILBOX_DARK = C('#9fa3a3');
const CART = C('#ffffff'), CART_LID = C('#d9d9d9'), CART_WHEEL = C('#222222');
const FENCE = C('#8a7458'), FENCE_POST = C('#76624a');
const POLE_WOOD = C('#6e5c49'), CROSSARM = C('#5e4f40'), INSULATOR = C('#7d8a86');
/** Cart body colours by kind (instance colours): black garbage, blue recycling, green organics. */
const CART_COLOURS = { garbage: C('#2b2c2e'), recycling: C('#1f5ca3'), organics: C('#3d7438') } as const;
const WIRE = '#1e1f20';

/** Paint a geometry one colour and give it the attributes every furniture piece shares. */
function coloured(g: THREE.BufferGeometry, colour: THREE.Color, matrix?: THREE.Matrix4): THREE.BufferGeometry {
  if (matrix) g.applyMatrix4(matrix);
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = colour.r; col[i * 3 + 1] = colour.g; col[i * 3 + 2] = colour.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const at = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
/** A cylinder between two points. */
function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, colour: THREE.Color, segments = 8): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, segments, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return coloured(g, colour, new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, colour: THREE.Color): THREE.BufferGeometry => coloured(new THREE.BoxGeometry(w, h, d), colour, at(x, y, z));
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!g) throw new Error('furniture: could not merge');
  // BatchedMesh wants every geometry indexed.
  g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
  return g;
}

/* Each piece is built with its front toward -z (north) at the origin, standing on y = 0. */

/** A davit street light: a tapered galvanised pole, an arm reaching toward the road and a cobra-head luminaire. */
function streetLight(height: number, arm: number): THREE.BufferGeometry {
  const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  return merge([
    coloured(new THREE.CylinderGeometry(0.065, 0.11, height, 10), GALVANISED, at(0, height / 2, 0)),
    rod(v(0, height - 0.5, 0), v(0, height + 0.15, -0.45), 0.045, GALVANISED),
    rod(v(0, height + 0.15, -0.45), v(0, height + 0.3, -arm), 0.042, GALVANISED),
    box(0.3, 0.15, 0.72, 0, height + 0.27, -arm - 0.3, LUMINAIRE),
    box(0.22, 0.03, 0.46, 0, height + 0.18, -arm - 0.34, LENS),
  ]);
}

/** A fire hydrant: barrel, flange, bonnet, two hose nozzles and a pumper nozzle facing the road. */
function hydrant(): THREE.BufferGeometry {
  return merge([
    coloured(new THREE.CylinderGeometry(0.17, 0.17, 0.07, 12), HYDRANT_RED, at(0, 0.035, 0)),
    coloured(new THREE.CylinderGeometry(0.125, 0.135, 0.56, 12), HYDRANT_RED, at(0, 0.35, 0)),
    coloured(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 12), HYDRANT_RED, at(0, 0.655, 0)),
    coloured(new THREE.SphereGeometry(0.125, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), HYDRANT_CAP, at(0, 0.68, 0)),
    coloured(new THREE.CylinderGeometry(0.025, 0.035, 0.06, 5), HYDRANT_CAP, at(0, 0.83, 0)),
    rod(new THREE.Vector3(-0.1, 0.48, 0), new THREE.Vector3(-0.22, 0.48, 0), 0.045, HYDRANT_CAP),
    rod(new THREE.Vector3(0.1, 0.48, 0), new THREE.Vector3(0.22, 0.48, 0), 0.045, HYDRANT_CAP),
    rod(new THREE.Vector3(0, 0.42, -0.1), new THREE.Vector3(0, 0.42, -0.24), 0.07, HYDRANT_CAP),
  ]);
}

/** A generic community mailbox: a bank of small doors on a plinth (no markings). Its doors face -z. */
function mailbox(): THREE.BufferGeometry {
  const parts = [box(1.3, 0.3, 0.45, 0, 0.15, 0, MAILBOX_DARK), box(1.55, 1.15, 0.6, 0, 0.88, 0, MAILBOX), box(1.6, 0.06, 0.66, 0, 1.48, 0, MAILBOX_DARK)];
  // Door seams: thin darker strips just proud of the front.
  for (const x of [-0.39, 0, 0.39]) parts.push(box(0.012, 1.05, 0.01, x, 0.88, -0.305, MAILBOX_DARK));
  for (const y of [0.62, 0.88, 1.14]) parts.push(box(1.48, 0.012, 0.01, 0, y, -0.305, MAILBOX_DARK));
  return merge(parts);
}

/** A wheeled cart. Body and lid are white so the instance colour paints them; the wheels stay dark. */
function cart(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(0.58, 0.92, 0.68);
  // Slightly narrower at the bottom, as the real carts taper.
  const p = body.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { p.setX(i, p.getX(i) * 0.86); p.setZ(i, p.getZ(i) * 0.88); }
  body.computeVertexNormals();
  return merge([
    coloured(body, CART, at(0, 0.54, 0)),
    box(0.62, 0.05, 0.74, 0, 1.025, -0.01, CART_LID),
    rod(new THREE.Vector3(-0.31, 1.0, 0.36), new THREE.Vector3(0.31, 1.0, 0.36), 0.02, CART_LID, 6),
    rod(new THREE.Vector3(-0.3, 0.1, 0.3), new THREE.Vector3(-0.24, 0.1, 0.3), 0.1, CART_WHEEL, 10),
    rod(new THREE.Vector3(0.24, 0.1, 0.3), new THREE.Vector3(0.3, 0.1, 0.3), 0.1, CART_WHEEL, 10),
  ]);
}

/** One 2.4 m panel of board fence running along +x from its post, `height` tall. */
const PANEL = 2.4;
function fencePanel(height: number): THREE.BufferGeometry {
  // The boards are one slab whose two broad faces are cut into board-wide strips of two alternating tones (about
  // 60 triangles a panel, where separate board boxes cost 180).
  const boards = 12, bw = PANEL / boards, t = 0.022, z = 0.055, y0 = 0.04, y1 = height + 0.04;
  const pos: number[] = [], col: number[] = [], nrm: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[], colour: THREE.Color): void => {
    for (const p of [a, b, c, a, c, d]) { pos.push(...p); nrm.push(...n); col.push(colour.r, colour.g, colour.b); }
  };
  const light = FENCE, dark = FENCE.clone().multiplyScalar(0.84);
  for (let i = 0; i < boards; i++) {
    const x0 = i * bw, x1 = x0 + bw, colour = i % 2 ? dark : light;
    quad([x0, y0, z + t / 2], [x1, y0, z + t / 2], [x1, y1, z + t / 2], [x0, y1, z + t / 2], [0, 0, 1], colour);
    quad([x1, y0, z - t / 2], [x0, y0, z - t / 2], [x0, y1, z - t / 2], [x1, y1, z - t / 2], [0, 0, -1], colour);
  }
  quad([0, y1, z + t / 2], [PANEL, y1, z + t / 2], [PANEL, y1, z - t / 2], [0, y1, z - t / 2], [0, 1, 0], light);
  const slab = new THREE.BufferGeometry();
  slab.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  slab.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  slab.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return merge([
    box(0.09, height + 0.08, 0.09, 0, (height + 0.08) / 2, 0, FENCE_POST),
    slab,
    box(PANEL, 0.07, 0.04, PANEL / 2, 0.35, 0.02, FENCE_POST),
    box(PANEL, 0.07, 0.04, PANEL / 2, height - 0.2, 0.02, FENCE_POST),
  ]);
}

/** A wooden power pole with a crossarm across the lane (along x) and three insulators. */
function powerPole(height: number): THREE.BufferGeometry {
  const parts = [
    coloured(new THREE.CylinderGeometry(0.11, 0.15, height, 9), POLE_WOOD, at(0, height / 2, 0)),
    box(2.4, 0.1, 0.1, 0, height - 0.6, 0, CROSSARM),
  ];
  for (const x of POLE_INSULATORS) parts.push(coloured(new THREE.CylinderGeometry(0.04, 0.05, 0.16, 6), INSULATOR, at(x, height - 0.47, 0)));
  parts.push(coloured(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 6), INSULATOR, at(0, height - 2.6, -0.14)));
  return merge(parts);
}
const POLE_INSULATORS = [-1.05, -0.35, 1.05];

/** Rotation that turns a piece's front (-z) to face `facing` (radians, 0 = north, clockwise). */
const turn = (facing: number): THREE.Quaternion => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -facing);

export class Furniture {
  readonly group = new THREE.Group();
  readonly layout: StreetFurniture;
  private readonly spots: Array<{ id: number; x: number; z: number; geom: number; on: boolean }> = [];
  private readonly culler: BatchCuller;

  /** `layout` places a real map's furniture in place of the practice town's. */
  constructor(world: Grid, layout?: StreetFurniture) {
    this.layout = layout ?? townFurniture(world);
    const f = this.layout;
    const lp = world.furniturePlan;
    const geoms = {
      light: streetLight(lp.lights.height, lp.lights.arm),
      hydrant: hydrant(),
      mailbox: mailbox(),
      cart: cart(),
      fence: fencePanel(lp.fences.height),
      pole: powerPole(lp.poles.height),
    };
    // Fence panels: whole panels along each run, the last one shortened.
    const panels: Array<{ x: number; z: number; angle: number; scale: number }> = [];
    for (const run of f.fences) {
      const len = Math.hypot(run.x1 - run.x0, run.z1 - run.z0);
      const dx = (run.x1 - run.x0) / len, dz = (run.z1 - run.z0) / len;
      const angle = Math.atan2(-dz, dx);   // turns +x onto the run's direction
      for (let s = 0; s < len - 0.05; s += PANEL) panels.push({ x: run.x0 + dx * s, z: run.z0 + dz * s, angle, scale: Math.min(1, (len - s) / PANEL) });
    }
    const count = f.lights.length + f.hydrants.length + f.mailboxes.length + f.carts.length + f.poles.length + panels.length;
    let vertices = 0;
    for (const g of Object.values(geoms)) vertices += g.getAttribute('position').count;
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 });
    const mesh = new THREE.BatchedMesh(count, vertices, vertices * 2, material);
    mesh.name = 'furniture';
    const ids = Object.fromEntries(Object.entries(geoms).map(([k, g]) => [k, mesh.addGeometry(g)])) as Record<keyof typeof geoms, number>;
    const ground = world.road.grassHeight;
    const m = new THREE.Matrix4(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), white = new THREE.Color(1, 1, 1);
    const add = (geom: number, x: number, y: number, z: number, q: THREE.Quaternion, scale = one, colour = white): void => {
      const id = mesh.addInstance(geom);
      mesh.setMatrixAt(id, m.compose(v.set(x, y, z), q, scale));
      mesh.setColorAt(id, colour);
      this.spots.push({ id, x, z, geom, on: false });
    };
    // One light model, scaled to each light's height (taller on arterials, short on park paths).
    for (const p of f.lights) { const k = p.height / lp.lights.height; add(ids.light, p.x, ground, p.z, turn(p.facing), k === 1 ? one : new THREE.Vector3(k, k, k)); }
    for (const p of f.hydrants) add(ids.hydrant, p.x, ground, p.z, turn(p.facing));
    for (const p of f.mailboxes) add(ids.mailbox, p.x, ground, p.z, turn(p.facing));
    for (const p of f.carts) add(ids.cart, p.x, ground, p.z, turn(p.facing), one, CART_COLOURS[p.kind]);
    // Poles stand in the lane, which is at road level.
    for (const p of f.poles) add(ids.pole, p.x, 0, p.z, turn(p.facing));
    for (const p of panels) add(ids.fence, p.x, ground, p.z, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.angle), new THREE.Vector3(p.scale, 1, 1));
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    for (const g of Object.values(geoms)) g.dispose();
    const geomOf = new Map(this.spots.map((s) => [s.id, s.geom]));
    const culler = new BatchCuller(mesh, this.spots.map((s) => s.id), (id) => geomOf.get(id)!);
    this.culler = culler;
    const render = mesh.onBeforeRender.bind(mesh);
    const shadow = mesh.onBeforeShadow.bind(mesh);
    mesh.onBeforeRender = (...args) => { culler.prepare(args[2], PASS_MAIN); render(...args); };
    mesh.onBeforeShadow = (...args) => { culler.prepare(args[3], PASS_SHADOW); shadow(...args); };
    this.group.add(mesh, this.wires(world));
  }

  /** Overhead wires between neighbouring poles of each lane, sagging, from each insulator and the lower cable. */
  private wires(world: Grid): THREE.LineSegments {
    const pts: number[] = [];
    const h = world.furniturePlan.poles.height;
    const byLane = new Map<number, StreetFurniture['poles']>();
    for (const p of this.layout.poles) byLane.set(p.lane, [...(byLane.get(p.lane) ?? []), p]);
    const SEG = 8;
    for (const poles of byLane.values()) {
      for (let i = 1; i < poles.length; i++) {
        const a = poles[i - 1]!, b = poles[i]!;
        const q = turn(a.facing);
        const attach = [...POLE_INSULATORS.map((x) => new THREE.Vector3(x, h - 0.38, 0)), new THREE.Vector3(0, h - 2.6, -0.14)];
        for (const [k, local] of attach.entries()) {
          const off = local.clone().applyQuaternion(q);
          const sag = k === attach.length - 1 ? 0.55 : 0.35;
          for (let s = 0; s < SEG; s++) {
            for (const t of [s / SEG, (s + 1) / SEG]) {
              pts.push(a.x + off.x + (b.x - a.x) * t, off.y - sag * 4 * t * (1 - t), a.z + off.z + (b.z - a.z) * t);
            }
          }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: WIRE }));
    lines.name = 'wires';
    return lines;
  }

  /** Hide pieces beyond the furniture range (fences and carts far down the street are not worth their triangles). */
  update(t: RenderTuning, q: QualityTuning, camera: THREE.Camera): void {
    const range = t.furnitureRange * q.detailRange;
    const r2 = range * range;
    const cx = camera.position.x, cz = camera.position.z;
    for (const s of this.spots) {
      const on = (s.x - cx) ** 2 + (s.z - cz) ** 2 < r2;
      if (on !== s.on) { s.on = on; this.culler.mask[s.id] = on ? PASS_MAIN | PASS_SHADOWS : 0; }
    }
    this.culler.touch();
  }
}
