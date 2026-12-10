import type { LaneEdge, LaneGraph } from './laneGraph';
import type { P2 } from './sight';
import { heading, join, laneCounts, laneOffsets, nearestOnLine, offsetLine, pointAt, slice, turnAngle, type StreetGraphInfo } from './streetLaneGraph';
import type { JunctionArm, Street, StreetPiece, StreetWorld } from './streetWorld';

/* The shape of the road surface of a street-and-junction world (R8 stage (c)). Pure: no Three.js, no DOM.
   The renderer turns these shapes into meshes; the checks here ask whether every lane and turning path keeps clear
   of the curbs.

   - A street is a strip: cross-sections along its rounded centre line, from where one junction's surface ends to
     where the next begins.
   - A junction is one outline: going clockwise, each arm's mouth (left edge, right edge), then a rounded corner to
     the next arm. Two carriageways of one divided road are joined straight across their median.
   - Curbs run along both sides of every street and round every junction corner, with the road on their left.
   - Beside a road the ground is level with the curb top for `shoulder` metres and then falls to the open ground,
     but never onto another road: that is what makes medians and the islands at slip lanes.
   - Painted lines are drawn from the lane graph's own lane lines, so a lane and its markings cannot disagree. */

const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k];
const len = (a: P2): number => Math.hypot(a[0], a[1]);
const unit = (a: P2): P2 => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const right = (d: P2): P2 => [-d[1], d[0]];
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** One cross-section of a street. */
export interface Station {
  /** Metres along the rounded centre line. */
  m: number;
  p: P2;
  /** Left and right edge of the asphalt (left and right of the a-to-b direction). */
  l: P2;
  r: P2;
  hw: number;
  /** Where the lanes sit across the street here (offsets to the right of the centre line). */
  fwd: number[];
  back: number[];
  laneWidth: number;
}

export interface RoadStrip {
  street: string;
  oneway: boolean;
  stations: Station[];
}

export interface JunctionSurface {
  id: string;
  /** Clockwise on the map (north up). */
  outline: P2[];
  /** Small pieces that fill in where two mouths overlap. */
  patches: P2[][];
}

export interface Marking {
  kind: 'centre' | 'lane' | 'stop' | 'crosswalk';
  colour: 'yellow' | 'white';
  pts: P2[];
  width: number;
  dashed: boolean;
}

export interface Drive { line: P2[]; width: number; kind: 'backLane' | 'driveway' }
export interface Opening { a: P2; b: P2; n: P2 }
export interface WalkStrip { pts: P2[]; width: number; kind: 'sidewalk' | 'path' }

export interface StreetSurface {
  roads: RoadStrip[];
  junctions: JunctionSurface[];
  /** Curb lines, each with the road on its left. */
  curbs: P2[][];
  markings: Marking[];
  walks: WalkStrip[];
  backLanes: P2[][];
  /** Everything a car may drive along that is not a street: back lanes and driveways. */
  drives: Drive[];
  /** Gaps in the curb where a drive meets a street: the two ends of the gap along the curb, and the way out. */
  openings: Opening[];
  /** Anything the builder could not shape properly. */
  problems: string[];
  /** Is the point on asphalt (or within `margin` of it)? */
  inRoad(p: P2, margin?: number): boolean;
  /** Is the point somewhere a wheel may be without having mounted a curb: asphalt, a back lane or a driveway? */
  drivable(p: P2): boolean;
  /** Distance to the nearest curb (m). */
  curbDistance(p: P2): number;
  /** Height of the ground at a point off the road. */
  groundHeight(p: P2): number;
  /** How far the level shoulder may reach from a curb point along `n` before it would meet another road. */
  shoulderReach(p: P2, n: P2): number;
}

/** Triangles of a simple polygon by ear clipping: indices into `poly`. */
/** A sampled line with the points that add nothing taken out: what is left stays within 0.1 m of the samples. */
function thin(pts: P2[]): P2[] {
  if (pts.length < 3) return pts;
  const a = pts[0]!, b = pts[pts.length - 1]!, d = unit(sub(b, a));
  let worst = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) { const q = sub(pts[i]!, a), off = Math.abs(q[0] * d[1] - q[1] * d[0]); if (off > worst) { worst = off; at = i; } }
  return worst < 0.1 ? [a, b] : [...thin(pts.slice(0, at + 1)).slice(0, -1), ...thin(pts.slice(at))];
}

export function triangulate(poly: P2[]): number[] {
  const n = poly.length;
  if (n < 3) return [];
  let area = 0;
  for (let i = 0; i < n; i++) { const p = poly[i]!, q = poly[(i + 1) % n]!; area += p[0] * q[1] - q[0] * p[1]; }
  const idx = poly.map((_, i) => i);
  if (area < 0) idx.reverse();
  const cr = (a: P2, b: P2, c: P2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p: P2, a: P2, b: P2, c: P2): boolean => cr(a, b, p) >= -1e-9 && cr(b, c, p) >= -1e-9 && cr(c, a, p) >= -1e-9;
  const out: number[] = [];
  let guard = n * n;
  while (idx.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length]!, ib = idx[i]!, ic = idx[(i + 1) % idx.length]!;
      const a = poly[ia]!, b = poly[ib]!, c = poly[ic]!;
      if (cr(a, b, c) <= 1e-9) continue;
      let ear = true;
      for (const k of idx) if (k !== ia && k !== ib && k !== ic && inside(poly[k]!, a, b, c)) { ear = false; break; }
      if (!ear) continue;
      out.push(ia, ib, ic);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) idx.splice(0, 1);   // a sliver or a touch: drop a corner and go on
  }
  if (idx.length === 3) out.push(idx[0]!, idx[1]!, idx[2]!);
  return out;
}

export function pointInPolygon(p: P2, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function selfIntersects(poly: P2[]): boolean {
  const n = poly.length;
  const cr = (a: P2, b: P2, c: P2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    for (let k = i + 2; k < n; k++) {
      if (i === 0 && k === n - 1) continue;
      const c = poly[k]!, d = poly[(k + 1) % n]!;
      if (cr(a, b, c) * cr(a, b, d) < -1e-9 && cr(c, d, a) * cr(c, d, b) < -1e-9) return true;
    }
  }
  return false;
}

function hull(points: P2[]): P2[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (a: P2, b: P2, c: P2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (list: P2[]): P2[] => { const h: P2[] = []; for (const p of list) { while (h.length >= 2 && cr(h[h.length - 2]!, h[h.length - 1]!, p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half([...pts].reverse())];
}

/** A grid of buckets for finding line segments near a point. */
class SegmentGrid<T> {
  private readonly cells = new Map<string, { a: P2; b: P2; item: T }[]>();
  constructor(private readonly size: number) {}
  add(a: P2, b: P2, item: T, pad = 0): void {
    const x0 = Math.floor((Math.min(a[0], b[0]) - pad) / this.size), x1 = Math.floor((Math.max(a[0], b[0]) + pad) / this.size);
    const z0 = Math.floor((Math.min(a[1], b[1]) - pad) / this.size), z1 = Math.floor((Math.max(a[1], b[1]) + pad) / this.size);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = `${x},${z}`; const c = this.cells.get(k); if (c) c.push({ a, b, item }); else this.cells.set(k, [{ a, b, item }]); }
  }
  clear(): void { this.cells.clear(); }
  at(p: P2): { a: P2; b: P2; item: T }[] {
    return this.cells.get(`${Math.floor(p[0] / this.size)},${Math.floor(p[1] / this.size)}`) ?? [];
  }
}

const segDist = (p: P2, a: P2, b: P2): { d: number; t: number } => {
  const ab = sub(b, a), L2 = dot(ab, ab);
  const t = L2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2)) : 0;
  return { d: len(sub(p, add(a, mul(ab, t)))), t };
};

/** Where two streets leave a junction side by side, the ground between them comes to a point at the junction. The
    point is cut back to a blunt nose this wide (map polish pack A1): the legs are paved from the point out to
    there, never less than `minLeg` (which also takes the point off a square corner) nor more than `maxLeg`. */
export const NOSE = { width: 1.2, minLeg: 2, maxLeg: 16 } as const;
/** On the inside of a bend tighter than the road is wide, the edge is drawn as a curve from this far before the
    bend's corner to this far after it (m). */
const INSIDE_CURVE = 3;

/** An edge of a street beside its centre line, with the loops taken out: where the edge runs backward (the
    inside of a bend tighter than the half width) those points are laid on a curve round the corner instead. */
function unfold(edge: P2[], centre: P2[]): P2[] {
  const out = edge.map((p): P2 => [p[0], p[1]]);
  const backward = (i: number): boolean => { const c = sub(centre[i]!, centre[i - 1]!), l = len(c); return l > 0.05 && dot(c, sub(edge[i]!, edge[i - 1]!)) / l < -0.02; };
  for (let i = 1; i < edge.length; i++) {
    if (!backward(i)) continue;
    let k = i;
    while (k + 1 < edge.length && backward(k + 1)) k++;
    // The folded points are i - 1 to k. The corner is about their middle; the curve starts and ends INSIDE_CURVE from it.
    const corner = mid(edge[i - 1]!, edge[k]!);
    let w0 = i - 1, w1 = k;
    while (w0 > 0 && len(sub(edge[w0]!, corner)) < INSIDE_CURVE) w0--;
    while (w1 < edge.length - 1 && len(sub(edge[w1]!, corner)) < INSIDE_CURVE) w1++;
    const a = edge[w0]!, b = edge[w1]!;
    for (let n = w0 + 1; n < w1; n++) {
      const t = (n - w0) / (w1 - w0), u = 1 - t;
      out[n] = [u * u * a[0] + 2 * u * t * corner[0] + t * t * b[0], u * u * a[1] + 2 * u * t * corner[1] + t * t * b[1]];
    }
    i = k;
  }
  return out;
}

/** How far a curb's shoulder is looked for, and so how far from a curb `curbDistance` is exact (m). */
const REACH = 12;

export function buildStreetSurface(world: StreetWorld, graph: LaneGraph & { info: StreetGraphInfo }): StreetSurface {
  const plan = world.surfacePlan, lanePlan = world.lanePlan, info = graph.info;
  const problems: string[] = [];
  const streets = new Map(world.streets.map((s) => [s.id, s]));

  // --- Streets: cross-sections from cut to cut.
  const EASE = 4;
  const roads: RoadStrip[] = [];
  const stripOf = new Map<string, RoadStrip>();
  for (const s of world.streets) {
    const L = info.lines.get(s.id)!;
    const from = info.cuts.get(`${s.id}:a`) ?? 0, to = L.length - (info.cuts.get(`${s.id}:b`) ?? 0);
    if (to - from < 0.5) { problems.push(`${s.id}: no room for a surface between its junctions`); continue; }
    const pieceAt = (m: number): StreetPiece => { const mm = m / L.scale; return s.pieces.find((p) => mm <= p.to + 1e-6) ?? s.pieces[s.pieces.length - 1]!; };
    const bounds = s.pieces.slice(1).map((p) => p.from * L.scale);
    /** Width, eased over a few metres where two pieces of different width meet. */
    const widthAt = (m: number): number => {
      for (let i = 0; i < bounds.length; i++) {
        const b = bounds[i]!;
        if (Math.abs(m - b) < EASE) { const w0 = s.pieces[i]!.width, w1 = s.pieces[i + 1]!.width; return w0 + ((w1 - w0) * (m - (b - EASE))) / (2 * EASE); }
      }
      return pieceAt(m).width;
    };
    const base = slice(L.line, from, to);
    const ms = [...base.ms, ...bounds.flatMap((b) => [b - EASE, b + EASE]).filter((m) => m > from + 0.5 && m < to - 0.5)].sort((x, y) => x - y);
    // No piece longer than the plan's step.
    const all: number[] = [];
    ms.forEach((m, i) => {
      if (i > 0) { const gap = m - ms[i - 1]!, n = Math.ceil(gap / plan.step); for (let k = 1; k < n; k++) all.push(ms[i - 1]! + (gap * k) / n); }
      if (i === 0 || m - ms[i - 1]! > 0.05) all.push(m);
    });
    const centre = all.map((m) => pointAt(L.line, m).p);
    const hw = all.map((m) => widthAt(m) / 2);
    const rightEdge = unfold(offsetLine(centre, hw), centre), leftEdge = unfold(offsetLine(centre, hw.map((w) => -w)), centre);
    const count = laneCounts(world, s);
    const strip: RoadStrip = {
      street: s.id, oneway: s.oneway,
      stations: all.map((m, i) => {
        const o = laneOffsets(world, s, pieceAt(m), count.fwd, count.back);
        return { m, p: centre[i]!, l: leftEdge[i]!, r: rightEdge[i]!, hw: hw[i]!, fwd: o.fwd, back: o.back, laneWidth: o.laneWidth };
      }),
    };
    roads.push(strip);
    stripOf.set(s.id, strip);
  }

  // --- Junctions: one outline each, and the curb round each corner.
  const curbs: P2[][] = [];
  const junctions: JunctionSurface[] = [];
  interface Mouth { arm: JunctionArm; l: P2; r: P2; d: P2; c: P2 }
  /** Curbs of streets that start late: `street:end:side` to the metres of edge paved over by a nose. */
  const trimmed = new Map<string, number>();
  /** The edge of a mouth's street on one side (looking out from the junction), from the junction outward. */
  const edgeOut = (m: Mouth, side: 'l' | 'r'): { pts: P2[]; key: string } => {
    const st = stripOf.get(m.arm.street)!.stations, a = m.arm.end === 'a';
    const own = a ? side : side === 'l' ? 'r' : 'l';
    return { pts: (a ? st : [...st].reverse()).map((x) => x[own]), key: `${m.arm.street}:${m.arm.end}:${own}` };
  };
  const edgeLength = (pts: P2[]): number => pts.slice(1).reduce((n, p, i) => n + len(sub(p, pts[i]!)), 0);
  /** A line without its first `from` and last `to` metres. */
  const cutLine = (pts: P2[], from: number, to: number): P2[] => {
    const total = edgeLength(pts);
    if (from <= 0 && to <= 0) return pts;
    const out: P2[] = [alongLine(pts, from)];
    let at = 0;
    for (let i = 1; i < pts.length; i++) { at += len(sub(pts[i]!, pts[i - 1]!)); if (at > from + 0.01 && at < total - to - 0.01) out.push(pts[i]!); }
    out.push(alongLine(pts, total - to));
    return out;
  };
  /** Blunt the point where lines a and b leave `tip` close together: pave the legs, put a curb across the nose, and
      note which street curbs start late (a line with a key is a street's edge). Returns the leg (m), 0 if left alone. */
  const blunt = (tip: P2, a: P2[], keyA: string | null, b: P2[], keyB: string | null, patches: P2[][]): number => {
    if (a.length < 2 || b.length < 2 || (keyA && trimmed.has(keyA)) || (keyB && trimmed.has(keyB))) return 0;
    const da = unit(sub(alongLine(a, 3), a[0]!)), db = unit(sub(alongLine(b, 3), b[0]!));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(da, db))));
    // (Edges that part by more than 135 degrees are one curb carrying on: no corner there.)
    if (angle > (135 * Math.PI) / 180) return 0;
    const leg = Math.min(NOSE.maxLeg, Math.max(NOSE.minLeg, NOSE.width / 2 / Math.max(0.02, Math.sin(angle / 2))), edgeLength(a) / 3, edgeLength(b) / 3);
    if (leg < 1) return 0;
    const pa = alongLine(a, leg), pb = alongLine(b, leg);
    patches.push(hull([tip, pa, pb]));
    if (keyA) trimmed.set(keyA, leg);
    if (keyB) trimmed.set(keyB, leg);
    // The nose's curb, with the road (the paved point) on its left.
    const paved = add(mid(pa, pb), mul(right(unit(sub(pb, pa))), -0.2));
    curbs.push(pointInPolygon(paved, [tip, pa, pb]) ? [pa, pb] : [pb, pa]);
    return leg;
  };
  const alongLine = (pts: P2[], d: number): P2 => {
    for (let i = 1; i < pts.length; i++) { const l = len(sub(pts[i]!, pts[i - 1]!)); if (d <= l || i === pts.length - 1) return add(pts[i - 1]!, mul(unit(sub(pts[i]!, pts[i - 1]!)), Math.min(d, l))); d -= l; }
    return pts[0]!;
  };
  for (const j of world.junctions) {
    const mouths: Mouth[] = [];
    for (const arm of j.arms) {
      const strip = stripOf.get(arm.street);
      if (!strip) continue;
      const st = strip.stations, a = arm.end === 'a';
      const s0 = a ? st[0]! : st[st.length - 1]!, s1 = a ? st[1]! : st[st.length - 2]!;
      // Looking outward from the junction: at the a end the strip's right edge is on the right, at the b end its left.
      mouths.push({ arm, l: a ? s0.l : s0.r, r: a ? s0.r : s0.l, d: unit(sub(s1.p, s0.p)), c: s0.p });
    }
    if (mouths.length < 2) continue;
    const bearing = (m: Mouth): number => (Math.atan2(m.c[0] - j.x, -(m.c[1] - j.z)) * 180) / Math.PI;
    // A junction that is a single point has every mouth at about the same distance: order by the way each points.
    const spread = Math.max(...mouths.map((m) => Math.hypot(m.c[0] - j.x, m.c[1] - j.z)));
    const key = new Map(mouths.map((m) => [m, ((j.radius > 4 && spread > 12 ? bearing(m) : heading(m.d)) + 360) % 360]));
    // Carriageways of one road point the same way: within such a pair the one further left (looking out) comes first.
    mouths.sort((p, q) => {
      if (Math.abs(turnAngle(heading(p.d), heading(q.d))) < 25 && len(sub(p.c, q.c)) < 40) return dot(sub(p.c, q.c), right(p.d));
      return key.get(p)! - key.get(q)!;
    });
    const outline: P2[] = [];
    const corners: P2[][] = [];
    const patches: P2[][] = [];
    // A narrow street that joins inside the width of a wider one pointing the same way (a one-lane piece at a fork):
    // its mouth is not part of the outline. A patch covers the ground between the two mouths.
    for (let i = mouths.length - 1; i >= 0 && mouths.length > 2; i--) {
      const m = mouths[i]!;
      const host = mouths.find((q) => q !== m && Math.abs(turnAngle(heading(m.d), heading(q.d))) < 40 && Math.abs(dot(sub(m.c, q.c), q.d)) < 15
        && [m.l, m.r].every((p) => { const x = dot(sub(p, q.l), right(q.d)); return x > -0.3 && x < len(sub(q.r, q.l)) + 0.3; }));
      if (!host) continue;
      patches.push(hull([m.l, m.r, host.l, host.r]));
      mouths.splice(i, 1);
    }
    // Two carriageways of one road that have run together (the map draws a divided road tapering to a point): their
    // mouths overlap, and the outline passes straight from the left edge of one to the right edge of the other.
    const sameRoad = (m: Mouth, next: Mouth): boolean => m !== next && Math.abs(turnAngle(heading(m.d), heading(next.d))) < 40 && len(sub(m.r, next.l)) < 30;
    const overlaps = (m: Mouth, next: Mouth): boolean => sameRoad(m, next) && dot(sub(next.l, m.r), right(m.d)) < 0.2;
    mouths.forEach((m, i) => {
      const next = mouths[(i + 1) % mouths.length]!, prev = mouths[(i + mouths.length - 1) % mouths.length]!;
      if (!overlaps(prev, m)) outline.push(m.l);
      if (overlaps(m, next)) { patches.push(hull([m.l, m.r, next.l, next.r])); return; }
      outline.push(m.r);
      // Between two mouths that point the same way is a median end: a straight edge, never a nose curving into the junction.
      const pts = sameRoad(m, next) || Math.abs(turnAngle(heading(m.d), heading(next.d))) < 40 || len(sub(m.r, next.l)) < 0.3 ? [m.r, next.l] : join(m.r, mul(m.d, -1), next.l, next.d);
      outline.push(...pts.slice(1, -1));
      if (m === next) return;
      // Where two edges leave one point of the outline close together (a needle of ground between two streets,
      // or between a street and the straight side of a median), or at a square corner: blunt it (see NOSE).
      const ea = edgeOut(m, 'r'), eb = edgeOut(next, 'l');
      if (len(sub(m.r, next.l)) > 0.3) {
        let curb = pts;
        const la = blunt(m.r, curb, null, ea.pts, ea.key, patches);
        if (la > 0) curb = cutLine(curb, la, 0);
        const back = [...curb].reverse();
        const lb = blunt(next.l, back, null, eb.pts, eb.key, patches);
        if (lb > 0) curb = cutLine(curb, 0, lb);
        corners.push(curb);
      } else blunt(m.r, ea.pts, ea.key, eb.pts, eb.key, patches);
    });
    let shape = outline;
    if (selfIntersects(outline)) {
      // Mouths that overlap (two junctions nearly touching): fall back to the outline round all of them.
      shape = hull(mouths.flatMap((m) => [m.l, m.r]));
      problems.push(`${j.id}: its outline crossed itself; drawn as the simple shape round its ${mouths.length} mouths, with no rounded corners`);
      // With the simple shape the corners are its sides that are not mouths.
      for (let i = 0; i < shape.length; i++) {
        const a = shape[i]!, b = shape[(i + 1) % shape.length]!;
        if (mouths.some((m) => (m.l === a && m.r === b) || (m.r === a && m.l === b))) continue;
        // Whichever way round the simple shape runs, the road must be on the curb's left.
        const outside = add(mid(a, b), mul(right(unit(sub(b, a))), 0.3));
        curbs.push(pointInPolygon(outside, shape) ? [b, a] : [a, b]);
      }
    } else {
      // Clockwise travel has the road on the right: turn each corner round so the road is on its left.
      for (const c of corners) curbs.push([...c].reverse());
    }
    junctions.push({ id: j.id, outline: shape, patches });
  }

  // --- Curbs along the streets, and across each dead end.
  for (const strip of roads) {
    const st = strip.stations, s = streets.get(strip.street)!;
    // A curb starts where a nose at its end stops (see NOSE).
    const trim = (side: 'l' | 'r'): P2[] => cutLine(st.map((x) => x[side]), trimmed.get(`${strip.street}:a:${side}`) ?? 0, trimmed.get(`${strip.street}:b:${side}`) ?? 0);
    curbs.push(trim('r'), trim('l').reverse());
    if ('end' in s.b && s.b.end === 'deadEnd') curbs.push([st[st.length - 1]!.r, st[st.length - 1]!.l]);
    if ('end' in s.a && s.a.end === 'deadEnd') curbs.push([st[0]!.l, st[0]!.r]);
  }

  // --- Finding the road and the curbs from a point.
  const CELL = 24;
  const curbGrid = new SegmentGrid<number>(CELL);
  curbs.forEach((line, i) => { for (let k = 1; k < line.length; k++) curbGrid.add(line[k - 1]!, line[k]!, i, REACH); });
  const stripGrid = new SegmentGrid<{ a: Station; b: Station; first: boolean; last: boolean }>(CELL);
  for (const strip of roads) {
    const st = strip.stations;
    for (let k = 1; k < st.length; k++) stripGrid.add(st[k - 1]!.p, st[k]!.p, { a: st[k - 1]!, b: st[k]!, first: k === 1, last: k === st.length - 1 }, 22);
  }
  const junctionGrid = new Map<string, JunctionSurface[]>();
  for (const j of junctions) {
    const xs = j.outline.map((p) => p[0]), zs = j.outline.map((p) => p[1]);
    for (let x = Math.floor((Math.min(...xs) - 2) / CELL); x <= Math.floor((Math.max(...xs) + 2) / CELL); x++) {
      for (let z = Math.floor((Math.min(...zs) - 2) / CELL); z <= Math.floor((Math.max(...zs) + 2) / CELL); z++) { const k = `${x},${z}`; const c = junctionGrid.get(k); if (c) c.push(j); else junctionGrid.set(k, [j]); }
    }
  }
  const inRoad = (p: P2, margin = 0): boolean => {
    for (const { a, b, item } of stripGrid.at(p)) {
      const along = dot(sub(p, a), sub(b, a)) / (dot(sub(b, a), sub(b, a)) || 1);
      // Beyond the street's own end the junction's outline decides.
      const segLen = len(sub(b, a));
      if ((along * segLen < -0.05 && item.first) || ((along - 1) * segLen > 0.05 && item.last)) continue;
      const t = Math.max(0, Math.min(1, along));
      if (len(sub(p, add(a, mul(sub(b, a), t)))) <= item.a.hw + (item.b.hw - item.a.hw) * t + margin) return true;
    }
    for (const j of junctionGrid.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []) {
      if (pointInPolygon(p, j.outline) || j.patches.some((q) => pointInPolygon(p, q))) return true;
      if (margin > 0) for (let i = 0; i < j.outline.length; i++) if (segDist(p, j.outline[i]!, j.outline[(i + 1) % j.outline.length]!).d <= margin) return true;
    }
    return false;
  };
  const curbDistance = (p: P2): number => {
    let best = Infinity;
    for (const { a, b } of curbGrid.at(p)) best = Math.min(best, segDist(p, a, b).d);
    return best;
  };
  const groundHeight = (p: P2): number => {
    const d = curbDistance(p);
    if (d <= plan.shoulder) return plan.curbHeight;
    if (d >= plan.shoulder + plan.shoulderSlope) return plan.groundY;
    return plan.curbHeight + ((plan.groundY - plan.curbHeight) * (d - plan.shoulder)) / plan.shoulderSlope;
  };
  const shoulderReach = (p: P2, n: P2): number => {
    const full = plan.shoulder + plan.shoulderSlope;
    for (let t = plan.curbTop + 0.4; t <= full; t += 0.4) if (inRoad(add(p, mul(n, t)), 0.3)) return Math.max(plan.curbTop, t - 0.4);
    return full;
  };

  // --- Painted lines, from the lane graph's own lanes.
  const markings: Marking[] = [];
  const midline = (a: P2[], b: P2[]): P2[] => a.map((p, i) => mid(p, b[i]!));
  const lengthOf = (pts: P2[]): number => pts.reduce((sum, p, i) => (i ? sum + len(sub(p, pts[i - 1]!)) : 0), 0);
  for (const s of world.streets) {
    const lines = info.laneLines.get(s.id);
    if (!lines) continue;
    const count = laneCounts(world, s);
    if (count.circle) continue;
    const total = lines.fwd.length + lines.back.length;
    if (lines.fwd.length && lines.back.length && (total >= plan.centreLineLanes || plan.centreLineClasses.includes(s.cls))) {
      const c = midline(lines.fwd[0]!, lines.back[0]!);
      if (total >= 4) {
        // Two solid lines side by side.
        for (const side of [-1, 1]) markings.push({ kind: 'centre', colour: 'yellow', pts: offsetLine(c, c.map(() => side * plan.lineWidth)), width: plan.lineWidth, dashed: false });
      } else markings.push({ kind: 'centre', colour: 'yellow', pts: c, width: plan.lineWidth, dashed: true });
    }
    // Between lanes going the same way: dashed, and solid on the approach to a junction, where lanes are not changed.
    for (const [set, approachEnd] of [[lines.fwd, s.b], [lines.back, s.a]] as const) {
      for (let i = 0; i + 1 < set.length; i++) {
        let line = midline(set[i]!, set[i + 1]!);
        if (set === lines.back) line = [...line].reverse();
        const L = lengthOf(line);
        const solid = 'junction' in approachEnd ? Math.min(lanePlan.noLaneChangeNearEnd, L / 2) : 0;
        if (L - solid > 1) markings.push({ kind: 'lane', colour: 'white', pts: slice(line, 0, L - solid).pts, width: plan.lineWidth, dashed: true });
        if (solid > 1) markings.push({ kind: 'lane', colour: 'white', pts: slice(line, L - solid, L).pts, width: plan.lineWidth, dashed: false });
      }
    }
  }
  // Stop lines: across the lanes that arrive at a stop sign or a signal, from the left-most lane to the curb.
  const arriving = new Map<string, LaneEdge[]>();
  for (const e of graph.edges) {
    if (e.kind !== 'lane' || e.street === undefined) continue;
    const hold = graph.nodes[e.to]!.holds.find((h) => h.kind === 'stop' || h.kind === 'signal');
    if (!hold) continue;
    const k = `${hold.intersection}|${e.street}|${e.dir}`;
    const list = arriving.get(k); if (list) list.push(e); else arriving.set(k, [e]);
  }
  for (const list of arriving.values()) {
    list.sort((a, b) => a.lane! - b.lane!);
    const first = list[0]!, last = list[list.length - 1]!;
    const strip = stripOf.get(first.street!);
    if (!strip) continue;
    const end = (e: LaneEdge): { p: P2; d: P2 } => ({ p: e.points[e.points.length - 1]!, d: unit(sub(e.points[e.points.length - 1]!, e.points[e.points.length - 2]!)) });
    const a = end(first), b = end(last), r = right(a.d);
    const centre = strip.stations.map((x) => x.p);
    const near = nearestOnLine(centre, b.p);
    const station = strip.stations.reduce((best, x) => (Math.abs(x.m - (strip.stations[0]!.m + near.m)) < Math.abs(best.m - (strip.stations[0]!.m + near.m)) ? x : best));
    // The lane's own offset from the centre line is its distance from it; the curb is the rest of the half-width away.
    const toCurb = Math.max(station.laneWidth / 2, station.hw - (strip.oneway ? dot(sub(b.p, near.q), right(pointAt(centre, near.m).d)) : near.d));
    const ahead = mul(a.d, plan.stopLineWidth / 2);
    markings.push({ kind: 'stop', colour: 'white', pts: [add(sub(a.p, mul(r, station.laneWidth / 2)), ahead), add(add(b.p, mul(r, toCurb)), ahead)], width: plan.stopLineWidth, dashed: false });
  }

  // A curb that lies on another road's asphalt is no curb: two carriageways that have run together, a slip lane
  // meeting its road. Drop those pieces (the road is on a curb's left, so just outside it is to its right).
  {
    const kept: P2[][] = [];
    for (const line of curbs) {
      let run: P2[] = [];
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1]!, b = line[k]!;
        const out = add(mid(a, b), mul(right(unit(sub(b, a))), 0.45));
        if (len(sub(b, a)) > 1e-6 && !inRoad(out)) { if (!run.length) run.push(a); run.push(b); }
        else { if (run.length > 1) kept.push(run); run = []; }
      }
      if (run.length > 1) kept.push(run);
    }
    curbs.length = 0;
    curbs.push(...kept);
    curbGrid.clear();
    curbs.forEach((line, i) => { for (let k = 1; k < line.length; k++) curbGrid.add(line[k - 1]!, line[k]!, i, REACH); });
  }

  // --- Curb cuts: where a back lane (or a driveway) meets a street the curb is left out and the surface ramps up.
  const drives: Drive[] = [
    ...world.backLanes.map((l): Drive => ({ line: l.line.map((p): P2 => [p[0], p[1]]), width: plan.backLaneWidth, kind: 'backLane' })),
    ...(world.driveways ?? []).map((d): Drive => ({ line: d.line.map((p): P2 => [p[0], p[1]]), width: d.width, kind: 'driveway' })),
  ];
  const openings: Opening[] = [];
  {
    const cuts = new Map<number, { s: number; w: number }[]>();
    for (const drive of drives) {
      for (let k = 1; k < drive.line.length; k++) {
        const c = drive.line[k - 1]!, d = drive.line[k]!;
        const seen = new Set<number>();
        const D = len(sub(d, c));
        for (let m = 0; m <= D + 12; m += 12) for (const { item } of curbGrid.at(add(c, mul(sub(d, c), Math.min(1, m / (D || 1)))))) seen.add(item);
        for (const i of seen) {
          const line = curbs[i]!;
          let s0 = 0;
          for (let n = 1; n < line.length; n++) {
            const a = line[n - 1]!, b = line[n]!, L = len(sub(b, a));
            const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
            if (Math.abs(den) > 1e-9) {
              const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
              const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
              // The drive crosses at an angle: the gap in the curb is as wide as the drive is along the curb.
              const sin = Math.abs(den) / ((L || 1) * (len(sub(d, c)) || 1));
              if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && sin > 0.3) { const list = cuts.get(i) ?? []; list.push({ s: s0 + t * L, w: Math.min(drive.width / sin, drive.width * 2) }); cuts.set(i, list); }
            }
            s0 += L;
          }
        }
      }
    }
    if (cuts.size) {
      const kept: P2[][] = [];
      curbs.forEach((line, i) => {
        const list = (cuts.get(i) ?? []).sort((p, q) => p.s - q.s);
        const L = lengthOf(line);
        let from = 0;
        for (const c of list) {
          const a = Math.max(0, c.s - c.w / 2), b = Math.min(L, c.s + c.w / 2);
          if (a < from) continue;   // two drives side by side: the first gap covers it
          if (a - from > 0.3) kept.push(slice(line, from, a).pts);
          const at = pointAt(line, c.s);
          openings.push({ a: pointAt(line, a).p, b: pointAt(line, b).p, n: right(at.d) });
          from = b;
        }
        if (L - from > 0.3) kept.push(slice(line, from, L).pts);
      });
      curbs.length = 0;
      curbs.push(...kept);
      curbGrid.clear();
      curbs.forEach((line, i) => { for (let k = 1; k < line.length; k++) curbGrid.add(line[k - 1]!, line[k]!, i, REACH); });
    }
  }
  const driveGrid = new SegmentGrid<number>(CELL);
  drives.forEach((d) => { for (let k = 1; k < d.line.length; k++) driveGrid.add(d.line[k - 1]!, d.line[k]!, d.width / 2, d.width); });
  const drivable = (p: P2): boolean => {
    if (inRoad(p)) return true;
    for (const { a, b, item } of driveGrid.at(p)) if (segDist(p, a, b).d <= item) return true;
    return false;
  };

  const surface: StreetSurface = { roads, junctions, curbs, markings, walks: [], backLanes: world.backLanes.map((l) => l.line.map((p): P2 => [p[0], p[1]])), drives, openings, problems, inRoad, drivable, curbDistance, groundHeight, shoulderReach };

  // Crosswalks: two lines, one each side of every marked crossing, on the asphalt only.
  for (const e of graph.ped.edges) {
    if (e.kind !== 'crosswalk' || !(e.marked || e.signals)) continue;
    for (const side of [-1, 1]) {
      const line = offsetLine(e.points, e.points.map(() => (side * lanePlan.crosswalkDepth) / 2));
      const L = lengthOf(line);
      let run: P2[] = [];
      for (let m = 0; m <= L + 1e-6; m += 0.5) {
        const p = pointAt(line, Math.min(L, m)).p;
        if (inRoad(p)) run.push(p);
        else { if (run.length > 2) markings.push({ kind: 'crosswalk', colour: 'white', pts: thin(run), width: 0.2, dashed: false }); run = []; }
      }
      if (run.length > 2) markings.push({ kind: 'crosswalk', colour: 'white', pts: thin(run), width: 0.2, dashed: false });
    }
  }

  // Sidewalks and paths: the people network's own lines, off the road.
  for (const e of graph.ped.edges) {
    if (e.kind === 'crosswalk' || e.kind === 'driveway') continue;
    surface.walks.push({ pts: e.points, width: e.kind === 'path' ? plan.pathWidth : plan.walkWidth, kind: e.kind === 'path' ? 'path' : 'sidewalk' });
  }
  return surface;
}

export interface Clearance { edge: number; kind: LaneEdge['kind']; intersection?: string; street?: string; turn?: string; x: number; z: number; clearance: number; offRoad: boolean }

/** Every lane and turning path whose centre comes within half a car's width of a curb, or leaves the asphalt:
    the worst point of each. Rear wheels cutting inside the front on a tight turn are not modelled. */
export function curbClearance(world: StreetWorld, graph: LaneGraph, surface: StreetSurface, step = 1): Clearance[] {
  const need = world.lanePlan.vehicleWidth / 2;
  const out: Clearance[] = [];
  for (const e of graph.edges) {
    let worst: Clearance | undefined;
    for (let m = 0; m <= e.length; m += step) {
      const p = pointAt(e.points, m).p;
      const off = !surface.inRoad(p);
      const c = off ? -surface.curbDistance(p) : surface.curbDistance(p);
      if ((off || c < need) && (!worst || c < worst.clearance)) worst = { edge: e.id, kind: e.kind, intersection: e.intersection, street: e.street, turn: e.turn, x: p[0], z: p[1], clearance: c, offRoad: off };
    }
    if (worst) out.push(worst);
  }
  return out;
}

/** The street a point is on, if any, for placing things on the real map. */
export function streetAt(world: StreetWorld, surface: StreetSurface, p: P2): Street | undefined {
  let best: Street | undefined, bd = Infinity;
  for (const strip of surface.roads) {
    const n = nearestOnLine(strip.stations.map((x) => x.p), p);
    if (n.d < bd) { bd = n.d; best = world.streets.find((s) => s.id === strip.street); }
  }
  return bd < 30 ? best : undefined;
}
