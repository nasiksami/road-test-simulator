import { buildLaneGraph, type LaneChange, type LaneEdge, type LaneGraph, type LaneNode, type Turn } from '../world/laneGraph';
import type { P2 } from '../world/sight';
import type { LocalTraffic } from './streetTraffic';
import { townParkingSpaces, type ParkingSpace } from '../world/parking';
import type { Grid } from '../world/types';

/* What the traffic AI (R6 stage (c1)) needs from the lane graph, worked out once per world and shared by every sim
   made from it. Pure: no Three.js, no DOM.

   The AI drives the street lanes and the turning paths through the intersections, and (stage (c2)) the parking stubs
   into and out of the parking spaces. Back lanes and driveways are not driven yet. */

/** Two turning paths closer than this anywhere (m) cannot both be used at once: two cars side by side need about
    1.8 m each, so paths 2.4 m apart would scrape. The lane graph's own conflicts are exact crossings only. */
const CONFLICT_CLEARANCE = 2.6;

export interface EntryInfo {
  /** The node at the end of an approach: its stop line, or the crosswalk's outer edge where traffic does not stop. */
  node: LaneNode;
  intersection: string;
  stops: boolean;
  /** Faces a yield sign: goes without stopping, but after everyone who faces neither a yield nor a stop. */
  gives: boolean;
  /** False where the control is a stand-in (a signal driven as an all-way stop until the lights exist): the player
      is not marked for stopping or right of way there. */
  scored: boolean;
  /** Unit travel direction into the intersection. */
  dx: number;
  dz: number;
}

export interface Box {
  id: string;
  x: number;
  z: number;
  /** Half extents of the intersection between its entries (m). */
  hx: number;
  hz: number;
  /** Street worlds: the junction's own outline (the convex hull of its turning paths), since a skewed junction is
      not a rectangle. Counter-clockwise on the map (x east, z south). */
  hull?: P2[];
}

export interface TrafficMap {
  graph: LaneGraph;
  /** Per edge: cumulative length at each point (first 0, last the edge's length). */
  cum: Float64Array[];
  /** Per node: the street-lane and turning-path edges leaving it. */
  out: LaneEdge[][];
  /** Nodes where cars come into the town. */
  sources: LaneNode[];
  /** Entry info by node id, for nodes at the end of an approach. */
  entries: Map<number, EntryInfo>;
  /** For each turning path, the turning paths of the same intersection it may not share the box with. */
  conflicts: Map<number, Set<number>>;
  boxes: Map<string, Box>;
  /** Parking spaces (`townParkingSpaces`), and for each one its way out into the lane and its way in from it (edge
      ids; a space at the very end of a street has neither). */
  spaces: ParkingSpace[];
  spaceOut: Map<number, LaneEdge>;
  spaceIn: Map<number, LaneEdge>;
  /** Ways into a space, by the lane node they leave from. */
  inFrom: Map<number, LaneEdge[]>;
  /** Street worlds: the lane changes out of each lane edge, the lanes of each street and direction (`street:dir:lane`,
      their pieces in driving order) and each lane edge's place in its own list. */
  changes: Map<number, LaneChange[]>;
  laneRuns: Map<string, number[]>;
  runOf: Map<number, number>;
  /** Street worlds: where cars may come in near the player, and what hides them (streetTraffic.ts). */
  local?: LocalTraffic;
}

const cache = new WeakMap<Grid, TrafficMap>();

/** The AI's view of the town, built on first use and cached per world. */
export function trafficMapFor(world: Grid): TrafficMap {
  let map = cache.get(world);
  if (!map) {
    map = buildTrafficMap(buildLaneGraph(world), townParkingSpaces(world));
    cache.set(world, map);
  }
  return map;
}

/** Points along a polyline every `step` metres, ends included. */
function samples(e: LaneEdge, step: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 1; i < e.points.length; i++) {
    const a = e.points[i - 1]!, b = e.points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const last = e.points[e.points.length - 1]!;
  out.push([last[0], last[1]]);
  return out;
}

/** The convex hull of some points, counter-clockwise on the map as drawn (x east, z south). */
function hullOf(points: P2[]): P2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: P2, a: P2, b: P2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: P2[]): P2[] => {
    const h: P2[] = [];
    for (const q of list) { while (h.length >= 2 && cross(h[h.length - 2]!, h[h.length - 1]!, q) <= 0) h.pop(); h.push(q); }
    h.pop();
    return h;
  };
  return [...half(p), ...half(p.reverse())];
}

/** Is a point inside a convex outline, or within `margin` metres of it? */
export function insideHull(hull: P2[], x: number, z: number, margin: number): boolean {
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // Distance outside this side (the inside is on the left of a to b).
    if (((b[1] - a[1]) * (x - a[0]) - (b[0] - a[0]) * (z - a[1])) / l > margin) return false;
  }
  return true;
}

export function buildTrafficMap(graph: LaneGraph, spaces: ParkingSpace[] = [], street = false): TrafficMap {
  const cum = graph.edges.map((e) => {
    const c = new Float64Array(e.points.length);
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1]!, b = e.points[i]!;
      c[i] = c[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return c;
  });
  const out: LaneEdge[][] = graph.nodes.map(() => []);
  for (const e of graph.edges) if (e.kind === 'lane' || e.kind === 'turn') out[e.from]!.push(e);

  const entries = new Map<number, EntryInfo>();
  const turnsAt = new Map<string, LaneEdge[]>();
  for (const e of graph.edges) {
    if (e.kind !== 'turn' || !e.intersection) continue;
    const list = turnsAt.get(e.intersection) ?? [];
    list.push(e);
    turnsAt.set(e.intersection, list);
    if (!entries.has(e.from)) {
      const node = graph.nodes[e.from]!;
      const a = e.points[0]!, b = e.points[1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      entries.set(e.from, {
        node, intersection: e.intersection,
        stops: node.holds.some((h) => h.kind === 'stop' || (h.kind === 'signal' && h.standIn === 'allWayStop')),
        gives: node.holds.some((h) => h.kind === 'yield'),
        scored: !node.holds.some((h) => h.standIn !== undefined),
        dx: (b[0] - a[0]) / l, dz: (b[1] - a[1]) / l,
      });
    }
  }

  const conflicts = new Map<number, Set<number>>();
  const boxes = new Map<string, Box>();
  for (const [id, turns] of turnsAt) {
    const pts = turns.map((t) => samples(t, 0.5));
    // Each path's bounds, grown by the clearance: two paths whose bounds are apart cannot be near.
    const bounds = pts.map((list) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of list) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      return [x0 - CONFLICT_CLEARANCE, z0 - CONFLICT_CLEARANCE, x1 + CONFLICT_CLEARANCE, z1 + CONFLICT_CLEARANCE] as const;
    });
    for (const t of turns) conflicts.set(t.id, new Set());
    for (let i = 0; i < turns.length; i++) {
      for (let j = i + 1; j < turns.length; j++) {
        const a = turns[i]!, b = turns[j]!;
        if (a.from === b.from) continue;   // the same approach lane: one queue, the cars follow each other
        let near = a.to === b.to;
        const ba = bounds[i]!, bb = bounds[j]!;
        const apart = ba[0] > bb[2] || bb[0] > ba[2] || ba[1] > bb[3] || bb[1] > ba[3];
        for (const p of pts[i]!) {
          if (near || apart) break;
          if (p[0] < bb[0] || p[0] > bb[2] || p[1] < bb[1] || p[1] > bb[3]) continue;
          for (const q of pts[j]!) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < CONFLICT_CLEARANCE) { near = true; break; }
        }
        if (near) { conflicts.get(a.id)!.add(b.id); conflicts.get(b.id)!.add(a.id); }
      }
    }
    // The box: the rectangle the intersection's entries enclose.
    const nodes = [...new Set(turns.map((t) => t.from))].map((n) => graph.nodes[n]!);
    const cx = nodes.reduce((s, n) => s + n.x, 0) / nodes.length, cz = nodes.reduce((s, n) => s + n.z, 0) / nodes.length;
    if (street) {
      const hull = hullOf(pts.flat());
      const xs = hull.map((p) => p[0]), zs = hull.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
      boxes.set(id, { id, x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, hull });
    } else boxes.set(id, { id, x: cx, z: cz, hx: Math.max(...nodes.map((n) => Math.abs(n.x - cx))), hz: Math.max(...nodes.map((n) => Math.abs(n.z - cz))) });
  }

  const spaceOut = new Map<number, LaneEdge>(), spaceIn = new Map<number, LaneEdge>(), inFrom = new Map<number, LaneEdge[]>();
  for (const e of graph.edges) {
    if (e.kind !== 'parking' || e.space === undefined) continue;
    if (graph.nodes[e.from]!.end === 'parking') spaceOut.set(e.space, e);
    else {
      spaceIn.set(e.space, e);
      const list = inFrom.get(e.from) ?? [];
      list.push(e);
      inFrom.set(e.from, list);
    }
  }
  // Lanes side by side (street worlds): each lane's pieces in driving order, and the changes out of each piece.
  const changes = new Map<number, LaneChange[]>();
  for (const c of graph.laneChanges ?? []) { const list = changes.get(c.from); if (list) list.push(c); else changes.set(c.from, [c]); }
  const laneRuns = new Map<string, number[]>(), runOf = new Map<number, number>();
  if (graph.laneChanges?.length) {
    const byKey = new Map<string, LaneEdge[]>();
    for (const e of graph.edges) {
      if (e.kind !== 'lane' || e.street === undefined) continue;
      const key = `${e.street}:${e.dir}:${e.lane}`;
      const list = byKey.get(key); if (list) list.push(e); else byKey.set(key, [e]);
    }
    for (const [key, list] of byKey) {
      const ends = new Set(list.map((e) => e.to));
      const run: number[] = [];
      let at = list.find((e) => !ends.has(e.from));
      while (at && run.length < list.length) { run.push(at.id); const next = at.to; at = list.find((e) => e.from === next); }
      run.forEach((id, i) => runOf.set(id, i));
      laneRuns.set(key, run);
    }
  }
  return { graph, cum, out, sources: graph.nodes.filter((n) => n.end === 'source'), entries, conflicts, boxes, spaces, spaceOut, spaceIn, inFrom, changes, laneRuns, runOf };
}

/** Where a car is on an edge: position, heading (0 = north, clockwise) and path curvature (1/m, positive = right). */
export interface PathPoint { x: number; z: number; h: number; k: number }

export function pointOn(map: TrafficMap, edgeId: number, s: number): PathPoint {
  const e = map.graph.edges[edgeId]!;
  const c = map.cum[edgeId]!;
  const pts = e.points;
  const n = pts.length;
  let i = 1;
  while (i < n - 1 && c[i]! < s) i++;
  const a = pts[i - 1]!, b = pts[i]!;
  const segLen = c[i]! - c[i - 1]!;
  const f = segLen > 0 ? Math.max(0, Math.min(1, (s - c[i - 1]!) / segLen)) : 0;
  const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f;
  const hSeg = Math.atan2(b[0] - a[0], -(b[1] - a[1]));
  if (n <= 2) return { x, z, h: hSeg, k: 0 };
  // Heading blends from the corner before this segment to the one after it, so a turn swings smoothly, not in steps.
  const hPrev = i >= 2 ? Math.atan2(a[0] - pts[i - 2]![0], -(a[1] - pts[i - 2]![1])) : hSeg;
  const hNext = i <= n - 2 ? Math.atan2(pts[i + 1]![0] - b[0], -(pts[i + 1]![1] - b[1])) : hSeg;
  const wrap = (v: number): number => Math.atan2(Math.sin(v), Math.cos(v));
  const hA = hSeg + wrap(hPrev - hSeg) / 2, hB = hSeg + wrap(hNext - hSeg) / 2;
  const h = wrap(hA + wrap(hB - hA) * f);
  const k = segLen > 0 ? wrap(hB - hA) / segLen : 0;
  return { x, z, h, k };
}

/** Which way a turning edge goes; undefined for a lane. */
export const turnOf = (map: TrafficMap, edgeId: number): Turn | undefined => map.graph.edges[edgeId]!.turn;
