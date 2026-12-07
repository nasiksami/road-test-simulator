import { buildLaneGraph, type LaneEdge, type LaneGraph, type LaneNode, type Turn } from '../world/laneGraph';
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

export function buildTrafficMap(graph: LaneGraph, spaces: ParkingSpace[] = []): TrafficMap {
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
      entries.set(e.from, { node, intersection: e.intersection, stops: node.holds.some((h) => h.kind === 'stop'), dx: (b[0] - a[0]) / l, dz: (b[1] - a[1]) / l });
    }
  }

  const conflicts = new Map<number, Set<number>>();
  const boxes = new Map<string, Box>();
  for (const [id, turns] of turnsAt) {
    const pts = turns.map((t) => samples(t, 0.5));
    for (const t of turns) conflicts.set(t.id, new Set());
    for (let i = 0; i < turns.length; i++) {
      for (let j = i + 1; j < turns.length; j++) {
        const a = turns[i]!, b = turns[j]!;
        if (a.from === b.from) continue;   // the same approach lane: one queue, the cars follow each other
        let near = a.to === b.to;
        for (const p of pts[i]!) {
          if (near) break;
          for (const q of pts[j]!) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < CONFLICT_CLEARANCE) { near = true; break; }
        }
        if (near) { conflicts.get(a.id)!.add(b.id); conflicts.get(b.id)!.add(a.id); }
      }
    }
    // The box: the rectangle the intersection's entries enclose.
    const nodes = [...new Set(turns.map((t) => t.from))].map((n) => graph.nodes[n]!);
    const cx = nodes.reduce((s, n) => s + n.x, 0) / nodes.length, cz = nodes.reduce((s, n) => s + n.z, 0) / nodes.length;
    boxes.set(id, { id, x: cx, z: cz, hx: Math.max(...nodes.map((n) => Math.abs(n.x - cx))), hz: Math.max(...nodes.map((n) => Math.abs(n.z - cz))) });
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
  return { graph, cum, out, sources: graph.nodes.filter((n) => n.end === 'source'), entries, conflicts, boxes, spaces, spaceOut, spaceIn, inFrom };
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
