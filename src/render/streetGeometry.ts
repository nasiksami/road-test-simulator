import { crossRoadOf, curbPath, halfWidthOf, pathPoint, propertyOffset, QUADRANTS, sOnStraight, type CurbPath } from '../world/curbs';
import type { Grid, Lot, Rect, World } from '../world/types';
import { keptLots, zRange } from '../world/grid';

/** Where one intersection's neighbourhood ends (R6 stage (a0)), in its own frame: z ranges (north, south) for the road
    surface and paint, and for the curb, boulevard and sidewalk on each side of the main street. The lots and fills
    passed in are the ones it keeps. Without a clip the whole neighbourhood is built, as for one intersection
    alone. */
export interface StreetClip {
  road: [number, number];
  east: [number, number];
  west: [number, number];
  lots: Lot[];
}

/** The approaches that stop: 'ns' (the main street's two) and 'ew' (the cross street's). */
export function stoppingRoads(world: World): Array<'ns' | 'ew'> {
  const c = world.control;
  if (!c) return ['ns'];
  return c.kind === 'allWayStop' ? ['ns', 'ew'] : [c.stop];
}

/* The road mesh generator (R5 stage (a)). Reads only the world JSON and returns plain arrays, so it runs in Node and is
   unit-tested; street.ts turns the result into Three.js meshes.

   Surfaces: asphalt (the roads, corner fillets and back lanes), concrete (gutters, curbs, sidewalks, aprons where the
   curb is lowered, driveways) and grass (boulevards and yards). Every top surface is cut so that no two overlap: two
   surfaces at the same place would flicker. Road paint, crack sealant, patches, grime and sidewalk joints are decals:
   quads laid on the surfaces and drawn with one atlas texture in one draw call.

   Coordinates: x east, z south, y up, metres. */

export type Vec3 = [number, number, number];

export interface MeshData {
  positions: number[];
  normals: number[];
  indices: number[];
}

/** Asphalt also carries, per vertex, where it is across its road: (signed metres from the road's centre line, offset
    of the lane centre the wheel tracks are worn round). 99 = not on a road lane (corner fillets). */
export interface AsphaltData extends MeshData {
  wear: number[];
}

export type DecalKind = 'centreLine' | 'stopLine' | 'crosswalk' | 'tarSnake' | 'patch' | 'oil' | 'grime' | 'joint';

/** Places in the decal atlas, as [u0, v0, u1, v1] with v measured from the top of the image. */
export const DECAL_REGIONS = {
  yellow: [0, 0, 1, 0.125],
  white: [0, 0.125, 1, 0.25],
  tarAcross: [0, 0.25, 1, 0.375],
  tarAlong: [0, 0.375, 1, 0.5],
  grime: [0, 0.5, 1, 0.625],
  patch: [0, 0.625, 0.5, 1],
  oil: [0.5, 0.625, 0.75, 0.875],
  joint: [0.75, 0.625, 1, 0.875],
} as const satisfies Record<string, readonly [number, number, number, number]>;
export type DecalRegion = keyof typeof DECAL_REGIONS;

/** A quad on a surface: corners go start-left, start-right, end-right, end-left; the atlas region's u runs from the
    start edge to the end edge. */
export interface Decal {
  kind: DecalKind;
  region: DecalRegion;
  corners: [Vec3, Vec3, Vec3, Vec3];
  /** Part of the region's u range to use, as fractions (default all of it). Short marks take a short slice, so the
      worn-paint pattern keeps its scale and a bar is not covered in a long line's worth of worn patches. */
  span?: [number, number];
}

export interface StreetGeometry {
  asphalt: AsphaltData;
  concrete: MeshData;
  grass: MeshData;
  decals: Decal[];
}

/** Lowered curb ramps from full height over this length at each end of a driveway, lane or crosswalk. */
const CURB_TRANSITION = 0.6;
/** Longest piece of a curved strip. */
const ARC_STEP = 0.5;
/** Painted dash and gap lengths and line widths (m). */
/** Metres of line the worn-paint strip in the decal atlas stands for. */
const PAINT_STRIP = 12;
const DASH = 3, GAP = 6, CENTRE_WIDTH = 0.15, STOP_WIDTH = 0.45, CROSS_EDGE = 0.2, CROSS_BAR = 0.5, CROSS_BAR_GAP = 0.6;
const JOINT_SPACING = 1.5, JOINT_WIDTH = 0.05;
/** Longest edge of a flat ground piece: long thin triangles lose depth precision from a low eye point. */
const TILE = 40;
/** Wear decals (cracks, patches) only this far along each road; the haze hides the rest. */
const WEAR_REACH = 320;
const UP: Vec3 = [0, 1, 0];

export class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];
  readonly wear: number[] = [];

  /** A flat or sloped quad (or triangle if two corners repeat), turned so its front faces along `want`. */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, want: Vec3 = UP, wear?: [number, number][]): void {
    this.polygon([a, b, c, d], want, wear);
  }

  /** A polygon fanned from its first corner: convex, or at least every corner visible from the first. */
  polygon(points: Vec3[], want: Vec3 = UP, wear?: [number, number][]): void {
    if (points.length < 3) return;
    // Normal of the whole polygon (Newell's method), flipped to face `want`.
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!, q = points[(i + 1) % points.length]!;
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    const sign = nx * want[0] + ny * want[1] + nz * want[2] < 0 ? -1 : 1;
    // Reverse the winding but keep the first corner first, since the fan is built from it.
    const order = sign < 0 ? [0, ...points.map((_, i) => points.length - 1 - i).slice(0, -1)] : points.map((_, i) => i);
    const base = this.positions.length / 3;
    for (const i of order) {
      const p = points[i]!;
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push((sign * nx) / len, (sign * ny) / len, (sign * nz) / len);
      if (wear) this.wear.push(...wear[i]!);
    }
    for (let i = 1; i + 1 < order.length; i++) this.indices.push(base, base + i, base + i + 1);
  }

  /** A vertical wall along the ground from (x0, z0) to (x1, z1), between heights that may differ at each end. */
  wall(x0: number, z0: number, x1: number, z1: number, lo0: number, hi0: number, lo1: number, hi1: number, want: Vec3): void {
    if (hi0 - lo0 < 1e-6 && hi1 - lo1 < 1e-6) return;
    this.quad([x0, lo0, z0], [x1, lo1, z1], [x1, hi1, z1], [x0, hi0, z0], want);
  }

  mesh(): MeshData {
    return { positions: this.positions, normals: this.normals, indices: this.indices };
  }
}

/** Small seeded generator for the wear decals: the same street every time. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

interface Cut {
  s0: number;
  s1: number;
  /** A driveway or lane continues at sidewalk height into the lot, so the sidewalk's back edge needs no step there. */
  paved: boolean;
}

/** Where along one quadrant's curb the curb is lowered: driveways and lane entries on the straights, crosswalk
    ramps on the corner arc. */
function cutsFor(world: World, p: CurbPath): Cut[] {
  const cuts: Cut[] = [];
  const r = world.road.cornerRadius;
  const along = (axis: 'z' | 'x', a: number, b: number, paved: boolean): void => {
    const s0 = sOnStraight(world, p, axis, a), s1 = sOnStraight(world, p, axis, b);
    cuts.push({ s0: Math.min(s0, s1), s1: Math.max(s0, s1), paved });
  };
  for (const lot of world.lots) {
    if (!lot.driveway) continue;
    const { from, to } = lot.driveway;
    if (lot.faces === 'west' || lot.faces === 'east') {
      if ((lot.faces === 'west' ? 1 : -1) === p.sx && Math.sign(from) === p.sz) along('z', from, to, true);
    } else if ((lot.faces === 'north' ? 1 : -1) === p.sz && Math.sign(from) === p.sx) along('x', from, to, true);
  }
  for (const lane of world.lanes) {
    if (Math.sign(lane.x0) === p.sx && Math.sign(lane.z0) === p.sz) along('x', lane.x0, lane.x1, true);
  }
  // Crosswalk ramps where the crossing meets the curb arc, on both roads (painted or not): the crossing over the main
  // street lies `crosswalk` m along it from the centre, the one over the cross street `crosswalkEw` m along that.
  const cz = halfWidthOf(world, 'ew') + r, cx = halfWidthOf(world, 'ns') + r;
  const tAt = (c: number, dist: number): number => Math.asin(Math.max(-1, Math.min(1, (c - dist) / r)));
  const ew = world.crosswalkEw ?? { near: world.crosswalk.nearZ, far: world.crosswalk.farZ };
  const tNear = tAt(cz, world.crosswalk.nearZ), tFar = tAt(cz, world.crosswalk.farZ);
  cuts.push({ s0: p.straightNS + r * tNear, s1: p.straightNS + r * tFar, paved: false });
  const xNear = tAt(cx, ew.near), xFar = tAt(cx, ew.far);
  cuts.push({ s0: p.straightNS + r * (Math.PI / 2 - xFar), s1: p.straightNS + r * (Math.PI / 2 - xNear), paved: false });
  cuts.sort((a, b) => a.s0 - b.s0);
  return cuts;
}

/** Points along the corner arc at the curb-path distances every strip uses, so neighbouring strips share edges. */
function arcStations(p: CurbPath): number[] {
  const n = Math.max(1, Math.ceil(p.arc / ARC_STEP));
  return Array.from({ length: n + 1 }, (_, i) => p.straightNS + (p.arc * i) / n);
}

/** Curb, boulevard and sidewalk along one quadrant, from `start` m along its path (where the side seam trims it). */
function buildQuadrantStrips(world: World, p: CurbPath, concrete: Builder, grass: Builder, decals: Decal[], start = 0): void {
  const { curb: C, boulevard: B, sidewalk: SW, grassHeight: G } = world.road;
  const h = C.height;
  const cuts = cutsFor(world, p);
  const T = CURB_TRANSITION;

  const stations = new Set<number>([start, p.total, ...arcStations(p)]);
  for (let s = TILE; s < p.straightNS; s += TILE) stations.add(p.straightNS - s);
  for (let s = TILE; s < p.straightEW; s += TILE) stations.add(p.straightNS + p.arc + s);
  for (const cut of cuts) for (const s of [cut.s0 - T, cut.s0, cut.s1, cut.s1 + T]) if (s > 0 && s < p.total) stations.add(s);
  const list = [...stations].filter((s) => s >= start).sort((a, b) => a - b);

  const curbTop = (s: number): number => {
    let y = h;
    for (const cut of cuts) {
      if (s >= cut.s0 && s <= cut.s1) return C.drop;
      if (s > cut.s0 - T && s < cut.s0) y = Math.min(y, C.drop + ((cut.s0 - s) / T) * (h - C.drop));
      if (s > cut.s1 && s < cut.s1 + T) y = Math.min(y, C.drop + ((s - cut.s1) / T) * (h - C.drop));
    }
    return y;
  };
  const inApron = (s: number): boolean => cuts.some((cut) => s >= cut.s0 - T - 1e-9 && s <= cut.s1 + T + 1e-9);
  const inPaved = (s: number): boolean => cuts.some((cut) => cut.paved && s >= cut.s0 - 1e-9 && s <= cut.s1 + 1e-9);

  const at = (s: number, d: number, y: number): Vec3 => {
    const q = pathPoint(world, p, s, d);
    return [q.x, y, q.z];
  };
  const normalAt = (s: number): Vec3 => {
    const a = pathPoint(world, p, s, 0), b = pathPoint(world, p, s, 1);
    return [b.x - a.x, 0, b.z - a.z];
  };
  const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
  const dB0 = C.top, dB1 = C.top + B, dS1 = C.top + B + SW;

  for (let i = 0; i + 1 < list.length; i++) {
    const sa = list[i]!, sb = list[i + 1]!;
    if (sb - sa < 1e-6) continue;
    const mid = (sa + sb) / 2;
    const n = normalAt(mid);
    const ya = curbTop(sa), yb = curbTop(sb);
    // Gutter, curb face and curb top.
    concrete.quad(at(sa, -C.gutter, 0), at(sb, -C.gutter, 0), at(sb, 0, 0), at(sa, 0, 0));
    const fa = at(sa, 0, 0), fb = at(sb, 0, 0);
    // Curb face up to the bevel, the bevel at 45°, then the flat top.
    const ba0 = Math.min(C.bevel, ya * 0.4), bb0 = Math.min(C.bevel, yb * 0.4);
    concrete.wall(fa[0], fa[2], fb[0], fb[2], 0, ya - ba0, 0, yb - bb0, neg(n));
    concrete.quad(at(sa, 0, ya - ba0), at(sb, 0, yb - bb0), at(sb, bb0, yb), at(sa, ba0, ya));
    concrete.quad(at(sa, ba0, ya), at(sb, bb0, yb), at(sb, dB0, yb), at(sa, dB0, ya));
    if (inApron(mid)) {
      // Lowered curb: concrete from the curb top up to the sidewalk instead of grass.
      concrete.quad(at(sa, dB0, ya), at(sb, dB0, yb), at(sb, dB1, h), at(sa, dB1, h));
    } else {
      const ba = at(sa, dB0, 0), bb = at(sb, dB0, 0);
      concrete.wall(ba[0], ba[2], bb[0], bb[2], G, Math.max(G, ya), G, Math.max(G, yb), n);
      grass.quad(at(sa, dB0, G), at(sb, dB0, G), at(sb, dB1, G), at(sa, dB1, G));
      const ia = at(sa, dB1, 0), ib = at(sb, dB1, 0);
      concrete.wall(ia[0], ia[2], ib[0], ib[2], G, h, G, h, neg(n));
    }
    concrete.quad(at(sa, dB1, h), at(sb, dB1, h), at(sb, dS1, h), at(sa, dS1, h));
    if (!inPaved(mid)) {
      const oa = at(sa, dS1, 0), ob = at(sb, dS1, 0);
      concrete.wall(oa[0], oa[2], ob[0], ob[2], G, h, G, h, n);
    }
  }
  // Steps where an apron meets the boulevard grass, across the boulevard, facing out of the apron.
  for (const cut of cuts) {
    for (const [s, dir] of [[cut.s0 - T, -1], [cut.s1 + T, 1]] as const) {
      if (s <= start || s >= p.total || inApron(s + dir * 1e-3)) continue;
      const q = pathPoint(world, p, s, 0);
      const a = at(s, dB0, 0), b = at(s, dB1, 0);
      concrete.wall(a[0], a[2], b[0], b[2], G, h, G, h, [dir * q.tx, 0, dir * q.tz]);
    }
  }
  // Sidewalk joints, every JOINT_SPACING along the path.
  const near = (s: number): boolean => Math.hypot(pathPoint(world, p, s, 0).x, pathPoint(world, p, s, 0).z) < WEAR_REACH;
  for (let s = JOINT_SPACING; s < p.total - 0.5; s += JOINT_SPACING) {
    if (s - JOINT_WIDTH < start || !near(s)) continue;
    const a = s - JOINT_WIDTH / 2, b = s + JOINT_WIDTH / 2;
    decals.push({ kind: 'joint', region: 'joint', corners: [at(a, dB1 + 0.02, h), at(a, dS1 - 0.02, h), at(b, dS1 - 0.02, h), at(b, dB1 + 0.02, h)] });
  }
  // Grime along the gutter on the straights: grit and leaves collect against the curb.
  for (const [s0, s1] of [[0, p.straightNS], [p.straightNS + p.arc, p.total]] as const) {
    for (let s = s0; s + 0.1 < s1; s += 4) {
      if (s < start || !near(s)) continue;
      const e = Math.min(s1, s + 4);
      decals.push({ kind: 'grime', region: 'grime', corners: [at(s, -C.gutter - 0.25, 0), at(s, -0.02, 0), at(e, -0.02, 0), at(e, -C.gutter - 0.25, 0)] });
    }
  }
}

/** The asphalt: the north-south road whole (within `zRange`), the east-west road on each side of it, and a fillet in
    each corner. */
function buildAsphalt(world: World, asphalt: Builder, zRange: [number, number] = [-Infinity, Infinity]): void {
  const { halfWidth: H, drawnLength: L, curb: C, laneOffset: lane } = world.road;
  const cross = crossRoadOf(world);
  const e = H - C.gutter, ez = cross.halfWidth - C.gutter, laneZ = cross.laneOffset;
  const segments = Math.ceil((2 * L) / TILE);
  for (let i = 0; i < segments; i++) {
    let z0 = -L + (2 * L * i) / segments, z1 = -L + (2 * L * (i + 1)) / segments;
    if (z1 <= zRange[0] || z0 >= zRange[1]) continue;
    z0 = Math.max(z0, zRange[0]); z1 = Math.min(z1, zRange[1]);
    asphalt.quad([-e, 0, z0], [e, 0, z0], [e, 0, z1], [-e, 0, z1], UP, [[-e, lane], [e, lane], [e, lane], [-e, lane]]);
  }
  for (const sx of [-1, 1]) {
    const half = Math.ceil((L - e) / TILE);
    for (let i = 0; i < half; i++) {
      const x0 = sx * (e + ((L - e) * i) / half), x1 = sx * (e + ((L - e) * (i + 1)) / half);
      asphalt.quad([x0, 0, -ez], [x1, 0, -ez], [x1, 0, ez], [x0, 0, ez], UP, [[-ez, laneZ], [-ez, laneZ], [ez, laneZ], [ez, laneZ]]);
    }
  }
  // Corner fillets: from the corner of the two strips out to the gutter's edge round the arc.
  for (const [sx, sz] of QUADRANTS) {
    const p = curbPath(world, sx, sz);
    const pts: Vec3[] = [[sx * e, 0, sz * ez]];
    for (const s of arcStations(p)) {
      const q = pathPoint(world, p, s, -C.gutter);
      pts.push([q.x, 0, q.z]);
    }
    asphalt.polygon(pts, UP, pts.map(() => [99, lane] as [number, number]));
  }
  // Back lanes, at sidewalk height, entered across the lowered curb.
  for (const lane0 of world.lanes) {
    const xc = (lane0.x0 + lane0.x1) / 2, y = C.height;
    const w: [number, number][] = [[lane0.x0 - xc, 0], [lane0.x1 - xc, 0], [lane0.x1 - xc, 0], [lane0.x0 - xc, 0]];
    // The lane's own tiles, trimmed to the range (so trimming moves nothing inside it).
    for (let z = lane0.z0; z < lane0.z1 - 1e-6; z += TILE) {
      const a = Math.max(z, zRange[0]), b = Math.min(lane0.z1, z + TILE, zRange[1]);
      if (b - a > 1e-6) asphalt.quad([lane0.x0, y, a], [lane0.x1, y, a], [lane0.x1, y, b], [lane0.x0, y, b], UP, w);
    }
  }
}

/** Clip a convex polygon (in one quadrant's positive frame) to the land beyond the property line, whose corner is
    rounded to follow the sidewalk's back edge. Sutherland-Hodgman against a convex outline. */
function clipToBlock(world: World, p: CurbPath, poly: [number, number][]): [number, number][] {
  const L = world.road.drawnLength * 4;
  const off = propertyOffset(world);
  const outline: [number, number][] = [];
  // The sidewalk's back edge in the positive frame, from far along the north-south road round to the east-west one.
  outline.push([halfWidthOf(world, 'ns') + off, L]);
  for (const s of arcStations(p)) {
    const q = pathPoint(world, { ...p, sx: 1, sz: 1 }, s, off);
    outline.push([q.x, q.z]);
  }
  outline.push([L, halfWidthOf(world, 'ew') + off], [L, L]);
  let out = poly;
  for (let i = 0; i < outline.length && out.length > 0; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    // The outline turns anticlockwise with x right and z up, so inside is to the left: a positive cross product.
    const inside = (q: [number, number]): number => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
    const next: [number, number][] = [];
    for (let j = 0; j < out.length; j++) {
      const cur = out[j]!, prev = out[(j + out.length - 1) % out.length]!;
      const ic = inside(cur), ip = inside(prev);
      if (ic >= -1e-9) {
        if (ip < -1e-9) next.push(lerp2(prev, cur, ip / (ip - ic)));
        next.push(cur);
      } else if (ip >= -1e-9) next.push(lerp2(prev, cur, ip / (ip - ic)));
    }
    out = next;
  }
  return out;
}

const lerp2 = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** A flat rectangle on the ground at height y, trimmed to the block, in tiles of at most TILE metres. `zRange` trims
    the tiles (each keeps its place, so trimming moves nothing inside the range). */
function blockRect(world: World, target: Builder, rect: Rect, y: number, zRange: [number, number] = [-Infinity, Infinity]): void {
  const trim = (t: Rect): void => {
    const z0 = Math.max(t.z0, zRange[0]), z1 = Math.min(t.z1, zRange[1]);
    if (z1 - z0 < 1e-6) return;
    blockTile(world, target, z0 === t.z0 && z1 === t.z1 ? t : { ...t, z0, z1 }, y);
  };
  if (rect.x1 - rect.x0 > TILE + 1e-6 || rect.z1 - rect.z0 > TILE + 1e-6) {
    const nx = Math.ceil((rect.x1 - rect.x0) / TILE), nz = Math.ceil((rect.z1 - rect.z0) / TILE);
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const x0 = rect.x0 + ((rect.x1 - rect.x0) * i) / nx, x1 = rect.x0 + ((rect.x1 - rect.x0) * (i + 1)) / nx;
        const z0 = rect.z0 + ((rect.z1 - rect.z0) * j) / nz, z1 = rect.z0 + ((rect.z1 - rect.z0) * (j + 1)) / nz;
        trim({ x0, x1, z0, z1 });
      }
    }
    return;
  }
  trim(rect);
}

function blockTile(world: World, target: Builder, rect: Rect, y: number): void {
  const sx = rect.x0 + rect.x1 >= 0 ? 1 : -1, sz = rect.z0 + rect.z1 >= 0 ? 1 : -1;
  const p = curbPath(world, sx, sz);
  const ax0 = Math.min(sx * rect.x0, sx * rect.x1), ax1 = Math.max(sx * rect.x0, sx * rect.x1);
  const az0 = Math.min(sz * rect.z0, sz * rect.z1), az1 = Math.max(sz * rect.z0, sz * rect.z1);
  const poly = clipToBlock(world, p, [[ax0, az0], [ax1, az0], [ax1, az1], [ax0, az1]]);
  if (poly.length >= 3) target.polygon(poly.map(([x, z]) => [sx * x, y, sz * z] as Vec3));
}

/** Concrete on a lot, as world rectangles: the driveway from the property line to the house (or, for a detached
    garage at its back, on to the garage), and for a lane garage an apron from the lane to the garage door. */
export function lotPads(world: World, lot: Lot): Rect[] {
  const alongZ = lot.faces === 'west' || lot.faces === 'east';
  // The lot's front (property) line: beside the main street, or beside the cross street.
  const P = halfWidthOf(world, alongZ ? 'ns' : 'ew') + propertyOffset(world);
  const pads: Rect[] = [];
  const inward = lot.faces === 'west' || lot.faces === 'north' ? 1 : -1;
  // A band reaching i0 to i1 metres into the lot from its front (property) line, over [a0, a1] along the frontage.
  const band = (i0: number, i1: number, a0: number, a1: number): Rect => {
    const c0 = inward * (P + i0), c1 = inward * (P + i1);
    const across = [Math.min(c0, c1), Math.max(c0, c1)] as const;
    return alongZ ? { x0: across[0], x1: across[1], z0: a0, z1: a1 } : { x0: a0, x1: a1, z0: across[0], z1: across[1] };
  };
  const depthOf = (r: Rect, near: boolean): number => {
    const a = alongZ ? (inward > 0 ? r.x0 : -r.x1) : (inward > 0 ? r.z0 : -r.z1);
    const b = alongZ ? (inward > 0 ? r.x1 : -r.x0) : (inward > 0 ? r.z1 : -r.z0);
    return (near ? a : b) - P;
  };
  const g = lot.garageRect;
  if (lot.driveway) {
    const end = lot.garage === 'drive' && g ? depthOf(g, true) : world.lotPlan.setback;
    pads.push(band(0, end, lot.driveway.from, lot.driveway.to));
  }
  if (lot.garage === 'lane' && g) {
    const a0 = alongZ ? g.z0 : g.x0, a1 = alongZ ? g.z1 : g.x1;
    pads.push(band(depthOf(g, false), world.lotPlan.depth, a0, a1));
  }
  return pads;
}

/** A lot's yard: grass, with its concrete (`lotPads`) a little higher and a low edge round it. */
function buildLot(world: World, lot: Lot, concrete: Builder, grass: Builder): void {
  const G = world.road.grassHeight, h = world.road.curb.height;
  const pads = lotPads(world, lot);
  // Cut the lot into cells along every pad edge; each cell is wholly concrete or wholly grass.
  const cuts = (lo: number, hi: number, values: number[]): number[] =>
    [...new Set([lo, hi, ...values.map((v) => Math.min(hi, Math.max(lo, v)))])].sort((a, b) => a - b);
  const xs = cuts(lot.x0, lot.x1, pads.flatMap((p) => [p.x0, p.x1]));
  const zs = cuts(lot.z0, lot.z1, pads.flatMap((p) => [p.z0, p.z1]));
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < zs.length; j++) {
      const rect = { x0: xs[i]!, x1: xs[i + 1]!, z0: zs[j]!, z1: zs[j + 1]! };
      if (rect.x1 - rect.x0 < 1e-6 || rect.z1 - rect.z0 < 1e-6) continue;
      const cx = (rect.x0 + rect.x1) / 2, cz = (rect.z0 + rect.z1) / 2;
      const paved = pads.some((p) => cx > p.x0 && cx < p.x1 && cz > p.z0 && cz < p.z1);
      blockRect(world, paved ? concrete : grass, rect, paved ? h : G);
    }
  }
  // The concrete's raised edge, except along the lot's own boundary (sidewalk or lane at the same height there).
  const onBoundary = (x0: number, z0: number, x1: number, z1: number): boolean =>
    (Math.abs(x0 - x1) < 1e-6 && (Math.abs(x0 - lot.x0) < 1e-6 || Math.abs(x0 - lot.x1) < 1e-6)) ||
    (Math.abs(z0 - z1) < 1e-6 && (Math.abs(z0 - lot.z0) < 1e-6 || Math.abs(z0 - lot.z1) < 1e-6));
  for (const p of pads) {
    const edges: Array<[number, number, number, number, Vec3]> = [
      [p.x0, p.z0, p.x1, p.z0, [0, 0, -1]], [p.x1, p.z1, p.x0, p.z1, [0, 0, 1]],
      [p.x0, p.z1, p.x0, p.z0, [-1, 0, 0]], [p.x1, p.z0, p.x1, p.z1, [1, 0, 0]],
    ];
    for (const [x0, z0, x1, z1, n] of edges) if (!onBoundary(x0, z0, x1, z1)) concrete.wall(x0, z0, x1, z1, G, h, G, h, n);
  }
}

/** Road paint, crack sealant, patches and oil: all on the asphalt at y = 0. */
function buildPaint(world: World, decals: Decal[]): void {
  const { halfWidth: H, drawnLength: L, curb: C, laneOffset: lane, cornerRadius: r, centreLine } = world.road;
  const cross = crossRoadOf(world);
  // Main street: half its asphalt (e) and where its corners begin along it (cz); cross street likewise (ez, cx).
  const e = H - C.gutter, ez = cross.halfWidth - C.gutter;
  const cx = H + r, cz = cross.halfWidth + r;
  const W = Math.min(L, WEAR_REACH);
  const rand = rng(world.lotPlan.seed ^ 0x5eed);
  const stops = stoppingRoads(world);
  const flatQuad = (kind: DecalKind, region: DecalRegion, ax: number, az: number, bx: number, bz: number, width: number): void => {
    // A strip of `width` from point a to point b.
    const len = Math.hypot(bx - ax, bz - az);
    const px = (-(bz - az) / len) * (width / 2), pz = ((bx - ax) / len) * (width / 2);
    decals.push({ kind, region, corners: [[ax - px, 0, az - pz], [ax + px, 0, az + pz], [bx + px, 0, bz + pz], [bx - px, 0, bz - pz]] });
  };

  // Wear first, so paint drawn later covers it. Legs along z belong to the main street, along x to the cross street.
  const legs: Array<{ along: 'z' | 'x'; sign: 1 | -1 }> = [
    { along: 'z', sign: 1 }, { along: 'z', sign: -1 }, { along: 'x', sign: 1 }, { along: 'x', sign: -1 },
  ];
  const onLeg = (leg: { along: 'z' | 'x'; sign: number }, dist: number, across: number): [number, number] =>
    leg.along === 'z' ? [across, leg.sign * dist] : [leg.sign * dist, across];
  for (const leg of legs) {
    const c = leg.along === 'z' ? cz : cx, eh = leg.along === 'z' ? e : ez;
    // Transverse cracks, sealed with tar, across the whole road every 12 to 30 m: the prairie freeze-thaw signature.
    for (let d = c + 4 + rand() * 10; d < W - 2; d += 12 + rand() * 18) {
      const [ax, az] = onLeg(leg, d + (rand() - 0.5) * 0.6, -eh + 0.1);
      const [bx, bz] = onLeg(leg, d + (rand() - 0.5) * 0.6, eh - 0.1);
      flatQuad('tarSnake', 'tarAcross', ax, az, bx, bz, 0.45);
    }
    // Longitudinal cracks: along the centre joint, and wandering in the wheel paths.
    for (let d = c + 2 + rand() * 20; d < W - 8; d += 15 + rand() * 30) {
      const across = rand() < 0.4 ? (rand() - 0.5) * 0.4 : (rand() < 0.5 ? -1 : 1) * (0.6 + rand() * (eh - 1.2));
      const len = 4 + rand() * 8;
      const [ax, az] = onLeg(leg, d, across);
      const [bx, bz] = onLeg(leg, Math.min(W - 1, d + len), across + (rand() - 0.5) * 0.8);
      flatQuad('tarSnake', 'tarAlong', ax, az, bx, bz, 0.4);
    }
    // Patches over old utility cuts.
    for (let d = c + 8 + rand() * 30; d < W - 6; d += 25 + rand() * 45) {
      const across = (rand() - 0.5) * (2 * eh - 3.5);
      const len = 1.4 + rand() * 2.4, wid = 1.2 + rand() * 1.6;
      const [ax, az] = onLeg(leg, d, across);
      const [bx, bz] = onLeg(leg, d + len, across);
      flatQuad('patch', 'patch', ax, az, bx, bz, wid);
    }
  }
  // Oil dropped where cars wait at the stop lines, in the middle of each lane.
  const S = world.stopLineZ, Sx = world.stopLineX ?? world.stopLineZ;
  if (stops.includes('ns')) {
    for (const sign of [1, -1] as const) {
      for (const k of [0.9, 2.6, 4.4]) {
        const z = sign * (S + k);
        flatQuad('oil', 'oil', sign * lane, z - 0.55, sign * lane, z + 0.55, 0.9 + rand() * 0.3);
      }
    }
  }
  if (stops.includes('ew')) {
    // On the cross street, traffic arriving from +x keeps right, to the north (-z).
    for (const sign of [1, -1] as const) {
      for (let i = 0; i < cross.lanes; i++) {
        const z = -sign * (cross.laneOffset + i * cross.laneWidth);
        for (const k of [0.9, 2.6, 4.4]) {
          const x = sign * (Sx + k);
          flatQuad('oil', 'oil', x - 0.55, z, x + 0.55, z, 0.9 + rand() * 0.3);
        }
      }
    }
  }

  // Centre lines, from the stop line on a road that stops, else from the end of the corner. Lane lines between the
  // lanes of a road with more than one each way.
  for (const leg of legs) {
    const main = leg.along === 'z';
    const kind = main ? centreLine : cross.centreLine;
    const start = main ? (stops.includes('ns') ? S : cz + 1) : (stops.includes('ew') ? Sx : cx + 1);
    const dashes = (): Array<[number, number]> => {
      const out: Array<[number, number]> = [];
      for (let d = start; d + 0.5 < L; d += DASH + GAP) out.push([d, Math.min(L, d + DASH)]);
      return out;
    };
    const line = (pieces: Array<[number, number]>, across: number, region: DecalRegion): void => {
      for (const [d0, d1] of pieces) {
        const [ax, az] = onLeg(leg, d0, across);
        const [bx, bz] = onLeg(leg, d1, across);
        flatQuad('centreLine', region, ax, az, bx, bz, CENTRE_WIDTH);
      }
    };
    if (kind === 'solidYellow') line([[start, L]], 0, 'yellow');
    else if (kind === 'dashedYellow') line(dashes(), 0, 'yellow');
    else if (kind === 'doubleYellow') for (const a of [-0.1 - CENTRE_WIDTH / 2, 0.1 + CENTRE_WIDTH / 2]) line([[start, L]], a, 'yellow');
    if (!main) {
      for (let i = 0; i + 1 < cross.lanes; i++) {
        const a = cross.laneOffset + (i + 0.5) * cross.laneWidth;
        for (const side of [-1, 1]) line(dashes(), side * a, 'white');
      }
    }
  }
  // Stop lines across each stopping approach, from the centre line to the gutter.
  // (Corners ordered so the atlas strip's long side runs along the line.)
  if (stops.includes('ns')) {
    decals.push({ kind: 'stopLine', region: 'white', corners: [[0.08, 0, S], [0.08, 0, S - STOP_WIDTH], [e, 0, S - STOP_WIDTH], [e, 0, S]] });
    decals.push({ kind: 'stopLine', region: 'white', corners: [[-0.08, 0, -S], [-0.08, 0, -S + STOP_WIDTH], [-e, 0, -S + STOP_WIDTH], [-e, 0, -S]] });
  }
  if (stops.includes('ew')) {
    decals.push({ kind: 'stopLine', region: 'white', corners: [[Sx, 0, -0.08], [Sx - STOP_WIDTH, 0, -0.08], [Sx - STOP_WIDTH, 0, -ez], [Sx, 0, -ez]] });
    decals.push({ kind: 'stopLine', region: 'white', corners: [[-Sx, 0, 0.08], [-Sx + STOP_WIDTH, 0, 0.08], [-Sx + STOP_WIDTH, 0, ez], [-Sx, 0, ez]] });
  }
  // Ladder crosswalks, both sides of the intersection, on each road whose crossings are marked: two edge lines and bars
  // between. The road widens round the corner arcs, so lines run to the gutter's edge where they are.
  const rr = r + C.gutter;
  const share = (length: number): number => Math.min(1, length / PAINT_STRIP);
  if (world.crosswalk.marked.includes('ns')) {
    const { nearZ, farZ } = world.crosswalk;
    const edgeAt = (z: number): number => {
      const dz = cz - z;
      return dz >= rr ? e : cx - Math.sqrt(rr * rr - dz * dz);
    };
    for (const sign of [1, -1] as const) {
      const line = (za: number, zb: number): void => {
        decals.push({ kind: 'crosswalk', region: 'white', corners: [
          [-edgeAt(za), 0, sign * za], [-edgeAt(zb), 0, sign * zb], [edgeAt(zb), 0, sign * zb], [edgeAt(za), 0, sign * za]] });
      };
      line(farZ, farZ + CROSS_EDGE);
      line(nearZ - CROSS_EDGE, nearZ);
      const inner = Math.min(edgeAt(farZ + CROSS_EDGE), edgeAt(nearZ - CROSS_EDGE)) - 0.3;
      // Every bar the same: a slice of the paint strip as long as the bar (the strip stands for PAINT_STRIP m of line),
      // so both crossings read as solid bars from any distance, not broken by worn patches.
      const z0 = sign * (farZ + CROSS_EDGE + 0.15), z1 = sign * (nearZ - CROSS_EDGE - 0.15);
      const sh = share(Math.abs(z1 - z0));
      let i = 0;
      for (let x = -inner; x + CROSS_BAR <= inner + 1e-9; x += CROSS_BAR + CROSS_BAR_GAP, i++) {
        const start = ((i * 0.37) % 1) * (1 - sh);
        decals.push({ kind: 'crosswalk', region: 'white', corners: [[x, 0, z0], [x + CROSS_BAR, 0, z0], [x + CROSS_BAR, 0, z1], [x, 0, z1]], span: [start, start + sh] });
      }
    }
  }
  if (world.crosswalk.marked.includes('ew')) {
    const { near, far } = world.crosswalkEw ?? { near: world.crosswalk.nearZ, far: world.crosswalk.farZ };
    const edgeAt = (x: number): number => {
      const dx = cx - x;
      return dx >= rr ? ez : cz - Math.sqrt(rr * rr - dx * dx);
    };
    for (const sign of [1, -1] as const) {
      const line = (xa: number, xb: number): void => {
        decals.push({ kind: 'crosswalk', region: 'white', corners: [
          [sign * xa, 0, -edgeAt(xa)], [sign * xb, 0, -edgeAt(xb)], [sign * xb, 0, edgeAt(xb)], [sign * xa, 0, edgeAt(xa)]] });
      };
      line(far, far + CROSS_EDGE);
      line(near - CROSS_EDGE, near);
      const inner = Math.min(edgeAt(far + CROSS_EDGE), edgeAt(near - CROSS_EDGE)) - 0.3;
      const x0 = sign * (far + CROSS_EDGE + 0.15), x1 = sign * (near - CROSS_EDGE - 0.15);
      const sh = share(Math.abs(x1 - x0));
      let i = 0;
      for (let z = -inner; z + CROSS_BAR <= inner + 1e-9; z += CROSS_BAR + CROSS_BAR_GAP, i++) {
        const start = ((i * 0.37) % 1) * (1 - sh);
        decals.push({ kind: 'crosswalk', region: 'white', corners: [[x0, 0, z], [x0, 0, z + CROSS_BAR], [x1, 0, z + CROSS_BAR], [x1, 0, z]], span: [start, start + sh] });
      }
    }
  }
}

/** One intersection's street, in its own frame. With a clip, only what this intersection keeps (see StreetClip). */
export function buildStreetGeometry(world: World, clip?: StreetClip): StreetGeometry {
  const asphalt = new Builder(), concrete = new Builder(), grass = new Builder();
  const decals: Decal[] = [];
  const roadRange: [number, number] = clip?.road ?? [-Infinity, Infinity];
  buildAsphalt(world, asphalt, roadRange);
  buildPaint(world, decals);
  // Paint inside the road range only.
  const painted = clip ? decals.filter((d) => d.corners.every((q) => q[2] > roadRange[0] - 1e-6 && q[2] <= roadRange[1] + 1e-6)) : decals;
  for (const [sx, sz] of QUADRANTS) {
    const p = curbPath(world, sx, sz);
    // The side seam trims the straight along the main street: the path starts L m out and comes in toward the corner.
    const range = clip ? (sx > 0 ? clip.east : clip.west) : null;
    const limit = range ? (sz > 0 ? range[1] : -range[0]) : Infinity;
    const start = Math.max(0, world.road.drawnLength - limit);
    buildQuadrantStrips(world, p, concrete, grass, painted, start);
  }
  for (const lot of clip?.lots ?? world.lots) buildLot(world, lot, concrete, grass);
  for (const fill of world.fills) blockRect(world, grass, fill, world.road.grassHeight, roadRange);
  return { asphalt: { ...asphalt.mesh(), wear: asphalt.wear }, concrete: concrete.mesh(), grass: grass.mesh(), decals: painted };
}

/** Bake decals into one mesh with atlas texture coordinates (v measured up from the bottom of the image, as WebGL
    reads a canvas texture flipped). */
export function bakeDecals(decals: Decal[]): MeshData & { uvs: number[] } {
  const b = new Builder();
  const uvs: number[] = [];
  for (const decal of decals) {
    const [r0, v0, r1, v1] = DECAL_REGIONS[decal.region];
    const [s0, s1] = decal.span ?? [0, 1];
    const u0 = r0 + (r1 - r0) * s0, u1 = r0 + (r1 - r0) * s1;
    const [a, bb, c, d] = decal.corners;
    const before = b.positions.length;
    b.polygon([a, bb, c, d], UP);
    const added = (b.positions.length - before) / 3;
    if (added === 0) continue;
    // polygon() may reverse the corner order to face up; work out which corner each new vertex is.
    const corners = [a, bb, c, d];
    const uv: Array<[number, number]> = [[u0, 1 - v0], [u0, 1 - v1], [u1, 1 - v1], [u1, 1 - v0]];
    for (let i = 0; i < added; i++) {
      const o = before + i * 3;
      const k = corners.findIndex((q) => q[0] === b.positions[o] && q[1] === b.positions[o + 1] && q[2] === b.positions[o + 2]);
      uvs.push(...uv[k < 0 ? 0 : k]!);
    }
  }
  return { ...b.mesh(), uvs };
}

/** The whole town's street, in world coordinates: each intersection's own street, clipped at its seams and moved
    into place. The road test's intersection comes first, built exactly as before. */
export function townStreetGeometry(grid: Grid): StreetGeometry {
  const out: StreetGeometry = { asphalt: { positions: [], normals: [], indices: [], wear: [] }, concrete: { positions: [], normals: [], indices: [] }, grass: { positions: [], normals: [], indices: [] }, decals: [] };
  const append = (into: MeshData, from: MeshData, dz: number): void => {
    const base = into.positions.length / 3;
    for (let i = 0; i < from.positions.length; i += 3) into.positions.push(from.positions[i]!, from.positions[i + 1]!, from.positions[i + 2]! + dz);
    for (const n of from.normals) into.normals.push(n);
    for (const i of from.indices) into.indices.push(base + i);
  };
  for (const g of grid.intersections) {
    const local = (which: 'road' | 'east' | 'west'): [number, number] => {
      const [a, b] = zRange(grid, g, which);
      return [a - g.z, b - g.z];
    };
    const s = buildStreetGeometry(g.local, { road: local('road'), east: local('east'), west: local('west'), lots: keptLots(grid, g) });
    append(out.asphalt, s.asphalt, g.z);
    for (const w of s.asphalt.wear) out.asphalt.wear.push(w);
    append(out.concrete, s.concrete, g.z);
    append(out.grass, s.grass, g.z);
    for (const d of s.decals) out.decals.push({ ...d, corners: d.corners.map(([x, y, z]) => [x, y, z + g.z]) as Decal['corners'] });
  }
  return out;
}
