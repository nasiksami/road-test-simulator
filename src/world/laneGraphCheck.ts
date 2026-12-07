import { townCurbClearance } from './grid';
import { APPROACHES, crossings, roadAt, type LaneGraph } from './laneGraph';
import { distToSegment, signFacing, type P2 } from './sight';
import type { Grid } from './types';

/* What must hold of a lane graph (R6 stage (a)). Returns every problem found, as sentences; none means it is sound.
   Kept beside the graph rather than inside the tests, so a later change of the world data can be checked the same
   way (and the tests can show the check catches a broken graph). */

const FACING: Record<string, P2> = { south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0] };

export function laneGraphProblems(grid: Grid, graph: LaneGraph): string[] {
  const out: string[] = [];
  const nodes = graph.nodes, edges = graph.edges;
  const outs = new Map<number, number[]>(), ins = new Map<number, number[]>();
  for (const e of edges) {
    outs.set(e.from, [...(outs.get(e.from) ?? []), e.to]);
    ins.set(e.to, [...(ins.get(e.to) ?? []), e.from]);
  }

  // --- Connected: no dead ends but the town's edges and land held for something else; every node can be reached
  // from where traffic comes in, and leads to where it goes out.
  for (const n of nodes) {
    if (!outs.get(n.id) && n.end !== 'sink') out.push(`node ${n.id} at ${n.x.toFixed(1)}, ${n.z.toFixed(1)} has no way out`);
    if (!ins.get(n.id) && n.end !== 'source') out.push(`node ${n.id} at ${n.x.toFixed(1)}, ${n.z.toFixed(1)} has no way in`);
    if (n.end === 'deadEnd' && (!outs.get(n.id) || !ins.get(n.id))) out.push(`dead end ${n.id} cannot be turned round in`);
  }
  const reach = (starts: number[], next: Map<number, number[]>): Set<number> => {
    const seen = new Set(starts), todo = [...starts];
    while (todo.length) for (const m of next.get(todo.pop()!) ?? []) if (!seen.has(m)) { seen.add(m); todo.push(m); }
    return seen;
  };
  const fromIn = reach(nodes.filter((n) => n.end === 'source' || n.end === 'townEdge').map((n) => n.id), outs);
  const toOut = reach(nodes.filter((n) => n.end === 'sink' || n.end === 'townEdge').map((n) => n.id), ins);
  for (const n of nodes) {
    if (!fromIn.has(n.id)) out.push(`node ${n.id} at ${n.x.toFixed(1)}, ${n.z.toFixed(1)} cannot be reached from the town's entries`);
    if (!toOut.has(n.id)) out.push(`node ${n.id} at ${n.x.toFixed(1)}, ${n.z.toFixed(1)} cannot reach the town's exits`);
  }

  // --- Turning paths stay inside the curbs, with half a car's width to spare.
  const half = grid.vehicle.width / 2;
  for (const e of edges) {
    if (e.kind !== 'turn') continue;
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1]!, b = e.points[i]!;
      for (let t = 0; t <= 1; t += 0.25) {
        const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
        const c = townCurbClearance(grid, x, z);
        if (c < half) { out.push(`${e.turn} turn ${e.id} at ${e.intersection} passes ${c.toFixed(2)} m from the curb at ${x.toFixed(1)}, ${z.toFixed(1)}`); i = e.points.length; break; }
      }
    }
  }

  // --- Stop lines: each stop hold has its intersection's stop sign beside it, on the right of the approach, facing the
  // traffic; and every stop sign has a stop line on its approach.
  for (const g of grid.intersections) {
    const C: P2 = [0, g.z];
    const signs = g.signs.filter((s) => s.kind === 'stop').map((s) => ({ ...s, z: s.z + g.z }));
    const used = new Set<number>();
    for (const ap of APPROACHES) {
      const rd = roadAt(g, ap.road);
      const rightOf: P2 = [-ap.d[1], ap.d[0]];
      const holds = rd.lanes.map((o) => nodes.find((n) => Math.hypot(n.x - (C[0] - ap.d[0] * rd.entry + rightOf[0] * o), n.z - (C[1] - ap.d[1] * rd.entry + rightOf[1] * o)) < 1e-3));
      const stopHere = holds.some((n) => n?.holds.some((h) => h.kind === 'stop' && h.intersection === g.id));
      const sign = signs.findIndex((s) => {
        const f = FACING[signFacing(s)]!;
        if (f[0] !== -ap.d[0] || f[1] !== -ap.d[1]) return false;
        const along = (s.x - C[0]) * -ap.d[0] + (s.z - C[1]) * -ap.d[1];
        const lateral = (s.x - C[0]) * rightOf[0] + (s.z - C[1]) * rightOf[1];
        return along >= rd.entry - 1 && along <= rd.entry + 4 && lateral >= rd.H && lateral <= rd.H + 5;
      });
      if (sign >= 0) used.add(sign);
      if (stopHere && sign < 0) out.push(`${g.id} ${ap.name}: a stop line with no stop sign on its approach`);
      if (!stopHere && sign >= 0) out.push(`${g.id} ${ap.name}: a stop sign with no stop line`);
      if (holds.some((n) => !n)) out.push(`${g.id} ${ap.name}: an approach lane does not end at its stop line or crosswalk`);
    }
    signs.forEach((s, i) => { if (!used.has(i)) out.push(`${g.id}: the stop sign at ${s.x}, ${s.z.toFixed(1)} stands on no approach`); });
  }

  // --- Conflicts: every two turning paths of one intersection that cross (found here by distance, not by the
  // graph's own method) are listed.
  const listed = new Set(graph.conflicts.map((c) => `${Math.min(c.a, c.b)}-${Math.max(c.a, c.b)}`));
  for (const g of grid.intersections) {
    const turns = edges.filter((e) => e.kind === 'turn' && e.intersection === g.id);
    for (let i = 0; i < turns.length; i++) {
      for (let j = i + 1; j < turns.length; j++) {
        const a = turns[i]!, b = turns[j]!;
        if (a.from === b.from) continue;
        let meet = a.to === b.to;
        for (let k = 0; !meet && k < a.points.length; k++) {
          for (let m = 1; m < b.points.length; m++) if (distToSegment(a.points[k]![0], a.points[k]![1], b.points[m - 1]!, b.points[m]!) < 0.05) { meet = true; break; }
        }
        meet ||= crossings(a.points, b.points).length > 0;
        if (meet && !listed.has(`${a.id}-${b.id}`)) out.push(`${g.id}: ${a.turn} ${a.id} and ${b.turn} ${b.id} cross with no conflict point`);
      }
    }
  }

  // --- Every crosswalk meets the paths of the lanes it crosses.
  for (const p of graph.ped.edges) {
    if (p.kind !== 'crosswalk') continue;
    const hits = graph.pedConflicts.filter((c) => c.ped === p.id);
    if (hits.length < 2) out.push(`crosswalk ${p.id} at ${p.intersection} meets ${hits.length} vehicle paths`);
  }
  return out;
}
