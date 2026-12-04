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
