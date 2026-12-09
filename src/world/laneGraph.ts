import { crossRoadOf, halfWidthOf } from './curbs';
import { townLots, zRange } from './grid';
import { townParkingSpaces } from './parking';
import type { P2 } from './sight';
import type { Grid, GridIntersection } from './types';

/* The lane graph (R6 stage (a)): where traffic and people may go, generated from the town data. Pure: no Three.js,
   no DOM, so the AI (stage (c)) runs on it in the simulation and the tests check it in Node.

   Vehicles: a directed graph. Edges are polylines in world metres (x east, z south):
     - 'lane': a travel lane along a street, both ways, every lane of a multi-lane street;
     - 'turn': a path through an intersection, from each approach lane straight on, right and left (a quarter curve
       tangent to both lanes, the shape a driver steers round the corner);
     - 'backLane': the back lanes, two-way and unmarked: one shared centre path each way (the AI passes only when
       the lane is clear, in stage (c));
     - 'mouth': from a back lane's end into a cross street and back, turning right or left;
     - 'driveway': from each driveway (a point on it at the house's setback) into the street and back;
     - 'parking': out of each parking space into the lane, and in.
   A node may carry holds: a stop line (stop sign), a signal stop line (stage (e)), a yield, and the crosswalk just
   beyond. Every approach to an intersection ends at a node with its holds; turns start there.
   Conflicts: where two turning paths of one intersection cross, or two meet in the same exit lane (merge).

   People: an undirected graph. Sidewalks along every street, round each corner (the corner's curve, with a waiting
   spot at each crosswalk), crosswalks across each leg (marked or not), and the stretches of sidewalk across
   driveways and lane mouths. Pedestrian conflicts are where a person's path crosses a vehicle path.

   Speeds are m/s: the limit, a curve speed for turns (from the lateral acceleration the plan allows), the plan's
   speeds for back lanes, driveways and parking. Edges in the school zone are flagged; its 30 km/h applies by hours,
   which the AI decides. */

export type LaneEdgeKind = 'lane' | 'turn' | 'backLane' | 'mouth' | 'driveway' | 'parking';
/** `uncontrolled`: no sign or signal, so yield to the vehicle on the right (street worlds only). */
export type HoldKind = 'stop' | 'signal' | 'yield' | 'uncontrolled' | 'crosswalk';
export type Turn = 'straight' | 'right' | 'left';
export type RoadName = 'ns' | 'ew';

export interface Hold {
  kind: HoldKind;
  intersection: string;
  /** For a crosswalk: painted or not. */
  marked?: boolean;
  /** For a signal with no lights yet (street worlds, until R8 stage (f)): what it is driven as meanwhile. A hold
      with a stand-in is not one the player is marked at. */
  standIn?: 'allWayStop';
}

export interface LaneNode {
  id: number;
  x: number;
  z: number;
  holds: Hold[];
  /** Where traffic enters the town (source), leaves it (sink), both (townEdge: a two-way back lane's end), a dead
      end, or the end of a driveway or parking space. */
  end?: 'source' | 'sink' | 'townEdge' | 'deadEnd' | 'driveway' | 'parking';
}

export interface LaneEdge {
  id: number;
  kind: LaneEdgeKind;
  from: number;
  to: number;
  points: P2[];
  length: number;
  /** Speed for this piece (m/s): the limit, or less for a turn, a back lane, a driveway or a parking move. */
  speed: number;
  /** In the school zone (its limit applies during school hours). */
  schoolZone: boolean;
  /** Turns: the intersection, which way, and the roads it joins. Lanes: their road and intersection neighbourhood. */
  intersection?: string;
  turn?: Turn;
  road?: RoadName;
  /** Parking moves: the space (`townParkingSpaces` index) this edge leaves or enters. */
  space?: number;
  /** Street worlds: the street (world format v2 id), the direction along it (1 = a to b) and the lane, counted
      from the left-most lane of that direction. On a turn: the street and lane it leaves. */
  street?: string;
  dir?: 1 | -1;
  lane?: number;
}

export interface Conflict {
  a: number;
  b: number;
  x: number;
  z: number;
  /** Distance along each edge to the conflict point. */
  sa: number;
  sb: number;
  kind: 'cross' | 'merge';
}

export type PedEdgeKind = 'sidewalk' | 'corner' | 'crosswalk' | 'driveway' | 'path';
export interface PedNode { id: number; x: number; z: number; kind: 'sidewalk' | 'wait' | 'end' }
export interface PedEdge {
  id: number;
  kind: PedEdgeKind;
  from: number;
  to: number;
  points: P2[];
  length: number;
  intersection?: string;
  marked?: boolean;
  /** A crossing with walk signals. */
  signals?: boolean;
  /** Made by the generator where the map drew no line. */
  generated?: boolean;
}
/** Where a vehicle may move from one lane edge to its neighbour: between s0 and s1 metres along `from`. */
export interface LaneChange { from: number; to: number; s0: number; s1: number }
export interface PedConflict { ped: number; lane: number; x: number; z: number; sPed: number; sLane: number }

export interface LaneGraph {
  nodes: LaneNode[];
  edges: LaneEdge[];
  conflicts: Conflict[];
  ped: { nodes: PedNode[]; edges: PedEdge[] };
  pedConflicts: PedConflict[];
  /** The school zone's limit (m/s), for edges flagged `schoolZone`. */
  schoolSpeed: number;
  /** Street worlds: lane changes between neighbouring lanes. */
  laneChanges?: LaneChange[];
}

// --- Geometry helpers ------------------------------------------------------------------------------------------------

const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k];
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const len = (a: P2): number => Math.hypot(a[0], a[1]);
/** The direction to the right of travel direction d (x east, z south): north (0, -1) -> east (1, 0). */
const right = (d: P2): P2 => [-d[1], d[0]];
/** The travel direction whose right is n: traffic keeps right, so the lane nearest side n runs this way. */
const keepingRight = (n: P2): P2 => [n[1], -n[0]];

export function polylineLength(points: P2[]): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += len(sub(points[i]!, points[i - 1]!));
  return s;
}

/** A smooth path from p0 heading t0 to p3 heading t3 (unit vectors): a cubic Bezier whose control points sit on the
    two tangent lines, at the share of the way to their meeting point that makes a quarter circle exact. */
export function curve(p0: P2, t0: P2, p3: P2, t3: P2, segments = 12): P2[] {
  const cross = t0[0] * t3[1] - t0[1] * t3[0];
  let c1: P2, c2: P2;
  const delta = sub(p3, p0);
  if (Math.abs(cross) > 1e-6) {
    // p0 + a t0 = p3 - b t3
    const a = (delta[0] * t3[1] - delta[1] * t3[0]) / cross;
    const b = (delta[0] * t0[1] - delta[1] * t0[0]) / cross;
    if (a > 0 && b > 0) {
      const k = 0.5523;
      c1 = add(p0, mul(t0, a * k));
      c2 = sub(p3, mul(t3, b * k));
    } else {
      const d = len(delta) / 3;
      c1 = add(p0, mul(t0, d)); c2 = sub(p3, mul(t3, d));
    }
  } else {
    const d = len(delta) / 3;
    c1 = add(p0, mul(t0, d)); c2 = sub(p3, mul(t3, d));
  }
  const out: P2[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

/** Smallest radius of curvature along a polyline (from each three consecutive points), Infinity if straight. */
export function minRadius(points: P2[]): number {
  let best = Infinity;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!, b = points[i]!, c = points[i + 1]!;
    const ab = len(sub(b, a)), bc = len(sub(c, b)), ca = len(sub(a, c));
    const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    if (area2 < 1e-9) continue;
    best = Math.min(best, (ab * bc * ca) / (2 * area2));
  }
  return best;
}

/** Every point where two polylines cross: positions and distances along each. */
export function crossings(p: P2[], q: P2[]): Array<{ x: number; z: number; sp: number; sq: number }> {
  const out: Array<{ x: number; z: number; sp: number; sq: number }> = [];
  let sp = 0;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]!, b = p[i]!, r = sub(b, a), lr = len(r);
    let sq = 0;
    for (let j = 1; j < q.length; j++) {
      const c = q[j - 1]!, d = q[j]!, s = sub(d, c), ls = len(s);
      const den = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(den) > 1e-12) {
        const ca = sub(c, a);
        const t = (ca[0] * s[1] - ca[1] * s[0]) / den, u = (ca[0] * r[1] - ca[1] * r[0]) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push({ x: a[0] + r[0] * t, z: a[1] + r[1] * t, sp: sp + lr * t, sq: sq + ls * u });
      }
      sq += ls;
    }
    sp += lr;
  }
  return out;
}

const bbox = (pts: P2[]): [number, number, number, number] => {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return [x0, z0, x1, z1];
};
const boxesMeet = (a: [number, number, number, number], b: [number, number, number, number]): boolean =>
  a[0] <= b[2] + 1e-6 && b[0] <= a[2] + 1e-6 && a[1] <= b[3] + 1e-6 && b[1] <= a[3] + 1e-6;

// --- The town's roads, as the lane graph sees them ---------------------------------------------------------------------

/** One road at one intersection: half width, lane centre offsets from the centre line (inner first), where its
    approaches end (the stop line, or the crosswalk's outer edge where traffic does not stop), its crosswalk's middle,
    and whether its approaches stop. */
export interface RoadAt {
  H: number;
  lanes: number[];
  entry: number;
  crosswalkMid: number;
  marked: boolean;
  stops: boolean;
}

export function roadAt(g: GridIntersection, road: RoadName): RoadAt {
  const w = g.local;
  const cross = crossRoadOf(w);
  const lanes = road === 'ns'
    ? [w.road.laneOffset]
    : Array.from({ length: cross.lanes }, (_, i) => cross.laneOffset + i * cross.laneWidth);
  const control = w.control ?? { kind: 'twoWayStop', stop: 'ns' };
  const stops = control.kind === 'allWayStop' || (control.kind === 'twoWayStop' && control.stop === road);
  const near = road === 'ns' ? w.crosswalk.nearZ : (w.crosswalkEw?.near ?? w.crosswalk.nearZ);
  const far = road === 'ns' ? w.crosswalk.farZ : (w.crosswalkEw?.far ?? w.crosswalk.farZ);
  const stopLine = road === 'ns' ? w.stopLineZ : (w.stopLineX ?? w.stopLineZ);
  return { H: halfWidthOf(w, road), lanes, entry: stops ? stopLine : near, crosswalkMid: (near + far) / 2, marked: w.crosswalk.marked.includes(road), stops };
}

/** The four approaches: the direction traffic travels into the intersection, and the road it is on. */
export const APPROACHES: ReadonlyArray<{ d: P2; road: RoadName; name: 'fromSouth' | 'fromNorth' | 'fromWest' | 'fromEast' }> = [
  { d: [0, -1], road: 'ns', name: 'fromSouth' },
  { d: [0, 1], road: 'ns', name: 'fromNorth' },
  { d: [1, 0], road: 'ew', name: 'fromWest' },
  { d: [-1, 0], road: 'ew', name: 'fromEast' },
];
const roadOf = (d: P2): RoadName => (d[0] === 0 ? 'ns' : 'ew');

// --- Building ----------------------------------------------------------------------------------------------------------

/** A straight lane along a street: from `o` along unit `u` for s in [0, length]. Cut into edges at every requested
    point (stubs joining it, the school zone's ends). */
interface Line { o: P2; u: P2; length: number; road: RoadName; intersection: string; cuts: number[]; startEnd?: 'source'; endEnd?: 'sink' }
const at = (l: Line, s: number): P2 => add(l.o, mul(l.u, s));

class Builder {
  readonly nodes: LaneNode[] = [];
  readonly edges: LaneEdge[] = [];
  private readonly byKey = new Map<string, number>();

  node(p: P2): LaneNode {
    const key = `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
    let id = this.byKey.get(key);
    if (id === undefined) {
      id = this.nodes.length;
      this.byKey.set(key, id);
      this.nodes.push({ id, x: p[0], z: p[1], holds: [] });
    }
    return this.nodes[id]!;
  }

  edge(kind: LaneEdgeKind, points: P2[], speed: number, extra: Partial<LaneEdge> = {}): LaneEdge {
    const from = this.node(points[0]!).id, to = this.node(points[points.length - 1]!).id;
    const e: LaneEdge = { id: this.edges.length, kind, from, to, points, length: polylineLength(points), speed, schoolZone: false, ...extra };
    this.edges.push(e);
    return e;
  }
}

export function buildLaneGraph(grid: Grid): LaneGraph {
  const plan = grid.trafficPlan;
  const limit = grid.speedLimitKmh / 3.6;
  const extent = grid.lotPlan.extent;
  const road = grid.road;
  const b = new Builder();
  const lines: Line[] = [];
  const south = grid.intersections;   // south first
  const zone = grid.schoolZone;
  const inZone = (z: number): boolean => z <= Math.max(zone.startZ, zone.endZ) && z >= Math.min(zone.startZ, zone.endZ);

  // --- Lanes along the main street, between the intersections and out to the ends of the town.
  {
    const o = road.laneOffset;
    // Boundaries of the intersection boxes along z, south to north, with the town's ends.
    const stops: Array<{ zSouth: number; zNorth: number; g: GridIntersection }> = south.map((g) => {
      const e = roadAt(g, 'ns').entry;
      return { zSouth: g.z + e, zNorth: g.z - e, g };
    });
    const pieces: Array<{ zs: number; zn: number; g: GridIntersection; outer: 'south' | 'north' | null }> = [];
    pieces.push({ zs: south[0]!.z + extent, zn: stops[0]!.zSouth, g: south[0]!, outer: 'south' });
    for (let i = 1; i < stops.length; i++) pieces.push({ zs: stops[i - 1]!.zNorth, zn: stops[i]!.zSouth, g: stops[i - 1]!.g, outer: null });
    const last = south[south.length - 1]!;
    pieces.push({ zs: stops[stops.length - 1]!.zNorth, zn: last.z - extent, g: last, outer: 'north' });
    for (const p of pieces) {
      const cuts = [zone.startZ, zone.endZ];
      // Northbound (east lane), from the south end of the piece; southbound (west lane), from its north end.
      lines.push({ o: [o, p.zs], u: [0, -1], length: p.zs - p.zn, road: 'ns', intersection: p.g.id, cuts: cuts.map((z) => p.zs - z), startEnd: p.outer === 'south' ? 'source' : undefined, endEnd: p.outer === 'north' ? 'sink' : undefined });
      lines.push({ o: [-o, p.zn], u: [0, 1], length: p.zs - p.zn, road: 'ns', intersection: p.g.id, cuts: cuts.map((z) => z - p.zn), startEnd: p.outer === 'north' ? 'source' : undefined, endEnd: p.outer === 'south' ? 'sink' : undefined });
    }
  }

  // --- Lanes along each cross street, every lane each way, from the intersection out to the end of the street.
  for (const g of south) {
    const ew = roadAt(g, 'ew');
    for (const off of ew.lanes) {
      for (const side of [-1, 1] as const) {
        // Eastbound lanes lie south of the centre line (z +off), westbound north of it.
        const zE = g.z + off, zW = g.z - off;
        if (side < 0) {
          lines.push({ o: [-extent, zE], u: [1, 0], length: extent - ew.entry, road: 'ew', intersection: g.id, cuts: [], startEnd: 'source' });
          lines.push({ o: [-ew.entry, zW], u: [-1, 0], length: extent - ew.entry, road: 'ew', intersection: g.id, cuts: [], endEnd: 'sink' });
        } else {
          lines.push({ o: [ew.entry, zE], u: [1, 0], length: extent - ew.entry, road: 'ew', intersection: g.id, cuts: [], endEnd: 'sink' });
          lines.push({ o: [extent, zW], u: [-1, 0], length: extent - ew.entry, road: 'ew', intersection: g.id, cuts: [], startEnd: 'source' });
        }
      }
    }
  }

  /** The lane running along `dir` through point p (on its axis, within its length), or null (inside an intersection,
      off every lane). */
  const lineAt = (p: P2, dir: P2): { line: Line; s: number } | null => {
    let best: { line: Line; s: number; d: number } | null = null;
    for (const line of lines) {
      if (dot(line.u, dir) < 0.999) continue;
      const s = dot(sub(p, line.o), line.u);
      if (s < 0.5 || s > line.length - 0.5) continue;
      const off = Math.abs(dot(sub(p, line.o), right(line.u)));
      if (off < 0.01 && (!best || off < best.d)) best = { line, s, d: off };
    }
    return best;
  };
  /** The lane along `dir` nearest p, with p's distance along it (for a point beside the lane, such as a parked car). */
  const nearestLine = (p: P2, dir: P2, maxOff: number): { line: Line; s: number } | null => {
    let best: { line: Line; s: number; d: number } | null = null;
    for (const line of lines) {
      if (dot(line.u, dir) < 0.999) continue;
      const s = dot(sub(p, line.o), line.u);
      if (s < 0.5 || s > line.length - 0.5) continue;
      const off = Math.abs(dot(sub(p, line.o), right(line.u)));
      if (off < maxOff && (!best || off < best.d)) best = { line, s, d: off };
    }
    return best;
  };
  /** A point on a lane, `ahead` m further along it from the foot of p; the lane is cut there. */
  const join = (foot: { line: Line; s: number }, ahead: number): P2 | null => {
    const s = foot.s + ahead;
    if (s < 0.5 || s > foot.line.length - 0.5) return null;
    foot.line.cuts.push(s);
    return at(foot.line, s);
  };

  // --- Turning paths through each intersection, holds on every approach, conflicts between the paths.
  const conflicts: Conflict[] = [];
  for (const g of south) {
    const C: P2 = [0, g.z];
    const turns: LaneEdge[] = [];
    for (const ap of APPROACHES) {
      const from = roadAt(g, ap.road);
      for (const [li, o] of from.lanes.entries()) {
        const p0 = add(add(C, mul(ap.d, -from.entry)), mul(right(ap.d), o));
        const entry = b.node(p0);
        if (entry.holds.length === 0) {
          if (from.stops) entry.holds.push({ kind: 'stop', intersection: g.id });
          entry.holds.push({ kind: 'crosswalk', intersection: g.id, marked: from.marked });
        }
        const outer = li === from.lanes.length - 1, inner = li === 0;
        const options: Array<[Turn, P2]> = [['straight', ap.d]];
        if (outer) options.push(['right', right(ap.d)]);
        if (inner) options.push(['left', mul(right(ap.d), -1)]);
        for (const [turn, d2] of options) {
          const to = roadAt(g, roadOf(d2));
          // Straight on keeps its lane; a right turn ends in the outer lane, a left turn in the inner one.
          const lj = turn === 'straight' ? Math.min(li, to.lanes.length - 1) : turn === 'right' ? to.lanes.length - 1 : 0;
          const p3 = add(add(C, mul(d2, to.entry)), mul(right(d2), to.lanes[lj]!));
          const points = turn === 'straight' ? [p0, p3] : curve(p0, ap.d, p3, d2);
          const r = minRadius(points);
          const speed = Math.min(limit, Math.sqrt(plan.curveLateralAccel * r));
          turns.push(b.edge('turn', points, speed, { intersection: g.id, turn, road: ap.road }));
        }
      }
    }
    for (let i = 0; i < turns.length; i++) {
      for (let j = i + 1; j < turns.length; j++) {
        const a = turns[i]!, c = turns[j]!;
        if (a.from === c.from) continue;   // they part ways at the stop line: no conflict
        if (a.to === c.to) { const n = b.nodes[a.to]!; conflicts.push({ a: a.id, b: c.id, x: n.x, z: n.z, sa: a.length, sb: c.length, kind: 'merge' }); continue; }
        const hit = crossings(a.points, c.points)[0];
        if (hit) conflicts.push({ a: a.id, b: c.id, x: hit.x, z: hit.z, sa: hit.sp, sb: hit.sq, kind: 'cross' });
      }
    }
  }

  // --- Back lanes: each neighbourhood's, clipped at its road seam, joined end to end where they meet.
  const backLanes: Array<{ x0: number; x1: number; zn: number; zs: number }> = [];
  for (const g of south) {
    const [north, southEdge] = zRange(grid, g, 'road');
    for (const l of g.local.lanes) {
      const alongZ = l.z1 - l.z0 > l.x1 - l.x0;
      if (!alongZ) continue;   // all back lanes here run north-south, parallel to the main street
      const zn = Math.max(l.z0 + g.z, north), zs = Math.min(l.z1 + g.z, southEdge);
      if (zs - zn > 1) backLanes.push({ x0: l.x0, x1: l.x1, zn, zs });
    }
  }
  backLanes.sort((a, c) => a.x0 - c.x0 || c.zs - a.zs);
  const merged: typeof backLanes = [];
  for (const l of backLanes) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.x0 - l.x0) < 1e-6 && Math.abs(prev.x1 - l.x1) < 1e-6 && Math.abs(prev.zn - l.zs) < 1e-3) prev.zn = l.zn;
    else merged.push({ ...l });
  }
  const sidewalkEdge = road.curb.top + road.boulevard + road.sidewalk;
  const backSpeed = plan.backLaneSpeedKmh / 3.6, stubSpeed = plan.stubSpeedKmh / 3.6;
  for (const l of merged) {
    const cx = (l.x0 + l.x1) / 2;
    const nEnd: P2 = [cx, l.zn], sEnd: P2 = [cx, l.zs];
    b.edge('backLane', [sEnd, nEnd], backSpeed);
    b.edge('backLane', [nEnd, sEnd], backSpeed);
    for (const [end, s] of [[nEnd, -1], [sEnd, 1]] as const) {
      // The lane meets a cross street where it reaches that street's sidewalk.
      const g = south.find((h) => Math.abs(Math.abs(end[1] - h.z) - (roadAt(h, 'ew').H + sidewalkEdge)) < 0.5 && Math.sign(end[1] - h.z) === -s);
      const node = b.node(end);
      if (!g) {
        // Not at a street: either cut short by land held for something else (the strip mall), or at the town's edge,
        // where the two-way lane both brings traffic in and takes it out.
        const reserved = south.some((h) => (h.local.reserved ?? []).some((r) => cx > r.x0 && cx < r.x1 && Math.min(Math.abs(end[1] - (r.z0 + h.z)), Math.abs(end[1] - (r.z1 + h.z))) < 0.5));
        node.end = reserved ? 'deadEnd' : 'townEdge';
        continue;
      }
      // Side of the cross street the lane is on (+1 south of it), its near and far lanes.
      const side = Math.sign(end[1] - g.z) as 1 | -1;
      const ew = roadAt(g, 'ew');
      const nearDir: P2 = [side, 0], farDir: P2 = [-side, 0];
      const nearZ = g.z + side * ew.lanes[ew.lanes.length - 1]!, farZ = g.z - side * ew.lanes[0]!;
      const out: P2 = [0, -side], into: P2 = [0, side];
      const nearFoot = lineAt([cx, nearZ], nearDir), farFoot = lineAt([cx, farZ], farDir);
      if (nearFoot) {
        const j = join(nearFoot, plan.join);
        if (j) b.edge('mouth', curve(end, out, j, nearDir), stubSpeed);
        const k = join(nearFoot, -plan.join);
        if (k) b.edge('mouth', curve(k, nearDir, end, into), stubSpeed);
      }
      if (farFoot) {
        const j = join(farFoot, plan.join);
        if (j) b.edge('mouth', curve(end, out, j, farDir), stubSpeed);
        const k = join(farFoot, -plan.join);
        if (k) b.edge('mouth', curve(k, farDir, end, into), stubSpeed);
      }
    }
  }

  // --- Driveways: from a point on the driveway level with the house front, out into the street both ways, and in.
  for (const { lot, g } of townLots(grid)) {
    if (!lot.driveway) continue;
    const alongMain = lot.faces === 'east' || lot.faces === 'west';
    const rd: RoadName = alongMain ? 'ns' : 'ew';
    // n: from the road toward the lot.
    const n: P2 = lot.faces === 'west' ? [1, 0] : lot.faces === 'east' ? [-1, 0] : lot.faces === 'north' ? [0, 1] : [0, -1];
    const a = (lot.driveway.from + lot.driveway.to) / 2 + (alongMain ? g.z : 0);
    const front = lot.faces === 'west' ? lot.x0 : lot.faces === 'east' ? lot.x1 : lot.faces === 'north' ? lot.z0 : lot.z1;
    const inner: P2 = alongMain ? [front + n[0] * plan.driveDepth, a] : [a, front + n[1] * plan.driveDepth];
    const ra = roadAt(g, rd);
    const near = keepingRight(n), far = mul(near, -1);
    const centre: P2 = alongMain ? [0, a] : [a, g.z];
    const nearFoot = lineAt(add(centre, mul(n, ra.lanes[ra.lanes.length - 1]!)), near);
    const farFoot = lineAt(add(centre, mul(n, -ra.lanes[0]!)), far);
    const toRoad = mul(n, -1);
    const node = b.node(inner);
    node.end = 'driveway';
    if (nearFoot) {
      const j = join(nearFoot, plan.join); if (j) b.edge('driveway', curve(inner, toRoad, j, near), stubSpeed);
      const k = join(nearFoot, -plan.join); if (k) b.edge('driveway', curve(k, near, inner, n), stubSpeed);
    }
    if (farFoot) {
      const j = join(farFoot, plan.join); if (j) b.edge('driveway', curve(inner, toRoad, j, far), stubSpeed);
      const k = join(farFoot, -plan.join); if (k) b.edge('driveway', curve(k, far, inner, n), stubSpeed);
    }
  }

  // --- Parking spaces, taken or free (R6 stage (c2)): out into the lane ahead, and in from the lane behind.
  for (const space of townParkingSpaces(grid)) {
    const f: P2 = [Math.sin(space.heading), -Math.cos(space.heading)];
    const c: P2 = [space.x, space.z];
    const foot = nearestLine(c, f, 5);
    // Both ways in and out must fit on the lane (not the case right at the end of a street).
    if (!foot || foot.s - plan.parkingJoin < 0.5 || foot.s + plan.parkingJoin > foot.line.length - 0.5) continue;
    b.node(c).end = 'parking';
    b.edge('parking', curve(c, f, join(foot, plan.parkingJoin)!, f), stubSpeed, { space: space.index });
    b.edge('parking', curve(join(foot, -plan.parkingJoin)!, f, c, f), stubSpeed, { space: space.index });
  }

  // --- Cut every street lane into edges at the joins and the school zone's ends.
  for (const line of lines) {
    const cuts = [0, ...line.cuts.filter((s) => s > 1e-6 && s < line.length - 1e-6), line.length].sort((x, y) => x - y);
    const unique = cuts.filter((s, i) => i === 0 || s - cuts[i - 1]! > 1e-4);
    for (let i = 1; i < unique.length; i++) {
      const p0 = at(line, unique[i - 1]!), p1 = at(line, unique[i]!);
      const e = b.edge('lane', [p0, p1], limit, { road: line.road, intersection: line.intersection });
      e.schoolZone = line.road === 'ns' && inZone((p0[1] + p1[1]) / 2);
    }
    if (line.startEnd) b.node(at(line, 0)).end = 'source';
    if (line.endEnd) b.node(at(line, line.length)).end = 'sink';
  }

  const ped = buildPedGraph(grid);
  return { nodes: b.nodes, edges: b.edges, conflicts, ped, pedConflicts: pedConflicts(ped.edges, b.edges), schoolSpeed: zone.limitKmh / 3.6 };
}

// --- People ------------------------------------------------------------------------------------------------------------

function buildPedGraph(grid: Grid): { nodes: PedNode[]; edges: PedEdge[] } {
  const nodes: PedNode[] = [];
  const edges: PedEdge[] = [];
  const byKey = new Map<string, number>();
  const node = (p: P2, kind: PedNode['kind'] = 'sidewalk'): number => {
    const key = `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
    let id = byKey.get(key);
    if (id === undefined) { id = nodes.length; byKey.set(key, id); nodes.push({ id, x: p[0], z: p[1], kind }); }
    else if (kind !== 'sidewalk') nodes[id]!.kind = kind;
    return id;
  };
  const edge = (kind: PedEdgeKind, points: P2[], extra: Partial<PedEdge> = {}): void => {
    if (polylineLength(points) < 1e-3) return;
    edges.push({ id: edges.length, kind, from: node(points[0]!), to: node(points[points.length - 1]!), points, length: polylineLength(points), ...extra });
  };
  const road = grid.road, r = road.cornerRadius, extent = grid.lotPlan.extent;
  const inset = road.curb.top + road.boulevard + road.sidewalk / 2;   // curb face to the sidewalk's middle
  const ra = r - inset;                                              // the sidewalk's curve round each corner

  // Sidewalk lines, with the stretches across driveways and lane mouths marked on them.
  interface Walk { a: P2; b: P2; crossings: Array<[number, number]> }
  const walks: Walk[] = [];
  const W = (g: GridIntersection, rd: RoadName): number => halfWidthOf(g.local, rd) + inset;

  const south = grid.intersections;
  // Along the main street, each side: from corner to corner, and out to the ends of the town.
  for (const sx of [-1, 1] as const) {
    const x = sx * (road.halfWidth + inset);
    const ends: number[] = [south[0]!.z + extent];
    for (const g of south) {
      const c = halfWidthOf(g.local, 'ew') + r;
      ends.push(g.z + c, g.z - c);
    }
    ends.push(south[south.length - 1]!.z - extent);
    for (let i = 0; i < ends.length; i += 2) walks.push({ a: [x, ends[i]!], b: [x, ends[i + 1]!], crossings: [] });
  }
  // Along each cross street, each side, from the corner out to the end of the street.
  for (const g of south) {
    const c = road.halfWidth + r;
    for (const sz of [-1, 1] as const) {
      const z = g.z + sz * W(g, 'ew');
      walks.push({ a: [-c, z], b: [-extent, z], crossings: [] }, { a: [c, z], b: [extent, z], crossings: [] });
    }
  }
  /** Mark where a driveway or lane mouth, centred at p and `width` wide, crosses a sidewalk. */
  const markCrossing = (p: P2, width: number): void => {
    for (const w of walks) {
      const d = sub(w.b, w.a), L = len(d), u = mul(d, 1 / L);
      const s = dot(sub(p, w.a), u);
      if (s < 0 || s > L) continue;
      if (Math.abs(dot(sub(p, w.a), right(u))) > 0.5) continue;
      w.crossings.push([Math.max(0, s - width / 2), Math.min(L, s + width / 2)]);
    }
  };
  for (const { lot, g } of townLots(grid)) {
    if (!lot.driveway) continue;
    const alongMain = lot.faces === 'east' || lot.faces === 'west';
    const a = (lot.driveway.from + lot.driveway.to) / 2 + (alongMain ? g.z : 0);
    const width = lot.driveway.to - lot.driveway.from;
    const p: P2 = alongMain ? [(lot.faces === 'west' ? 1 : -1) * (road.halfWidth + inset), a] : [a, g.z + (lot.faces === 'north' ? 1 : -1) * W(g, 'ew')];
    markCrossing(p, width);
  }
  for (const g of south) {
    for (const l of g.local.lanes) {
      const cx = (l.x0 + l.x1) / 2;
      for (const sz of [-1, 1] as const) {
        const edgeZ = sz < 0 ? l.z1 : l.z0;   // the lane's end nearest the cross street, on each side
        if (Math.abs(Math.abs(edgeZ) - (halfWidthOf(g.local, 'ew') + inset + road.sidewalk / 2)) < 0.5 && Math.sign(edgeZ) === sz) {
          markCrossing([cx, g.z + sz * W(g, 'ew')], l.x1 - l.x0);
        }
      }
    }
  }
  for (const w of walks) {
    const d = sub(w.b, w.a), L = len(d), u = mul(d, 1 / L);
    const cuts = w.crossings.sort((p, q) => p[0] - q[0]);
    let s = 0;
    for (const [c0, c1] of cuts) {
      if (c0 > s) edge('sidewalk', [add(w.a, mul(u, s)), add(w.a, mul(u, c0))]);
      edge('driveway', [add(w.a, mul(u, Math.max(s, c0))), add(w.a, mul(u, c1))]);
      s = Math.max(s, c1);
    }
    if (s < L) edge('sidewalk', [add(w.a, mul(u, s)), w.b]);
  }

  // Corners: the sidewalk's curve, with a waiting spot where each crosswalk meets it; crosswalks between them.
  for (const g of south) {
    const ns = roadAt(g, 'ns'), ew = roadAt(g, 'ew');
    const wait = new Map<string, P2>();
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const cc: P2 = [sx * (ns.H + r), g.z + sz * (ew.H + r)];
        const arc = (th: number): P2 => [cc[0] - sx * ra * Math.cos(th), cc[1] - sz * ra * Math.sin(th)];
        // Where the crosswalk across the north-south road (at its middle, along z) and the one across the east-west
        // road meet this curve.
        const clampTh = (v: number): number => Math.asin(Math.max(0, Math.min(1, v)));
        const thNs = clampTh((ew.H + r - ns.crosswalkMid) / ra);
        const thEw = Math.acos(Math.max(0, Math.min(1, (ns.H + r - ew.crosswalkMid) / ra)));
        const stops = [0, thNs, thEw, Math.PI / 2].sort((p, q) => p - q);
        for (let i = 1; i < stops.length; i++) {
          const t0 = stops[i - 1]!, t1 = stops[i]!;
          if (t1 - t0 < 1e-6) continue;
          const pts: P2[] = [];
          const n = Math.max(2, Math.ceil((t1 - t0) / 0.15));
          for (let k = 0; k <= n; k++) pts.push(arc(t0 + ((t1 - t0) * k) / n));
          edge('corner', pts, { intersection: g.id });
        }
        node(arc(thNs), 'wait');
        node(arc(thEw), 'wait');
        wait.set(`ns${sx}${sz}`, arc(thNs));
        wait.set(`ew${sx}${sz}`, arc(thEw));
      }
    }
    for (const sz of [-1, 1] as const) edge('crosswalk', [wait.get(`ns-1${sz}`)!, wait.get(`ns1${sz}`)!], { intersection: g.id, marked: ns.marked });
    for (const sx of [-1, 1] as const) edge('crosswalk', [wait.get(`ew${sx}-1`)!, wait.get(`ew${sx}1`)!], { intersection: g.id, marked: ew.marked });
  }
  for (const e of edges) {
    for (const id of [e.from, e.to]) {
      const n = nodes[id]!;
      if (Math.abs(n.x) >= extent - 1e-6 || n.z >= south[0]!.z + extent - 1e-6 || n.z <= south[south.length - 1]!.z - extent + 1e-6) n.kind = 'end';
    }
  }
  return { nodes, edges };
}

/** Where people's crossings (crosswalks, driveways, lane mouths) meet vehicle paths. */
function pedConflicts(ped: PedEdge[], lanes: LaneEdge[]): PedConflict[] {
  const out: PedConflict[] = [];
  const laneBoxes = lanes.map((e) => bbox(e.points));
  for (const p of ped) {
    if (p.kind !== 'crosswalk' && p.kind !== 'driveway') continue;
    const pb = bbox(p.points);
    lanes.forEach((e, i) => {
      if (!boxesMeet(pb, laneBoxes[i]!)) return;
      for (const hit of crossings(p.points, e.points)) out.push({ ped: p.id, lane: e.id, x: hit.x, z: hit.z, sPed: hit.sp, sLane: hit.sq });
    });
  }
  return out;
}
