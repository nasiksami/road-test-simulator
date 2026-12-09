import { triangulate } from '../world/streetSurface';
import * as THREE from 'three';

/* Buildings made here rather than downloaded: garages and the school (R5 stage (b)). They use the same parts
   ("slots") as the house pack, so one material paints and textures them all. Frame as for the pack: front on z = 0
   facing +z, centred across, ground at y = 0, metres. */

/** Which part of a building a triangle is. Must match SLOT_IDS in scripts/lib/houses.mjs. */
export const SLOT = { accent: 0, cladding: 1, roof: 2, trim: 3, glass: 4, metal: 5, slab: 6, door: 7 } as const;
export const SLOT_COUNT = 8;

type V3 = [number, number, number];

class Shape {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly slots: number[] = [];
  private readonly indices: number[] = [];

  /** A flat polygon, corners anticlockwise seen from the front. */
  poly(points: V3[], slot: number): void {
    const [a, b, c] = points as [V3, V3, V3];
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    const base = this.positions.length / 3;
    for (const p of points) {
      this.positions.push(...p);
      this.normals.push(n[0] / len, n[1] / len, n[2] / len);
      this.slots.push(slot);
    }
    for (let i = 1; i + 1 < points.length; i++) this.indices.push(base, base + i, base + i + 1);
  }

  /** An axis-aligned box from (x0, y0, z0) to (x1, y1, z1); `skip` leaves faces out ('bottom' etc.). */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, slot: number, skip: string[] = ['bottom'], topSlot = slot): void {
    const f = (name: string, pts: V3[], s = slot): void => { if (!skip.includes(name)) this.poly(pts, s); };
    f('front', [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
    f('back', [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]);
    f('left', [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]);
    f('right', [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]);
    f('top', [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], topSlot);
    f('bottom', [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('_slot', new THREE.Float32BufferAttribute(this.slots, 1));
    g.setIndex(this.indices);
    return g;
  }
}

/** Garage proportions (m). */
const GARAGE = { wall: 2.6, pitch: 4 / 12, eave: 0.35, gable: 0.25, fascia: 0.18, doorHeight: 2.13, doorInset: 0.06, singleDoor: 2.74, doubleDoor: 4.88 };

/** A garage `width` across its door and `depth` back from it: walls, a door in the front, and a gable roof with its
    ridge running front to back. A double door from 6 m wide. */
export function garageGeometry(width: number, depth: number): THREE.BufferGeometry {
  const s = new Shape();
  const G = GARAGE;
  const hw = width / 2, H = G.wall;
  const door = width >= 6 ? G.doubleDoor : G.singleDoor, hd = door / 2, dh = G.doorHeight;
  // Front wall round the door, the door set back a little, and the opening's sides and head.
  s.poly([[-hw, 0, 0], [-hd, 0, 0], [-hd, H, 0], [-hw, H, 0]], SLOT.cladding);
  s.poly([[hd, 0, 0], [hw, 0, 0], [hw, H, 0], [hd, H, 0]], SLOT.cladding);
  s.poly([[-hd, dh, 0], [hd, dh, 0], [hd, H, 0], [-hd, H, 0]], SLOT.cladding);
  const z = -G.doorInset;
  s.poly([[-hd, 0, z], [hd, 0, z], [hd, dh, z], [-hd, dh, z]], SLOT.door);
  s.poly([[-hd, 0, 0], [-hd, 0, z], [-hd, dh, z], [-hd, dh, 0]], SLOT.trim);
  s.poly([[hd, 0, z], [hd, 0, 0], [hd, dh, 0], [hd, dh, z]], SLOT.trim);
  s.poly([[-hd, dh, 0], [-hd, dh, z], [hd, dh, z], [hd, dh, 0]], SLOT.trim);
  // Sides and back.
  s.poly([[hw, 0, 0], [hw, 0, -depth], [hw, H, -depth], [hw, H, 0]], SLOT.cladding);
  s.poly([[-hw, 0, -depth], [-hw, 0, 0], [-hw, H, 0], [-hw, H, -depth]], SLOT.cladding);
  s.poly([[hw, 0, -depth], [-hw, 0, -depth], [-hw, H, -depth], [hw, H, -depth]], SLOT.cladding);
  // Gable ends.
  const ridge = H + hw * G.pitch;
  s.poly([[-hw, H, 0], [hw, H, 0], [0, ridge, 0]], SLOT.cladding);
  s.poly([[hw, H, -depth], [-hw, H, -depth], [0, ridge, -depth]], SLOT.cladding);
  // Roof: two slopes past the walls, their undersides (soffits), and fascia boards along the eaves.
  const ex = hw + G.eave, ey = H - G.eave * G.pitch, zf = G.gable, zb = -depth - G.gable, rt = ridge + 0.04;
  for (const side of [-1, 1] as const) {
    const top: V3[] = side > 0
      ? [[0, rt, zf], [ex, ey, zf], [ex, ey, zb], [0, rt, zb]]
      : [[-ex, ey, zf], [0, rt, zf], [0, rt, zb], [-ex, ey, zb]];
    s.poly(top, SLOT.roof);
    const under = top.map(([x, y, zz]) => [x, y - 0.12, zz] as V3).reverse();
    s.poly(under, SLOT.trim);
    // Fascia: a vertical board along the eave, facing out.
    const x = side * ex, yb = ey - G.fascia, yt = ey;
    const fascia: V3[] = [[x, yb, zf], [x, yb, zb], [x, yt, zb], [x, yt, zf]];
    s.poly(side > 0 ? fascia : fascia.slice().reverse(), SLOT.trim);
    // Rake boards on the gable ends of the roof.
    for (const zz of [zf, zb]) {
      const n = zz > 0 ? 1 : -1;
      const pts: V3[] = side > 0 ? [[0, rt, zz], [ex, ey, zz], [ex, ey - 0.12, zz], [0, rt - 0.12, zz]] : [[-ex, ey, zz], [0, rt, zz], [0, rt - 0.12, zz], [-ex, ey - 0.12, zz]];
      s.poly(n > 0 ? pts.slice().reverse() : pts, SLOT.trim);
    }
  }
  return s.geometry();
}

/** The school: a long single-storey brick classroom wing with bands of windows, a taller gym at one end, a flat roof
    with a capped parapet, and a canopy over the front doors. `width` across the front, `depth` back from it. */
export function schoolGeometry(width: number, depth: number): THREE.BufferGeometry {
  const s = new Shape();
  const hw = width / 2;
  const gymW = Math.min(18, width * 0.34), wingH = 4.2, gymH = 7.6, cap = 0.25;
  const wing0 = -hw, wing1 = hw - gymW, gym0 = wing1, gym1 = hw;
  const wingD = depth, gymD = depth * 0.85;
  // Classroom wing and gym: brick boxes with flat roofs (the roof slot, dark), a light parapet cap round each.
  s.box(wing0, 0, -wingD, wing1, wingH, 0, SLOT.accent, ['bottom'], SLOT.roof);
  s.box(gym0, 0, -gymD - 1, gym1, gymH, 0.6, SLOT.accent, ['bottom'], SLOT.roof);
  s.box(wing0 - 0.05, wingH, -wingD - 0.05, wing1, wingH + cap, 0.05, SLOT.trim, ['bottom', 'right']);
  s.box(gym0 - 0.05, gymH, -gymD - 1.05, gym1 + 0.05, gymH + cap, 0.65, SLOT.trim, ['bottom']);
  // Window bands on the wing, front and back: 3 m panes between brick piers, sill at 0.9 m.
  const pane = 3, pier = 0.6, y0 = 0.9, y1 = 2.9, entryHalf = 4.5;
  const ex = (wing0 + wing1) / 2;   // the entrance, in the middle of the wing
  for (let x = wing0 + 1.5; x + pane <= wing1 - 1.2; x += pane + pier) {
    if (x + pane > ex - entryHalf && x < ex + entryHalf) continue;   // leave the entrance clear
    s.poly([[x, y0, 0.02], [x + pane, y0, 0.02], [x + pane, y1, 0.02], [x, y1, 0.02]], SLOT.glass);
    s.poly([[x - 0.08, y0 - 0.12, 0.03], [x + pane + 0.08, y0 - 0.12, 0.03], [x + pane + 0.08, y0, 0.03], [x - 0.08, y0, 0.03]], SLOT.trim);
    s.poly([[x + pane, y0, -wingD - 0.02], [x, y0, -wingD - 0.02], [x, y1, -wingD - 0.02], [x + pane, y1, -wingD - 0.02]], SLOT.glass);
  }
  // High windows along the gym.
  for (let x = gym0 + 2; x + 2.4 <= gym1 - 1.5; x += 3.6) {
    s.poly([[x, 5.2, 0.62], [x + 2.4, 5.2, 0.62], [x + 2.4, 6.8, 0.62], [x, 6.8, 0.62]], SLOT.glass);
  }
  // Entrance: glazed doors with a flat canopy on two posts.
  const doorL = ex - 2.4, doorR = ex + 2.4;
  s.poly([[doorL, 0, 0.02], [doorR, 0, 0.02], [doorR, 2.4, 0.02], [doorL, 2.4, 0.02]], SLOT.door);
  s.poly([[doorL, 2.4, 0.02], [doorR, 2.4, 0.02], [doorR, 3.2, 0.02], [doorL, 3.2, 0.02]], SLOT.glass);
  s.box(ex - 4, 3.3, 0, ex + 4, 3.6, 3.6, SLOT.trim, []);
  for (const px of [ex - 3.6, ex + 3.6]) s.box(px - 0.12, 0, 3.1, px + 0.12, 3.3, 3.34, SLOT.metal);
  return s.geometry();
}

/** A left-right mirror image of a geometry (x negated, triangles turned to keep their fronts outward). */
export function mirrored(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = source.clone();
  const pos = g.getAttribute('position') as THREE.BufferAttribute, nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
    nrm.setX(i, -nrm.getX(i));
  }
  const index = g.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  return g;
}

/** A building that is its own outline pushed up (R8 stage (d): downtown and mid-size blocks, the exam centre).
    `outline` is about the building's middle, clockwise seen from above; `front` is the side with the doors.
    Brick or stucco walls, a band of windows on each storey (taller at street level), a flat roof with a cap.
    `plain` leaves the windows out (backdrop). `doors` adds glazed doors under a flat canopy on the front. */
export function blockGeometry(outline: [number, number][], height: number, levels: number, opts: { plain?: boolean; doors?: boolean; front?: { a: [number, number]; b: [number, number] } } = {}): THREE.BufferGeometry {
  const s = new Shape();
  const n = outline.length, storey = height / Math.max(1, levels), cap = 0.3;
  for (let i = 0; i < n; i++) {
    const a = outline[i]!, b = outline[(i + 1) % n]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.05) continue;
    const d: [number, number] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], out: [number, number] = [d[1], -d[0]];
    // Seen from outside, `b` is on the left.
    const at = (m: number, y: number, push = 0): V3 => [a[0] + d[0] * m + out[0] * push, y, a[1] + d[1] * m + out[1] * push];
    const panel = (m0: number, m1: number, y0: number, y1: number, slot: number, push = 0): void => s.poly([at(m1, y0, push), at(m0, y0, push), at(m0, y1, push), at(m1, y1, push)], slot);
    panel(0, l, 0, height, SLOT.cladding);
    panel(0, l, height, height + cap, SLOT.trim, 0.04);
    if (opts.plain || l < 4) continue;
    const isFront = opts.doors && opts.front && Math.hypot(opts.front.a[0] - a[0], opts.front.a[1] - a[1]) < 0.01;
    for (let k = 0; k < levels; k++) {
      const y0 = k * storey + (k === 0 ? 0.7 : 0.9), y1 = Math.min((k + 1) * storey - 0.5, k * storey + (k === 0 ? 2.9 : 2.4));
      if (y1 - y0 < 0.6) continue;
      // Panes about 2.4 m wide between piers, shared out along the wall.
      const count = Math.max(1, Math.floor((l - 1.2) / 3.2)), pitch = (l - 1.2) / count;
      for (let c = 0; c < count; c++) {
        const m0 = 0.6 + c * pitch + 0.35, m1 = 0.6 + (c + 1) * pitch - 0.35;
        if (isFront && k === 0 && m1 > l / 2 - 2.2 && m0 < l / 2 + 2.2) continue;   // the doors go here
        panel(m0, m1, y0, y1, SLOT.glass, 0.03);
      }
    }
    if (isFront) {
      const m = l / 2;
      panel(m - 1.8, m + 1.8, 0, 2.4, SLOT.door, 0.04);
      panel(m - 1.8, m + 1.8, 2.4, 3.0, SLOT.glass, 0.04);
      // A flat canopy over the doors, on two posts.
      const c0 = at(m - 3, 3.1, 0), c1 = at(m + 3, 3.1, 0), c2 = at(m + 3, 3.1, 2.6), c3 = at(m - 3, 3.1, 2.6);
      const lift = (p: V3, dy: number): V3 => [p[0], p[1] + dy, p[2]];
      s.poly([c3, c2, c1, c0], SLOT.trim);
      s.poly([c0, c1, c2, c3].map((p) => lift(p, 0.25)).reverse() as V3[], SLOT.trim);
      s.poly([lift(c2, 0), lift(c3, 0), lift(c3, 0.25), lift(c2, 0.25)], SLOT.trim);
      s.poly([lift(c3, 0), lift(c0, 0), lift(c0, 0.25), lift(c3, 0.25)], SLOT.trim);
      s.poly([lift(c1, 0), lift(c2, 0), lift(c2, 0.25), lift(c1, 0.25)], SLOT.trim);
      for (const pm of [m - 2.8, m + 2.8]) {
        const p0 = at(pm - 0.1, 0, 2.4), p1 = at(pm + 0.1, 0, 2.4), p2 = at(pm + 0.1, 0, 2.6), p3 = at(pm - 0.1, 0, 2.6);
        const up = (p: V3): V3 => [p[0], 3.1, p[2]];
        s.poly([p3, p2, up(p2), up(p3)], SLOT.metal);
        s.poly([p1, p0, up(p0), up(p1)], SLOT.metal);
        s.poly([p0, p3, up(p3), up(p0)], SLOT.metal);
        s.poly([p2, p1, up(p1), up(p2)], SLOT.metal);
      }
    }
  }
  // The roof, and the top of the cap (one flat lid a little above the roof line is enough at street level).
  const tris = triangulate(outline);
  for (let i = 0; i < tris.length; i += 3) {
    const p = outline[tris[i]!]!, q = outline[tris[i + 1]!]!, r = outline[tris[i + 2]!]!;
    const up = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) < 0;
    const y = height + cap;
    s.poly(up ? [[p[0], y, p[1]], [q[0], y, q[1]], [r[0], y, r[1]]] : [[p[0], y, p[1]], [r[0], y, r[1]], [q[0], y, q[1]]], SLOT.roof);
  }
  return s.geometry();
}
