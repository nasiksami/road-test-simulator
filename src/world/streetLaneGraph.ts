import { crossings, minRadius, polylineLength, type Conflict, type Hold, type LaneChange, type LaneEdge, type LaneGraph, type LaneNode, type PedEdge, type PedEdgeKind, type PedNode, type PedConflict, type Turn } from './laneGraph';
import type { P2 } from './sight';
import type { Junction, JunctionArm, Street, StreetPiece, StreetWorld } from './streetWorld';

/* The lane graph of a street-and-junction world (R8 stage (b)).
   The same `LaneGraph` the grid town has (laneGraph.ts), built from world format v2 instead of a grid: streets that
   curve, junctions of any shape and angle, one-way streets, several lanes each way with lane changes between them,
   and only the movements the map allows. Pure: no Three.js, no DOM.

   How it is put together:
     - each street's centre line has its sharp bends rounded, then every lane is that line moved sideways;
     - at a junction each lane stops short at a setback, found from where the curbs of neighbouring roads meet, so the
       junction's own space is left clear whatever its shape;
     - a turning path joins an arriving lane to a leaving lane for every movement in `junction.moves`: left turns
       from the left-most lane into the left-most lane, right turns from the right-most into the right-most, straight
       on from every lane;
     - the end of each arriving lane carries the holds for that arm's control (stop, signal, yield, uncontrolled)
       and the crosswalk beyond it;
     - conflicts are found by crossing the turning paths of one junction, as in the grid town.
   People: the map's own sidewalk, crossing and path lines, split where they meet; a sidewalk is generated where the
   street has one but the map drew no line; an unmarked crossing is generated across every leg the map gave none.

   Not here yet: back lanes, driveways and parking spaces (they come with the lots, in a later stage). */

// --- Geometry --------------------------------------------------------------------------------------------------------

const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k];
const len = (a: P2): number => Math.hypot(a[0], a[1]);
const unit = (a: P2): P2 => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
/** Right of travel direction d (x east, z south). */
const right = (d: P2): P2 => [-d[1], d[0]];
const cross = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0];
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
/** Heading of a direction in degrees, 0 = north, clockwise. */
export const heading = (d: P2): number => (Math.atan2(d[0], -d[1]) * 180) / Math.PI;
/** Signed turn from heading a to heading b in degrees: positive is to the right. */
export const turnAngle = (a: number, b: number): number => ((b - a + 540) % 360) - 180;

/** Round each sharp bend of a line to radius R (less where the neighbouring stretches are short). */
export function roundBends(line: P2[], R: number): P2[] {
  if (line.length < 3) return line.map((p): P2 => [p[0], p[1]]);
  const out: P2[] = [line[0]!];
  for (let i = 1; i < line.length - 1; i++) {
    const a = line[i - 1]!, v = line[i]!, b = line[i + 1]!;
    const u0 = unit(sub(v, a)), u1 = unit(sub(b, v));
    const theta = Math.acos(Math.max(-1, Math.min(1, dot(u0, u1))));
    if (theta < (6 * Math.PI) / 180) { out.push(v); continue; }
    const t = Math.min(R * Math.tan(theta / 2), 0.45 * len(sub(v, a)), 0.45 * len(sub(b, v)));
    const p0 = sub(v, mul(u0, t)), p1 = add(v, mul(u1, t));
    const n = Math.max(2, Math.ceil(theta / ((5 * Math.PI) / 180)));
    for (let k = 0; k <= n; k++) {
      const s = k / n, w = 1 - s;
      out.push([w * w * p0[0] + 2 * w * s * v[0] + s * s * p1[0], w * w * p0[1] + 2 * w * s * v[1] + s * s * p1[1]]);
    }
  }
  out.push(line[line.length - 1]!);
  return out;
}

/** The point `m` metres along a line and the direction there. */
export function pointAt(line: P2[], m: number): { p: P2; d: P2 } {
  let left = Math.max(0, m);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, L = len(sub(b, a));
    if (left <= L || i === line.length - 1) {
      const f = L > 0 ? Math.min(1, left / L) : 0;
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], d: L > 0 ? unit(sub(b, a)) : [0, -1] };
    }
    left -= L;
  }
  return { p: line[0]!, d: [0, -1] };
}

/** The part of a line from `from` to `to` metres, with every vertex between. */
export function slice(line: P2[], from: number, to: number): { pts: P2[]; ms: number[] } {
  const pts: P2[] = [pointAt(line, from).p], ms: number[] = [from];
  let m = 0;
  for (let i = 1; i < line.length - 1; i++) {
    m += len(sub(line[i]!, line[i - 1]!));
    if (m > from + 0.05 && m < to - 0.05) { pts.push(line[i]!); ms.push(m); }
  }
  pts.push(pointAt(line, to).p); ms.push(to);
  return { pts, ms };
}

/** A line moved sideways by `off[i]` metres to the right at each vertex (negative: to the left). */
export function offsetLine(pts: P2[], off: number[]): P2[] {
  return pts.map((p, i) => {
    const d0 = i > 0 ? unit(sub(p, pts[i - 1]!)) : unit(sub(pts[1]!, p));
    const d1 = i < pts.length - 1 ? unit(sub(pts[i + 1]!, p)) : d0;
    const n = unit(add(right(d0), right(d1)));
    // Keep the lane's distance from the centre line on a bend (a mitre), within reason.
    const k = Math.min(1.5, 1 / Math.max(0.5, dot(n, right(d0))));
    return add(p, mul(n, off[i]! * k));
  });
}

export function nearestOnLine(line: P2[], p: P2): { d: number; m: number; q: P2 } {
  let best = Infinity, bm = 0, bq: P2 = line[0]!, run = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, L = len(sub(b, a));
    const t = L > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), sub(b, a)) / (L * L))) : 0;
    const q: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const d = len(sub(p, q));
    if (d < best) { best = d; bm = run + L * t; bq = q; }
    run += L;
  }
  return { d: best, m: bm, q: bq };
}

type Box = [number, number, number, number];
const boxOf = (pts: P2[], pad = 0): Box => {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return [x0 - pad, z0 - pad, x1 + pad, z1 + pad];
};
const boxesMeet = (a: Box, b: Box): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

// --- Lanes of one street -----------------------------------------------------------------------------------------------

/** How a street's lanes sit across it at one piece: offsets to the right of the a-to-b centre line, left-most lane
    of each direction first (the lane nearest the centre line on a two-way street). */
export function laneOffsets(world: StreetWorld, street: Street, piece: StreetPiece, lanesFwd: number, lanesBack: number): { fwd: number[]; back: number[]; laneWidth: number } {
  const plan = world.lanePlan;
  const pl = piece.parkingLeft === 'parallel' ? plan.parkingWidth : 0, pr = piece.parkingRight === 'parallel' ? plan.parkingWidth : 0;
  const n = lanesFwd + lanesBack;
  const lw = Math.max(plan.laneWidthMin, Math.min(plan.laneWidthMax, (piece.width - pl - pr) / n));
  // Parking on one side only pushes the travelled way toward the other.
  const shift = (pl - pr) / 2;
  if (n === 0) return { fwd: [], back: [], laneWidth: plan.laneWidthMax };
  if (street.oneway) return { fwd: Array.from({ length: lanesFwd }, (_, i) => shift + (i - (lanesFwd - 1) / 2) * lw), back: [], laneWidth: lw };
  return {
    fwd: Array.from({ length: lanesFwd }, (_, i) => shift + (i + 0.5) * lw),
    back: Array.from({ length: lanesBack }, (_, i) => shift - (i + 0.5) * lw),
    laneWidth: lw,
  };
}

/** How many lanes a street has each way in the graph. The count at each approach is used along the whole street
    (the last piece for a-to-b traffic, the first for b-to-a). A short two-way street that loops back to the junction
    it left is a turning circle: one lane, driven anticlockwise. */
export function laneCounts(world: StreetWorld, s: Street): { fwd: number; back: number; circle: boolean } {
  if (!s.oneway && 'junction' in s.a && 'junction' in s.b && s.a.junction === s.b.junction && s.length < world.lanePlan.turningCircleMax) {
    let area = 0;
    for (let i = 0; i < s.line.length; i++) { const p = s.line[i]!, q = s.line[(i + 1) % s.line.length]!; area += p[0] * q[1] - q[0] * p[1]; }
    // With z pointing south a positive area is clockwise on the map.
    return area > 0 ? { fwd: 0, back: 1, circle: true } : { fwd: 1, back: 0, circle: true };
  }
  return { fwd: s.pieces[s.pieces.length - 1]!.lanesFwd, back: s.oneway ? 0 : s.pieces[0]!.lanesBack, circle: false };
}

interface StreetLanes {
  street: Street;
  /** The rounded centre line and its length. */
  line: P2[];
  length: number;
  /** Scale from the world file's metres along the street to metres along the rounded line. */
  scale: number;
  lanesFwd: number;
  lanesBack: number;
  /** Distance from each end at which the lanes stop (0 at the edge of the area). */
  setA: number;
  setB: number;
  box?: Box;
  /** Lane edges by direction and lane, first to last along the direction of travel. */
  fwd: LaneEdge[][];
  back: LaneEdge[][];
}

class Builder {
  readonly nodes: LaneNode[] = [];
  readonly edges: LaneEdge[] = [];
  private readonly byKey = new Map<string, number>();
  node(p: P2): LaneNode {
    const key = `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
    let id = this.byKey.get(key);
    if (id === undefined) { id = this.nodes.length; this.byKey.set(key, id); this.nodes.push({ id, x: p[0], z: p[1], holds: [] }); }
    return this.nodes[id]!;
  }
  edge(kind: LaneEdge['kind'], points: P2[], speed: number, extra: Partial<LaneEdge> = {}): LaneEdge {
    const from = this.node(points[0]!).id, to = this.node(points[points.length - 1]!).id;
    const e: LaneEdge = { id: this.edges.length, kind, from, to, points, length: polylineLength(points), speed, schoolZone: false, ...extra };
    this.edges.push(e);
    return e;
  }
}

/** Move the two sides of a divided road apart near the junction where the map runs them into one point: `sa` arrives
    there (at its `endA`), `sc` leaves (from its `endC`). Each is moved to the right of its own traffic by half of
    what the gap between their centre lines lacks. Returns false if they never come too close, or lie the other way
    round. */
function partSides(sa: StreetLanes, endA: 'a' | 'b', sc: StreetLanes, endC: 'a' | 'b'): boolean {
  const REACH = 160, STEP = 3;
  const need = (sa.street.pieces[endA === 'a' ? 0 : sa.street.pieces.length - 1]!.width + sc.street.pieces[endC === 'a' ? 0 : sc.street.pieces.length - 1]!.width) / 2;
  /** A street's line seen from the junction outward, with a point every STEP metres over the first REACH. */
  const outward = (sl: StreetLanes, end: 'a' | 'b'): P2[] => {
    const line = end === 'a' ? sl.line : [...sl.line].reverse(), L = polylineLength(line);
    const ms = new Set<number>();
    for (let m = 0; m < Math.min(L, REACH); m += STEP) ms.add(m);
    let run = 0;
    for (let i = 1; i < line.length; i++) { run += len(sub(line[i]!, line[i - 1]!)); if (run < L - 0.05) ms.add(run); }
    return [...[...ms].sort((x, y) => x - y).filter((m, i, l) => i === 0 || m - l[i - 1]! > 0.5).map((m) => pointAt(line, m).p), line[line.length - 1]!];
  };
  const A = outward(sa, endA), C = outward(sc, endC);
  /** `travel`: 1 if traffic runs outward along the line (it leaves), -1 if inward (it arrives). */
  const moved = (own: P2[], other: P2[], travel: 1 | -1): P2[] | null => {
    let any = false, wrongSide = 0, run = 0;
    const out = own.map((p, i): P2 => {
      if (i > 0) run += len(sub(p, own[i - 1]!));
      if (run > REACH) return p;
      const d = unit(sub(own[Math.min(i + 1, own.length - 1)]!, own[Math.max(i - 1, 0)]!));
      const r = mul(right(d), travel);
      const near = nearestOnLine(other, p);
      if (near.d >= need) return p;
      // The other side must be on the left of this side's traffic, or the map has them the other way round.
      if (near.d > 1 && dot(sub(near.q, p), r) > 0) wrongSide++;
      any = true;
      return add(p, mul(r, (need - near.d) / 2));
    });
    return any && wrongSide === 0 ? out : null;
  };
  const newA = moved(A, C, -1), newC = moved(C, A, 1);
  if (!newA || !newC) return false;
  sa.line = endA === 'a' ? newA : newA.reverse();
  sc.line = endC === 'a' ? newC : newC.reverse();
  return true;
}

/** One road at a junction: its arms (both sides of a divided road together), looking outward. */
interface Leg { arms: JunctionArm[]; d: P2; leftEdge: { p: P2; d: P2 }; rightEdge: { p: P2; d: P2 }; setback: number }

export interface StreetGraphInfo {
  /** Setback of each street end from its junction, by `street id:end`. */
  setbacks: Map<string, number>;
  /** Where each street end's own surface stops and the junction's begins (m from the end), by `street id:end`. */
  cuts: Map<string, number>;
  /** Each street's centre line with its bends rounded, as the lanes follow it; `scale` turns the world file's
      metres along the street into metres along this line. */
  lines: Map<string, { line: P2[]; length: number; scale: number }>;
  /** Every lane of every street as one line from end to end, in a-to-b order whichever way it is driven: the lane
      edges are these, cut up. Lines of one street have the same number of points. */
  laneLines: Map<string, { fwd: P2[][]; back: P2[][] }>;
  /** Turning paths by junction. */
  turns: Map<string, LaneEdge[]>;
  /** Streets whose lanes had to be squeezed because the junctions at their ends nearly meet. */
  squeezed: string[];
  /** Pairs of one-way streets (the two sides of a divided road) moved apart where the map ran them into one point. */
  parted: string[];
  /** Streets whose lanes stop early at a junction, where they would otherwise run into the lanes of the road
      they merge with (`street id:end`). */
  heldBack: string[];
}

export function buildStreetLaneGraph(world: StreetWorld): LaneGraph & { info: StreetGraphInfo } {
  const plan = world.lanePlan;
  const b = new Builder();
  const zoneOn = new Set(world.zones.filter((z) => z.enabled).map((z) => z.id));
  const enabledZone = world.zones.find((z) => z.enabled) ?? world.zones[0];

  // --- Each street: rounded centre line, lane counts.
  const lanes = new Map<string, StreetLanes>();
  for (const s of world.streets) {
    const line = roundBends(s.line, plan.bendRadius);
    const length = polylineLength(line);
    const { fwd: lanesFwd, back: lanesBack } = laneCounts(world, s);
    lanes.set(s.id, { street: s, line, length, scale: s.length > 0 ? length / s.length : 1, lanesFwd, lanesBack, setA: 0, setB: 0, fwd: [], back: [] });
  }
  // --- Where the median of a divided road ends, the map runs its two sides into one point, so for the last stretch
  // their lanes would lie on top of each other, head-on. Part them: each side is moved to its own right until the
  // two lie side by side.
  const parted: string[] = [];
  for (const j of world.junctions) {
    for (const a of j.arms) {
      for (const c of j.arms) {
        if (a === c || a.name !== c.name || !(a.in && !a.out) || !(c.out && !c.in)) continue;
        const sa = lanes.get(a.street)!, sc = lanes.get(c.street)!;
        if (!sa.street.oneway || !sc.street.oneway || Math.abs(turnAngle(a.bearing, c.bearing)) > 25) continue;
        if (partSides(sa, a.end, sc, c.end)) parted.push(`${a.street} / ${c.street}`);
      }
    }
  }
  for (const sl of lanes.values()) { sl.length = polylineLength(sl.line); sl.scale = sl.street.length > 0 ? sl.length / sl.street.length : 1; }
  const pieceAt = (sl: StreetLanes, m: number): StreetPiece => { const mm = m / sl.scale; return sl.street.pieces.find((p) => mm <= p.to + 1e-6) ?? sl.street.pieces[sl.street.pieces.length - 1]!; };
  /** An arm's end point, its outward direction and its width there. */
  const armGeom = (a: JunctionArm): { p: P2; d: P2; w: number; sl: StreetLanes } => {
    const sl = lanes.get(a.street)!;
    const at = a.end === 'a' ? 0 : sl.length, ahead = a.end === 'a' ? Math.min(12, sl.length) : Math.max(0, sl.length - 12);
    const p = pointAt(sl.line, at).p, q = pointAt(sl.line, ahead).p;
    return { p, d: unit(sub(q, p)), w: pieceAt(sl, at).width, sl };
  };

  // --- Setbacks: where the lanes of each arm stop, from where the curbs of neighbouring roads meet.
  const info: StreetGraphInfo = { setbacks: new Map(), cuts: new Map(), lines: new Map(), laneLines: new Map(), turns: new Map(), squeezed: [], parted, heldBack: [] };
  for (const sl of lanes.values()) info.lines.set(sl.street.id, { line: sl.line, length: sl.length, scale: sl.scale });
  const cutA = new Map<string, number>(), cutB = new Map<string, number>();
  const legsOf = new Map<string, Leg[]>();
  for (const j of world.junctions) {
    const legs: Leg[] = [];
    for (const a of j.arms) {
      const g = armGeom(a);
      const leg = legs.find((l) => l.arms[0]!.name === a.name && Math.abs(turnAngle(heading(l.d), heading(g.d))) < 25);
      if (leg) leg.arms.push(a); else legs.push({ arms: [a], d: g.d, leftEdge: { p: g.p, d: g.d }, rightEdge: { p: g.p, d: g.d }, setback: 0 });
    }
    for (const leg of legs) {
      // The leg's outer curbs: the left-most arm's left edge and the right-most arm's right edge.
      const gs = leg.arms.map(armGeom), r = right(leg.d);
      const lat = (g: (typeof gs)[number]): number => dot(sub(g.p, gs[0]!.p), r);
      const leftMost = gs.reduce((p, q) => (lat(q) - q.w / 2 < lat(p) - p.w / 2 ? q : p)), rightMost = gs.reduce((p, q) => (lat(q) + q.w / 2 > lat(p) + p.w / 2 ? q : p));
      leg.leftEdge = { p: sub(leftMost.p, mul(right(leftMost.d), leftMost.w / 2)), d: leftMost.d };
      leg.rightEdge = { p: add(rightMost.p, mul(right(rightMost.d), rightMost.w / 2)), d: rightMost.d };
    }
    legs.sort((p, q) => ((heading(p.d) + 360) % 360) - ((heading(q.d) + 360) % 360));
    const radiusOf = (l: (typeof legs)[number]): number => Math.max(...l.arms.map((a) => plan.cornerRadius?.[a.cls] ?? plan.cornerMargin));
    const cornerOf = new Map<(typeof legs)[number], number>();
    // Neighbouring legs, clockwise: this one's right curb meets the next one's left curb at the corner between them.
    for (let i = 0; i < legs.length && legs.length > 1; i++) {
      const p = legs[i]!, q = legs[(i + 1) % legs.length]!;
      if (p === q) continue;
      const den = cross(p.rightEdge.d, q.leftEdge.d);
      if (Math.abs(den) < 0.26) continue;   // nearly parallel (under 15 degrees apart): no corner
      const delta = sub(q.leftEdge.p, p.rightEdge.p);
      let t = cross(delta, q.leftEdge.d) / den, u = cross(delta, p.rightEdge.d) / den;
      // Two roads that part at a shallow angle (a ramp leaving, a fork) meet at a point far up both: that is a gore,
      // not a corner, and must not push the lanes back.
      if (Math.abs(den) < 0.64) { t = Math.min(t, plan.goreSetback); u = Math.min(u, plan.goreSetback); }
      p.setback = Math.max(p.setback, t);
      q.setback = Math.max(q.setback, u);
      // The corner between them is as generous as the larger of the two streets calls for.
      const rad = Math.max(radiusOf(p), radiusOf(q));
      cornerOf.set(p, Math.max(cornerOf.get(p) ?? 0, rad));
      cornerOf.set(q, Math.max(cornerOf.get(q) ?? 0, rad));
    }
    const real = j.control !== 'none';
    for (const leg of legs) {
      const stops = leg.arms.some((a) => a.control === 'stop' || a.control === 'signal');
      // Where a road only changes (a join with no cross street) the lanes may shift sideways: leave room to ease over.
      const corner = cornerOf.get(leg) ?? plan.cornerMargin;
      const margin = real ? corner + plan.crosswalkDepth + (stops ? plan.stopLineGap : 0) : plan.joinSetback;
      // The surface is cut one corner radius back from where the curbs meet; the crosswalk and stop line follow.
      const cut = Math.min(plan.maxSetback, Math.max(0, leg.setback) + (real ? corner : plan.joinSetback));
      leg.setback = Math.min(plan.maxSetback, Math.max(0, leg.setback) + margin);
      for (const a of leg.arms) {
        const sl = lanes.get(a.street)!;
        if (a.end === 'a') { sl.setA = leg.setback; cutA.set(a.street, Math.min(cut, leg.setback)); } else { sl.setB = leg.setback; cutB.set(a.street, Math.min(cut, leg.setback)); }
      }
    }
    legsOf.set(j.id, legs);
    // Two roads arriving side by side at a shallow angle (a ramp or a one-lane piece joining): the lesser one's lanes
    // stop where they are still clear of the other road, so the merge itself happens inside the junction, under
    // its right of way, and nobody waits at a line that lies in someone else's lane.
    for (const a of j.arms) {
      for (const c of j.arms) {
        if (a === c || !a.in || !c.in || a.street === c.street || Math.abs(turnAngle(a.bearing, c.bearing)) > 40) continue;
        const rank = (x: JunctionArm): number => (x.control === 'free' ? 0 : 1);
        const sa = lanes.get(a.street)!, sc = lanes.get(c.street)!;
        const wa = pieceAt(sa, a.end === 'a' ? 0 : sa.length).width, wc = pieceAt(sc, c.end === 'a' ? 0 : sc.length).width;
        // a is the lesser: it gives way, or (both alike) it is the narrower.
        if (rank(a) < rank(c) || (rank(a) === rank(c) && (wa > wc || (wa === wc && a.street > c.street)))) continue;
        const clear = (wa + wc) / 2 + 0.3;
        const own = a.end === 'a' ? sa.setA : sa.setB, other = a.end === 'a' ? sa.setB : sa.setA;
        const most = Math.min(plan.maxSetback + 25, sa.length - other - 12);
        let m = own;
        while (m < most && nearestOnLine(sc.line, pointAt(sa.line, a.end === 'a' ? m : sa.length - m).p).d < clear) m += 2;
        if (m <= own) continue;
        if (a.end === 'a') sa.setA = m; else sa.setB = m;
        info.heldBack.push(`${a.street}:${a.end}`);
      }
    }
  }
  // At a dead end the lanes stop short, leaving room to turn round on the asphalt.
  for (const sl of lanes.values()) {
    if (sl.lanesFwd === 0 || sl.lanesBack === 0) continue;
    if ('end' in sl.street.a && sl.street.a.end === 'deadEnd') sl.setA = Math.min(plan.deadEndSetback, sl.length / 3);
    if ('end' in sl.street.b && sl.street.b.end === 'deadEnd') sl.setB = Math.min(plan.deadEndSetback, sl.length / 3);
  }
  // A short street between two junctions: share what there is, leaving a little lane.
  for (const sl of lanes.values()) {
    const room = sl.length - 2;
    if (sl.setA + sl.setB > room) {
      const k = Math.max(0, room) / (sl.setA + sl.setB);
      sl.setA *= k; sl.setB *= k;
      cutA.set(sl.street.id, (cutA.get(sl.street.id) ?? 0) * k); cutB.set(sl.street.id, (cutB.get(sl.street.id) ?? 0) * k);
      info.squeezed.push(sl.street.id);
    }
    info.cuts.set(`${sl.street.id}:a`, cutA.get(sl.street.id) ?? 0);
    info.cuts.set(`${sl.street.id}:b`, cutB.get(sl.street.id) ?? 0);
    info.setbacks.set(`${sl.street.id}:a`, sl.setA);
    info.setbacks.set(`${sl.street.id}:b`, sl.setB);
  }

  // --- Lane edges: each lane of each street, cut where the limit or the zone changes.
  const laneChanges: LaneChange[] = [];
  for (const sl of lanes.values()) {
    const s = sl.street;
    const from = sl.setA, to = sl.length - sl.setB;
    // Runs of pieces with the same limit and zone.
    const cuts: number[] = [from];
    for (let i = 1; i < s.pieces.length; i++) {
      const p = s.pieces[i - 1]!, q = s.pieces[i]!, m = q.from * sl.scale;
      if ((p.speedKmh !== q.speedKmh || p.zone !== q.zone) && m > from + 3 && m < to - 3) cuts.push(m);
    }
    cuts.push(to);
    // Centre line vertices, with extra ones each side of a piece boundary so a change of width is eased in.
    const extra: number[] = [];
    for (let i = 1; i < s.pieces.length; i++) { const m = s.pieces[i]!.from * sl.scale; extra.push(m - 4, m + 4); }
    // The whole lane is moved sideways in one piece and then cut, so the pieces meet exactly.
    const base = slice(sl.line, from, to);
    const ms = [...base.ms, ...cuts, ...extra.filter((m) => m > from + 0.5 && m < to - 0.5)].sort((x, y) => x - y).filter((m, i, l) => i === 0 || m - l[i - 1]! > 0.05);
    const centre = ms.map((m) => pointAt(sl.line, m).p);
    const offs = ms.map((m) => laneOffsets(world, s, pieceAt(sl, m), sl.lanesFwd, sl.lanesBack));
    const whole = (dir: 1 | -1, lane: number): P2[] => offsetLine(centre, offs.map((o) => (dir === 1 ? o.fwd[lane]! : o.back[lane]!)));
    const fwdLines = Array.from({ length: sl.lanesFwd }, (_, i) => whole(1, i)), backLines = Array.from({ length: sl.lanesBack }, (_, i) => whole(-1, i));
    info.laneLines.set(s.id, { fwd: fwdLines, back: backLines });
    const indexOf = (m: number): number => ms.reduce((best, x, i) => (Math.abs(x - m) < Math.abs(ms[best]! - m) ? i : best), 0);
    for (let r = 1; r < cuts.length; r++) {
      const m0 = cuts[r - 1]!, m1 = cuts[r]!, i0 = indexOf(m0), i1 = indexOf(m1);
      const piece = pieceAt(sl, (m0 + m1) / 2);
      const zone = piece.zone !== undefined && zoneOn.has(piece.zone);
      const mk = (dir: 1 | -1, lane: number): LaneEdge => {
        let pts = (dir === 1 ? fwdLines : backLines)[lane]!.slice(i0, i1 + 1);
        if (dir === -1) pts = pts.reverse();
        const e = b.edge('lane', pts, piece.speedKmh / 3.6, { street: s.id, dir, lane });
        e.schoolZone = zone;
        return e;
      };
      for (let i = 0; i < sl.lanesFwd; i++) (sl.fwd[i] ??= []).push(mk(1, i));
      for (let i = 0; i < sl.lanesBack; i++) (sl.back[i] ??= []).unshift(mk(-1, i));
    }
    // Lane changes between neighbouring lanes going the same way, but not near the end of an approach.
    for (const set of [sl.fwd, sl.back]) {
      for (let i = 0; i + 1 < set.length; i++) {
        for (let r = 0; r < set[i]!.length; r++) {
          const left = set[i]![r]!, rightLane = set[i + 1]![r]!;
          const last = r === set[i]!.length - 1;
          const s1 = Math.min(left.length, rightLane.length) - (last ? plan.noLaneChangeNearEnd : 0);
          if (s1 <= 8) continue;
          laneChanges.push({ from: left.id, to: rightLane.id, s0: 4, s1 }, { from: rightLane.id, to: left.id, s0: 4, s1 });
        }
      }
    }
  }

  // --- Where streets stop without a junction: the edge of the area, or a dead end.
  for (const sl of lanes.values()) {
    const s = sl.street;
    for (const end of ['a', 'b'] as const) {
      const e = s[end];
      if ('junction' in e) continue;
      // Lanes arriving at this end, and lanes leaving from it.
      const arriving = end === 'b' ? sl.fwd : sl.back, leaving = end === 'b' ? sl.back : sl.fwd;
      const ins = arriving.map((l) => l[l.length - 1]!), outs = leaving.map((l) => l[0]!);
      if (e.end === 'edge' || !ins.length || !outs.length) {
        for (const l of ins) b.nodes[l.to]!.end = 'sink';
        for (const l of outs) b.nodes[l.from]!.end = 'source';
        continue;
      }
      // A dead end on a two-way street: turn round. A placeholder loop until the road mesh gives the end a shape.
      for (const l of ins) {
        b.nodes[l.to]!.end = 'deadEnd';
        const o = outs[0]!;
        const t0 = unit(sub(l.points[l.points.length - 1]!, l.points[l.points.length - 2]!)), t3 = unit(sub(o.points[1]!, o.points[0]!));
        const p0 = l.points[l.points.length - 1]!, p3 = o.points[0]!;
        // A cubic's loop reaches three quarters of its handle length ahead: keep half a car and a little more short of the end.
        const room = (end === 'b' ? sl.setB : sl.setA) - plan.vehicleWidth / 2 - 0.5;
        const bulge = Math.max(1, Math.min(Math.max(4, len(sub(p3, p0))), room / 0.75));
        const pts = bezier(p0, add(p0, mul(t0, bulge)), sub(p3, mul(t3, bulge)), p3, 12);
        b.edge('turn', pts, Math.sqrt(plan.curveLateralAccel * Math.max(1.5, minRadius(pts))), { intersection: `end:${s.id}`, turn: 'left', street: s.id });
      }
    }
  }

  // --- Turning paths, holds and conflicts at each junction.
  const conflicts: Conflict[] = [];
  const junctionLegs = (j: Junction): number => j.legs;
  for (const j of world.junctions) {
    const turns: LaneEdge[] = [];
    /** Leaving lanes that some path reaches, and what could reach the others. */
    const fed = new Set<number>();
    const feeders: { to: LaneEdge[]; from: LaneEdge[]; kind: Turn; add: (li: number, lj: number) => void }[] = [];
    /** Lane edges of an arm that arrive at the junction (their last piece) or leave it (their first). */
    const arriving = (a: JunctionArm): LaneEdge[] => { const sl = lanes.get(a.street)!; return (a.end === 'b' ? sl.fwd : sl.back).map((l) => l[l.length - 1]!); };
    const leaving = (a: JunctionArm): LaneEdge[] => { const sl = lanes.get(a.street)!; return (a.end === 'a' ? sl.fwd : sl.back).map((l) => l[0]!); };
    /** From an arm's lane ends to where the junction's own surface begins: the stop line gap and the crosswalk. */
    const lead = (a: JunctionArm): number => Math.max(0, (info.setbacks.get(`${a.street}:${a.end}`) ?? 0) - (info.cuts.get(`${a.street}:${a.end}`) ?? 0));
    const endDir = (e: LaneEdge): P2 => unit(sub(e.points[e.points.length - 1]!, e.points[e.points.length - 2]!));
    const startDir = (e: LaneEdge): P2 => unit(sub(e.points[1]!, e.points[0]!));

    for (const arm of j.arms) {
      if (!arm.in) continue;
      const ins = arriving(arm);
      if (!ins.length) continue;
      // Holds at the end of every arriving lane.
      const marked = j.control === 'signal' || world.crossings.some((c) => c.junction === j.id && c.street === arm.street && c.kind !== 'unmarked');
      for (const l of ins) {
        const node = b.nodes[l.to]!;
        if (node.holds.length) continue;
        const holds: Hold[] = [];
        if (arm.control === 'signal') holds.push({ kind: 'signal', intersection: j.id, ...(plan.signalStandIn ? { standIn: plan.signalStandIn } : {}) });
        else if (arm.control === 'stop' || arm.control === 'yield' || arm.control === 'uncontrolled') holds.push({ kind: arm.control, intersection: j.id });
        if (j.control !== 'none' && junctionLegs(j) >= 3) holds.push({ kind: 'crosswalk', intersection: j.id, marked });
        node.holds = holds;
      }
      // This arm's movements, classed by how far they turn.
      const h0 = heading(endDir(ins[0]!));
      // (A street that loops back to the same junction has an arm at each end: never leave by the arm you came in.)
      const moves = j.moves.filter((m) => m.from === arm.street && !(m.to === m.from && laneCounts(world, lanes.get(m.from)!.street).circle)).flatMap((m) => j.arms.filter((o) => o.street === m.to && o.out && o !== arm)).map((out) => {
        const outs = leaving(out);
        if (!outs.length) return null;
        return { out, outs, angle: turnAngle(h0, heading(startDir(outs[0]!))) };
      }).filter((m): m is NonNullable<typeof m> => m !== null);
      if (!moves.length) continue;
      // Straight on is the movement that turns least, if it turns little; the rest are left or right of it.
      const straightest = moves.reduce((p, q) => (Math.abs(q.angle) < Math.abs(p.angle) ? q : p));
      const kindOf = (m: (typeof moves)[number]): Turn => (m === straightest && Math.abs(m.angle) < 45 ? 'straight' : Math.abs(m.angle) < 20 || (Math.abs(m.angle) < 45 && Math.abs(turnAngle(straightest.angle, m.angle)) < 45 && Math.abs(straightest.angle) < 45) ? 'straight' : m.angle > 0 ? 'right' : 'left');
      const used = new Set<number>();
      const connect = (li: number, m: (typeof moves)[number], kind: Turn, into?: number): void => {
        const from = ins[li]!;
        // Straight on keeps its lane; a left turn ends in the left-most lane, a right turn in the right-most.
        const lj = into ?? (kind === 'straight' ? Math.min(li, m.outs.length - 1) : kind === 'left' ? 0 : m.outs.length - 1);
        const to = m.outs[lj]!;
        const p0 = from.points[from.points.length - 1]!, p3 = to.points[0]!;
        // A turning car first crosses the stop line and the crosswalk, then turns, and is straight again before the
        // crosswalk on the way out: that keeps it off the corner. Straight-on paths ease over along their whole length.
        const t0 = endDir(from), t3 = startDir(to);
        const leadIn = kind === 'straight' ? 0 : lead(arm), leadOut = kind === 'straight' ? 0 : lead(m.out);
        const q0 = add(p0, mul(t0, leadIn)), q3 = sub(p3, mul(t3, leadOut));
        const usable = dot(sub(q3, q0), t0) > 0.5 || dot(sub(q3, q0), t3) > 0.5;
        const pts = len(sub(p3, p0)) < 0.05 ? [p0, p3] : leadIn + leadOut > 0 && usable ? [...(leadIn > 0.05 ? [p0] : []), ...join(q0, t0, q3, t3), ...(leadOut > 0.05 ? [p3] : [])] : join(p0, t0, p3, t3);
        const r = minRadius(pts);
        const speed = Math.min(from.speed, Math.sqrt(plan.curveLateralAccel * Math.max(2, r)));
        turns.push(b.edge('turn', pts, speed, { intersection: j.id, turn: kind, street: arm.street, lane: li }));
        used.add(li);
        fed.add(to.id);
        feeders.push({ to: m.outs, from: ins, kind, add: (a, c) => connect(a, m, kind, c) });
      };
      // Two or more ways on (a fork): the lanes are shared out left to right in the order the ways lie across the road, so no
      // path from this arm crosses another from it. The left-most way fills from its left lane, the right-most
      // from its right.
      const t0 = endDir(ins[0]!), side = right(t0), at0 = ins[0]!.points[ins[0]!.points.length - 1]!;
      const across = (m: (typeof moves)[number]): number => dot(sub(m.outs[Math.floor(m.outs.length / 2)]!.points[0]!, at0), side);
      const straights = moves.filter((m) => kindOf(m) === 'straight').sort((p, q) => across(p) - across(q));
      const n = ins.length, k = straights.length;
      straights.forEach((m, s) => {
        if (k === 1) {
          // Fewer lanes arriving than leaving (a ramp joining a wider road): take the lanes that lie straight ahead.
          let shift = 0;
          if (n < m.outs.length) {
            const o = right(startDir(m.outs[0]!));
            const cost = (sh: number): number => ins.reduce((c, l, li) => c + Math.abs(dot(sub(m.outs[li + sh]!.points[0]!, l.points[l.points.length - 1]!), o)), 0);
            for (let sh = 1; sh + n <= m.outs.length; sh++) if (cost(sh) < cost(shift) - 0.5) shift = sh;
          }
          for (let li = 0; li < n; li++) connect(li, m, 'straight', shift ? li + shift : undefined);
          return;
        }
        const mine = n >= k ? ins.map((_, li) => li).filter((li) => Math.floor((li * k) / n) === s) : [Math.floor((s * n) / k)];
        const first = mine[0]!, last = mine[mine.length - 1]!, w = m.outs.length;
        for (const li of mine) connect(li, m, 'straight', s === k - 1 ? Math.max(0, w - 1 - (last - li)) : Math.min(li - first, w - 1));
      });
      for (const m of moves) {
        const kind = kindOf(m);
        if (kind !== 'straight') connect(kind === 'left' ? 0 : ins.length - 1, m, kind);
      }
      // A lane with nowhere to go (a T with three lanes, say) takes the movements of the nearest lane that has some.
      for (let li = 0; li < ins.length; li++) {
        if (used.has(li)) continue;
        const kinds = moves.map((m) => ({ m, kind: kindOf(m) }));
        const pick = li < ins.length / 2 ? kinds.find((k) => k.kind === 'left') ?? kinds[0]! : kinds.find((k) => k.kind === 'right') ?? kinds[kinds.length - 1]!;
        connect(li, pick.m, pick.kind);
      }
    }
    // A leaving lane nothing reaches (the road widens past the junction): the nearest lane of the straightest
    // movement into that road spreads into it.
    for (const arm of j.arms) {
      if (!arm.out) continue;
      leaving(arm).forEach((lane, lj) => {
        if (fed.has(lane.id)) return;
        const options = feeders.filter((x) => x.to[lj] === lane);
        const pick = options.find((x) => x.kind === 'straight') ?? options[0];
        if (pick) pick.add(Math.min(lj, pick.from.length - 1), lj);
      });
    }
    for (let i = 0; i < turns.length; i++) {
      for (let k = i + 1; k < turns.length; k++) {
        const a = turns[i]!, c = turns[k]!;
        if (a.from === c.from) continue;
        if (a.to === c.to) { const n = b.nodes[a.to]!; conflicts.push({ a: a.id, b: c.id, x: n.x, z: n.z, sa: a.length, sb: c.length, kind: 'merge' }); continue; }
        const hit = crossings(a.points, c.points)[0];
        if (hit) conflicts.push({ a: a.id, b: c.id, x: hit.x, z: hit.z, sa: hit.sp, sb: hit.sq, kind: 'cross' });
      }
    }
    info.turns.set(j.id, turns);
  }

  const ped = buildPeople(world, lanes, legsOf, info);
  const graph: LaneGraph = { nodes: b.nodes, edges: b.edges, conflicts, ped, pedConflicts: pedConflictsOf(ped.edges, b.edges), schoolSpeed: (enabledZone?.limitKmh ?? 30) / 3.6, laneChanges };
  return { ...graph, info };
}

/** A smooth path from p0 heading t0 to p3 heading t3. Where the two headings meet at a corner ahead of both, the
    quarter-circle-like curve the grid town uses; otherwise (nearly parallel, or offset sideways) an S-curve with
    handles a third of the gap long, so a path never swings far outside the junction. */
export function join(p0: P2, t0: P2, p3: P2, t3: P2): P2[] {
  const delta = sub(p3, p0), gap = len(delta), den = cross(t0, t3);
  let h0 = gap / 3, h1 = gap / 3;
  if (Math.abs(den) > 0.17) {
    const a = cross(delta, t3) / den, c = cross(delta, t0) / den;
    if (a > 0 && c > 0 && a < 1.5 * gap && c < 1.5 * gap && Math.min(a, c) > 0.4 * Math.max(a, c)) { h0 = a * 0.5523; h1 = c * 0.5523; }
  }
  return bezier(p0, add(p0, mul(t0, h0)), sub(p3, mul(t3, h1)), p3, Math.max(8, Math.min(24, Math.ceil(gap / 1.5))));
}

function bezier(p0: P2, c1: P2, c2: P2, p3: P2, n: number): P2[] {
  const out: P2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p3[1]]);
  }
  return out;
}

const pieceAtM = (sl: StreetLanes, m: number): StreetPiece => { const mm = m / sl.scale; return sl.street.pieces.find((p) => mm <= p.to + 1e-6) ?? sl.street.pieces[sl.street.pieces.length - 1]!; };

// --- People ------------------------------------------------------------------------------------------------------------

function buildPeople(world: StreetWorld, lanes: Map<string, StreetLanes>, legsOf: Map<string, Leg[]>, info: StreetGraphInfo): { nodes: PedNode[]; edges: PedEdge[] } {
  const plan = world.lanePlan;
  const nodes: PedNode[] = [], edges: PedEdge[] = [];
  const byKey = new Map<string, number>();
  const key = (p: P2): string => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  const node = (p: P2, kind: PedNode['kind'] = 'sidewalk'): PedNode => {
    let id = byKey.get(key(p));
    if (id === undefined) { id = nodes.length; byKey.set(key(p), id); nodes.push({ id, x: p[0], z: p[1], kind }); }
    else if (kind === 'wait') nodes[id]!.kind = 'wait';
    return nodes[id]!;
  };
  const edge = (kind: PedEdgeKind, points: P2[], extra: Partial<PedEdge> = {}): PedEdge | null => {
    const L = polylineLength(points);
    if (L < 0.05) return null;
    const waits = kind === 'crosswalk' ? 'wait' : 'sidewalk';
    const e: PedEdge = { id: edges.length, kind, from: node(points[0]!, waits).id, to: node(points[points.length - 1]!, waits).id, points, length: L, ...extra };
    edges.push(e);
    return e;
  };
  const nearestJunction = (p: P2, reach: number): Junction | undefined => {
    let best: Junction | undefined, bd = Infinity;
    for (const j of world.junctions) { if (j.control === 'none') continue; const d = Math.hypot(j.x - p[0], j.z - p[1]) - j.radius; if (d < reach && d < bd) { bd = d; best = j; } }
    return best;
  };

  // --- 1. The map's own lines, split wherever two of them share a point.
  const uses = new Map<string, number>();
  for (const w of world.walks) for (const p of w.line) uses.set(key(p), (uses.get(key(p)) ?? 0) + 1);
  for (const w of world.walks) {
    let run: P2[] = [w.line[0]!];
    const flush = (): void => {
      if (run.length < 2) return;
      const extra: Partial<PedEdge> = {};
      if (w.kind === 'crossing') {
        const mid = pointAt(run, polylineLength(run) / 2).p;
        extra.marked = w.marked === true; extra.signals = w.signals === true;
        const j = nearestJunction(mid, 30);
        if (j) extra.intersection = j.id;
        // The map often tags the signal on the junction and not on each crossing line.
        if (j?.control === 'signal') { extra.marked = true; extra.signals = true; }
      }
      edge(w.kind === 'crossing' ? 'crosswalk' : w.kind, run, extra);
    };
    for (let i = 1; i < w.line.length; i++) {
      run.push(w.line[i]!);
      if (i < w.line.length - 1 && (uses.get(key(w.line[i]!)) ?? 0) > 1) { flush(); run = [w.line[i]!]; }
    }
    flush();
  }
  const mapped = edges.length;

  /** Join a point to the nearest path within reach: split that path there and link with a short corner piece.
      Returns false when nothing is near. */
  const tie = (p: P2, reach: number, not: Set<number>): boolean => {
    let best: { e: PedEdge; d: number; m: number; q: P2 } | undefined;
    for (const e of edges) {
      if (not.has(e.id) || e.kind === 'crosswalk') continue;
      const n = nearestOnLine(e.points, p);
      if (n.d < reach && (!best || n.d < best.d)) best = { e, ...n };
    }
    if (!best) return false;
    const e = best.e;
    let target: P2 = best.q;
    if (best.m < 0.3) target = e.points[0]!;
    else if (best.m > e.length - 0.3) target = e.points[e.points.length - 1]!;
    else {
      // Split the path at the foot of the point.
      const first = slice(e.points, 0, best.m).pts, second = slice(e.points, best.m, e.length).pts;
      const far = e.to;
      e.points = first; e.length = polylineLength(first); e.to = node(best.q).id;
      const extra: Partial<PedEdge> = {};
      if (e.generated) extra.generated = true;
      const added = edge(e.kind, second, extra);
      if (added) added.to = far;
    }
    if (len(sub(target, p)) > 0.05) edge('corner', [p, target], { generated: true });
    return true;
  };

  // --- 2. A sidewalk where the street has one but the map drew no line beside it.
  const sidewalkPts: P2[] = [];
  for (const e of edges) if (e.kind === 'sidewalk') for (let m = 0; m <= e.length; m += 4) sidewalkPts.push(pointAt(e.points, m).p);
  const CELL = 16, grid = new Map<string, P2[]>();
  for (const p of sidewalkPts) { const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`; const c = grid.get(k); if (c) c.push(p); else grid.set(k, [p]); }
  const walkNear = (p: P2, r: number): boolean => {
    const cx = Math.floor(p[0] / CELL), cz = Math.floor(p[1] / CELL);
    for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const q of grid.get(`${cx + i},${cz + k}`) ?? []) if (len(sub(p, q)) < r) return true;
    return false;
  };
  const generatedWalks: PedEdge[] = [];
  for (const sl of lanes.values()) {
    const s = sl.street, from = sl.setA, to = sl.length - sl.setB;
    if (to - from < 6) continue;
    for (const side of [-1, 1] as const) {
      let want = 0, have = 0, n = 0;
      for (let m = from + 3; m < to; m += 8) {
        const piece = s.pieces.find((q) => m / sl.scale <= q.to) ?? s.pieces[s.pieces.length - 1]!;
        const { p, d } = pointAt(sl.line, m);
        n++;
        if (side === -1 ? piece.sidewalkLeft : piece.sidewalkRight) want++;
        const r = right(d);
        for (const off of [piece.width / 2 + 2, piece.width / 2 + 5, piece.width / 2 + 8]) if (walkNear(add(p, mul(r, side * off)), 4)) { have++; break; }
      }
      if (!n || want / n < 0.5 || have / n >= 0.5) continue;
      const base = slice(sl.line, from, to);
      const off = base.ms.map((m) => side * ((s.pieces.find((q) => m / sl.scale <= q.to) ?? s.pieces[s.pieces.length - 1]!).width / 2 + plan.sidewalkOffset));
      const pts = offsetLine(base.pts, off);
      // Not down a median or across another road: the far side of a divided road's carriageway is no sidewalk.
      const L = polylineLength(pts);
      let inRoad = 0, samples = 0;
      for (let m = 0; m <= L; m += 6) {
        const p = pointAt(pts, m).p;
        samples++;
        for (const other of lanes.values()) {
          if (other === sl) continue;
          const box = other.box ??= boxOf(other.line, 20);
          if (p[0] < box[0] || p[0] > box[2] || p[1] < box[1] || p[1] > box[3]) continue;
          const near = nearestOnLine(other.line, p);
          if (near.d < pieceAtM(other, near.m).width / 2 + 1.5) { inRoad++; break; }
        }
      }
      if (inRoad / samples > 0.2) continue;
      const e = edge('sidewalk', pts, { generated: true });
      if (e) generatedWalks.push(e);
    }
  }

  // --- 3. A crossing over every leg of every junction that the map gave none.
  const mappedCrossings = edges.filter((e) => e.kind === 'crosswalk');
  const generatedCrossings: PedEdge[] = [];
  for (const j of world.junctions) {
    if (j.control === 'none' || j.legs < 3) continue;
    for (const leg of legsOf.get(j.id) ?? []) {
      const sls = leg.arms.map((a) => ({ a, sl: lanes.get(a.street)! }));
      // Does a mapped crossing already cross this leg near the junction?
      const crossed = sls.some(({ a, sl }) => {
        const reach = (a.end === 'a' ? sl.setA : sl.setB) + 22;
        const part = a.end === 'a' ? slice(sl.line, 0, Math.min(sl.length, reach)).pts : slice(sl.line, Math.max(0, sl.length - reach), sl.length).pts;
        const box = boxOf(part, 1);
        return mappedCrossings.some((c) => boxesMeet(box, boxOf(c.points)) && crossings(part, c.points).length > 0);
      });
      if (crossed) continue;
      // Across the whole leg, just inside where the lanes stop: from beyond its left curb to beyond its right.
      const ends = sls.map(({ a, sl }) => {
        // In the middle of the crosswalk's strip, which begins where the junction's surface ends.
        const m = Math.min(a.end === 'a' ? sl.setA : sl.setB, (info.cuts.get(`${a.street}:${a.end}`) ?? 0) + plan.crosswalkDepth / 2);
        const at = pointAt(sl.line, a.end === 'a' ? m : sl.length - m);
        const d: P2 = a.end === 'a' ? at.d : mul(at.d, -1);   // outward
        const w = (a.end === 'a' ? sl.street.pieces[0]! : sl.street.pieces[sl.street.pieces.length - 1]!).width;
        return { p: at.p, r: right(d), w };
      });
      const r0 = right(leg.d), lat = (e: (typeof ends)[number]): number => dot(sub(e.p, ends[0]!.p), r0);
      const L = ends.reduce((p, q) => (lat(q) - q.w / 2 < lat(p) - p.w / 2 ? q : p)), R = ends.reduce((p, q) => (lat(q) + q.w / 2 > lat(p) + p.w / 2 ? q : p));
      const p0 = sub(L.p, mul(L.r, L.w / 2 + plan.sidewalkOffset)), p1 = add(R.p, mul(R.r, R.w / 2 + plan.sidewalkOffset));
      const e = edge('crosswalk', [p0, p1], { intersection: j.id, marked: j.control === 'signal', signals: j.control === 'signal', generated: true });
      if (e) generatedCrossings.push(e);
    }
  }

  // --- 4. Tie the generated pieces into the network, and close small gaps the map left at the ends of its lines.
  for (const c of generatedCrossings) for (const p of [c.points[0]!, c.points[c.points.length - 1]!]) tie(p, 16, new Set([c.id]));
  for (const w of generatedWalks) for (const p of [w.points[0]!, w.points[w.points.length - 1]!]) tie(p, 16, new Set([w.id]));
  const degree = new Map<number, number>();
  for (const e of edges) { degree.set(e.from, (degree.get(e.from) ?? 0) + 1); degree.set(e.to, (degree.get(e.to) ?? 0) + 1); }
  for (const e of edges.slice(0, mapped)) {
    if (e.kind === 'path') continue;
    for (const id of [e.from, e.to]) {
      if (degree.get(id) !== 1) continue;
      const n = nodes[id]!;
      if (tie([n.x, n.z], 9, new Set(edges.filter((x) => x.from === id || x.to === id).map((x) => x.id)))) degree.set(id, 2);
    }
  }
  const deg = new Map<number, number>();
  for (const e of edges) { deg.set(e.from, (deg.get(e.from) ?? 0) + 1); deg.set(e.to, (deg.get(e.to) ?? 0) + 1); }
  for (const n of nodes) if (deg.get(n.id) === 1 && n.kind !== 'wait') n.kind = 'end';
  return { nodes, edges };
}

/** Where people's paths cross vehicle paths. */
function pedConflictsOf(ped: PedEdge[], laneEdges: LaneEdge[]): PedConflict[] {
  const out: PedConflict[] = [];
  const boxes = laneEdges.map((e) => boxOf(e.points));
  for (const p of ped) {
    if (p.kind === 'sidewalk' || p.kind === 'corner') continue;   // beside the road, not across it
    const pb = boxOf(p.points);
    laneEdges.forEach((e, i) => {
      if (!boxesMeet(pb, boxes[i]!)) return;
      for (const hit of crossings(p.points, e.points)) out.push({ ped: p.id, lane: e.id, x: hit.x, z: hit.z, sPed: hit.sp, sLane: hit.sq });
    });
  }
  return out;
}

// --- Checks ------------------------------------------------------------------------------------------------------------

/** What must hold of a street world's lane graph. Returns every problem found, as sentences; none means it is sound. */
export function streetLaneGraphProblems(world: StreetWorld, graph: LaneGraph): string[] {
  const out: string[] = [];
  const { nodes, edges } = graph;
  const outs = new Map<number, LaneEdge[]>(), ins = new Map<number, LaneEdge[]>();
  for (const e of edges) { (outs.get(e.from) ?? outs.set(e.from, []).get(e.from)!).push(e); (ins.get(e.to) ?? ins.set(e.to, []).get(e.to)!).push(e); }
  const where = (n: LaneNode): string => `${n.x.toFixed(1)}, ${n.z.toFixed(1)}`;

  // --- Every node has a way in and a way out, can be reached from where traffic enters and leads to where it leaves.
  for (const n of nodes) {
    if (!outs.get(n.id) && n.end !== 'sink') out.push(`node ${n.id} at ${where(n)} has no way out`);
    if (!ins.get(n.id) && n.end !== 'source') out.push(`node ${n.id} at ${where(n)} has no way in`);
  }
  const reach = (starts: number[], next: (id: number) => number[]): Set<number> => {
    const seen = new Set(starts), todo = [...starts];
    while (todo.length) for (const m of next(todo.pop()!)) if (!seen.has(m)) { seen.add(m); todo.push(m); }
    return seen;
  };
  const fromIn = reach(nodes.filter((n) => n.end === 'source').map((n) => n.id), (id) => (outs.get(id) ?? []).map((e) => e.to));
  const toOut = reach(nodes.filter((n) => n.end === 'sink').map((n) => n.id), (id) => (ins.get(id) ?? []).map((e) => e.from));
  for (const n of nodes) {
    if (!fromIn.has(n.id)) out.push(`node ${n.id} at ${where(n)} cannot be reached from the area's entries`);
    if (!toOut.has(n.id)) out.push(`node ${n.id} at ${where(n)} cannot reach the area's exits`);
  }

  // --- Each lane edge belongs to a street and runs the legal way; every lane of every street is there.
  const streets = new Map(world.streets.map((s) => [s.id, s]));
  const laneCount = new Map<string, Set<number>>();
  for (const e of edges) {
    if (e.kind !== 'lane') continue;
    const s = e.street !== undefined ? streets.get(e.street) : undefined;
    if (!s || e.dir === undefined || e.lane === undefined) { out.push(`lane ${e.id} names no street, direction or lane`); continue; }
    if (s.oneway && e.dir === -1) out.push(`lane ${e.id} runs against one-way ${s.id}`);
    const k = `${s.id}:${e.dir}`;
    (laneCount.get(k) ?? laneCount.set(k, new Set()).get(k)!).add(e.lane);
    // It keeps to its side: a forward lane's start is nearer the street's a end.
    const a = s.line[0]!, bEnd = s.line[s.line.length - 1]!, p = e.points[0]!, q = e.points[e.points.length - 1]!;
    const along = (pt: P2): number => dot(sub(pt, a), sub(bEnd, a));
    if (len(sub(bEnd, a)) > 30 && (along(q) - along(p)) * e.dir < 0) out.push(`lane ${e.id} of ${s.id} is drawn backwards`);
  }
  for (const s of world.streets) {
    const { fwd: f, back: bk } = laneCounts(world, s);
    if ((laneCount.get(`${s.id}:1`)?.size ?? 0) !== f) out.push(`${s.id} has ${laneCount.get(`${s.id}:1`)?.size ?? 0} forward lanes in the graph, ${f} in the world`);
    if ((laneCount.get(`${s.id}:-1`)?.size ?? 0) !== bk) out.push(`${s.id} has ${laneCount.get(`${s.id}:-1`)?.size ?? 0} backward lanes in the graph, ${bk} in the world`);
  }

  // --- Junctions: every movement the world allows has a turning path, no other movement has one, every arriving
  // lane leads somewhere, holds match the arm's control, and paths join their lanes without a kink.
  const edgeStreetAt = (nodeId: number, list: Map<number, LaneEdge[]>): LaneEdge | undefined => (list.get(nodeId) ?? []).find((e) => e.kind === 'lane');
  for (const j of world.junctions) {
    const turns = edges.filter((e) => e.kind === 'turn' && e.intersection === j.id);
    const made = new Set<string>();
    for (const t of turns) {
      const from = edgeStreetAt(t.from, ins), to = edgeStreetAt(t.to, outs);
      if (!from || !to) { out.push(`${j.id}: turning path ${t.id} does not join two lanes`); continue; }
      made.add(`${from.street}|${to.street}`);
      if (!j.moves.some((m) => m.from === from.street && m.to === to.street)) out.push(`${j.id}: a turning path from ${from.street} to ${to.street}, which the map does not allow`);
      const d0 = unit(sub(from.points[from.points.length - 1]!, from.points[from.points.length - 2]!)), t0 = unit(sub(t.points[1]!, t.points[0]!));
      const d1 = unit(sub(to.points[1]!, to.points[0]!)), t1 = unit(sub(t.points[t.points.length - 1]!, t.points[t.points.length - 2]!));
      if (t.points.length > 2 && (dot(d0, t0) < 0.94 || dot(d1, t1) < 0.94)) out.push(`${j.id}: turning path ${t.id} (${t.turn}) meets its lane at an angle`);
      // It stays near the junction.
      const far = Math.max(...t.points.map((p) => Math.hypot(p[0] - j.x, p[1] - j.z)));
      if (far > j.radius + world.lanePlan.maxSetback + 25) out.push(`${j.id}: turning path ${t.id} strays ${far.toFixed(0)} m from the junction`);
    }
    for (const m of j.moves) if (!made.has(`${m.from}|${m.to}`) && !(m.from === m.to && laneCounts(world, streets.get(m.from)!).circle)) out.push(`${j.id}: no turning path from ${m.from} to ${m.to}`);
    for (const a of j.arms) {
      if (!a.in) continue;
      const s = streets.get(a.street)!;
      const arriving = edges.filter((e) => e.kind === 'lane' && e.street === a.street && e.dir === (a.end === 'b' ? 1 : -1) && (outs.get(e.to) ?? []).some((t) => t.kind === 'turn' && t.intersection === j.id));
      const want = a.end === 'b' ? laneCounts(world, s).fwd : laneCounts(world, s).back;
      if (new Set(arriving.map((e) => e.lane)).size !== want) out.push(`${j.id}: ${new Set(arriving.map((e) => e.lane)).size} of ${want} lanes arriving on ${a.street} lead somewhere`);
      for (const e of arriving) {
        const holds = nodes[e.to]!.holds;
        const control = holds.find((h) => h.kind !== 'crosswalk')?.kind ?? 'free';
        if (control !== a.control) out.push(`${j.id}: ${a.street} arrives under "${a.control}" but its lane end holds "${control}"`);
        if (holds.some((h) => h.intersection !== j.id)) out.push(`${j.id}: a hold on ${a.street} names another junction`);
      }
    }
    // Conflicts: every two paths of the junction that cross or merge are listed (found here by distance, not by
    // the graph's own method).
    const listed = new Set(graph.conflicts.map((c) => `${Math.min(c.a, c.b)}-${Math.max(c.a, c.b)}`));
    for (let i = 0; i < turns.length; i++) {
      for (let k = i + 1; k < turns.length; k++) {
        const a = turns[i]!, c = turns[k]!;
        if (a.from === c.from) continue;
        const meet = a.to === c.to || crossings(a.points, c.points).length > 0;
        if (meet && !listed.has(`${Math.min(a.id, c.id)}-${Math.max(a.id, c.id)}`)) out.push(`${j.id}: paths ${a.id} and ${c.id} cross with no conflict point`);
      }
    }
  }

  // --- Lane changes join neighbouring lanes of one street going the same way.
  for (const c of graph.laneChanges ?? []) {
    const a = edges[c.from]!, d = edges[c.to]!;
    if (a.kind !== 'lane' || d.kind !== 'lane' || a.street !== d.street || a.dir !== d.dir || Math.abs((a.lane ?? 0) - (d.lane ?? 0)) !== 1) out.push(`lane change ${c.from} to ${c.to} does not join neighbouring lanes`);
    if (c.s1 > a.length + 1e-6 || c.s0 >= c.s1) out.push(`lane change ${c.from} to ${c.to} has a bad range`);
  }

  // --- People: every crossing meets a vehicle path, and names its junction when it is at one.
  const hits = new Map<number, number>();
  for (const c of graph.pedConflicts) hits.set(c.ped, (hits.get(c.ped) ?? 0) + 1);
  for (const p of graph.ped.edges) {
    if (p.kind !== 'crosswalk' || !p.generated) continue;
    if (!hits.get(p.id)) out.push(`generated crossing ${p.id} at ${p.intersection} meets no vehicle path`);
  }
  return out;
}

/** Connected pieces of the people network: the share of its length that lies in the largest piece, and the count. */
export function pedConnectivity(ped: { nodes: PedNode[]; edges: PedEdge[] }, kinds: PedEdgeKind[] = ['sidewalk', 'corner', 'crosswalk']): { pieces: number; largestShare: number; total: number } {
  const parent = ped.nodes.map((_, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]!; } return a; };
  const use = ped.edges.filter((e) => kinds.includes(e.kind));
  for (const e of use) parent[find(e.from)] = find(e.to);
  const size = new Map<number, number>();
  let total = 0;
  for (const e of use) { const r = find(e.from); size.set(r, (size.get(r) ?? 0) + e.length); total += e.length; }
  return { pieces: size.size, largestShare: total ? Math.max(...size.values()) / total : 0, total };
}

/** Paths through a junction that start from different lanes of the same arm and cross each other: a driver keeping
    to the lane markings would never be asked to do that. Returns one sentence for each such pair. */
export function sameOriginCrossings(world: StreetWorld, graph: LaneGraph): string[] {
  const out: string[] = [];
  const laneInto = new Map<number, LaneEdge>();
  for (const e of graph.edges) if (e.kind === 'lane') laneInto.set(e.to, e);
  for (const j of world.junctions) {
    const turns = graph.edges.filter((e) => e.kind === 'turn' && e.intersection === j.id);
    for (let i = 0; i < turns.length; i++) {
      for (let k = i + 1; k < turns.length; k++) {
        const a = turns[i]!, b = turns[k]!;
        if (a.from === b.from || a.to === b.to) continue;
        const la = laneInto.get(a.from), lb = laneInto.get(b.from);
        if (!la || !lb || la.street !== lb.street || la.dir !== lb.dir) continue;
        if (crossings(a.points, b.points).length) out.push(`${j.id}: from ${la.street}, the ${a.turn} from lane ${la.lane} crosses the ${b.turn} from lane ${lb.lane}`);
      }
    }
  }
  return out;
}
