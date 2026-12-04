import { describe, expect, it } from 'vitest';
import town from '../src/world/phase0-intersection.json';
import { phase0World as G } from '../src/world';
import { buildGrid, townLots } from '../src/world/grid';
import { buildLaneGraph, type LaneGraph } from '../src/world/laneGraph';
import { laneGraphProblems } from '../src/world/laneGraphCheck';
import type { TownFile } from '../src/world/types';

/* R6 stage (a): the lane graph the traffic and pedestrians of stage (c) will follow, built from the town data. */

const graph = buildLaneGraph(G);
const turnsAt = (id: string) => graph.edges.filter((e) => e.kind === 'turn' && e.intersection === id);
const clone = (g: LaneGraph): LaneGraph => structuredClone(g);

describe('the lane graph', () => {
  it('is sound: connected, turns inside the curbs, stop lines at the signs, every crossing a conflict point', () => {
    expect(laneGraphProblems(G, graph)).toEqual([]);
  });

  it('is deterministic', () => {
    expect(buildLaneGraph(G)).toEqual(graph);
  });

  it('turns every way from every approach: three each from a one-lane street, straight and one turn from each lane of the collector', () => {
    expect(turnsAt('prairie').length).toBe(12);
    expect(turnsAt('aspen').length).toBe(12);
    expect(turnsAt('harvest').length).toBe(2 * 3 + 2 * 4);
    for (const id of ['prairie', 'aspen', 'harvest']) {
      for (const turn of ['straight', 'right', 'left'] as const) expect(turnsAt(id).filter((e) => e.turn === turn).length, `${id} ${turn}`).toBeGreaterThanOrEqual(4);
    }
  });

  it('holds traffic where the intersection says: stop lines only on WILLOW at PRAIRIE, on all four approaches at the all-way stops, a crosswalk on every approach', () => {
    const holds = (id: string, kind: string) => graph.nodes.filter((n) => n.holds.some((h) => h.intersection === id && h.kind === kind));
    expect(holds('prairie', 'stop').map((n) => Math.abs(n.x) < 3)).toEqual([true, true]);   // the two WILLOW approaches
    expect(holds('aspen', 'stop').length).toBe(4);
    expect(holds('harvest', 'stop').length).toBe(2 + 4);   // the collector's two lanes each way
    for (const id of ['prairie', 'aspen', 'harvest']) expect(holds(id, 'crosswalk').length, id).toBe(holds(id, 'stop').length + (id === 'prairie' ? 2 : 0));
    // Marked crosswalks: WILLOW at PRAIRIE, both roads at HARVEST, none at ASPEN.
    const marked = (id: string) => graph.ped.edges.filter((e) => e.kind === 'crosswalk' && e.intersection === id).map((e) => e.marked);
    expect(marked('prairie').filter(Boolean).length).toBe(2);
    expect(marked('aspen').filter(Boolean).length).toBe(0);
    expect(marked('harvest').filter(Boolean).length).toBe(4);
  });

  it('finds the conflicts: paths crossing in the box and paths merging into one exit lane', () => {
    for (const id of ['prairie', 'aspen', 'harvest']) {
      const ids = new Set(turnsAt(id).map((e) => e.id));
      const mine = graph.conflicts.filter((c) => ids.has(c.a));
      expect(mine.filter((c) => c.kind === 'cross').length, id).toBeGreaterThan(10);
      expect(mine.filter((c) => c.kind === 'merge').length, id).toBeGreaterThanOrEqual(4);
    }
  });

  it('sets speeds: the limit on the street, slower round corners (a right tighter than a left), the school zone flagged', () => {
    const limit = G.speedLimitKmh / 3.6;
    for (const e of graph.edges.filter((x) => x.kind === 'lane')) expect(e.speed).toBe(limit);
    const turns = graph.edges.filter((e) => e.kind === 'turn' && e.turn !== 'straight');
    for (const e of turns) { expect(e.speed).toBeLessThan(limit); expect(e.speed).toBeGreaterThan(2); }
    const avg = (t: string) => { const xs = turns.filter((e) => e.turn === t); return xs.reduce((s, e) => s + e.speed, 0) / xs.length; };
    expect(avg('right')).toBeLessThan(avg('left'));
    const zone = graph.edges.filter((e) => e.schoolZone);
    expect(zone.length).toBeGreaterThanOrEqual(2);
    for (const e of zone) for (const [, z] of e.points) expect(z <= G.schoolZone.startZ + 1e-6 && z >= G.schoolZone.endZ - 1e-6).toBe(true);
    expect(graph.schoolSpeed).toBeCloseTo(30 / 3.6, 9);
  });

  it('joins every driveway, parking space and back lane to the street, and leaves only the held strip-mall corner as a dead end', () => {
    const driveways = townLots(G).filter(({ lot }) => lot.driveway).length;
    expect(graph.nodes.filter((n) => n.end === 'driveway').length).toBe(driveways);
    // Four ways in and out of each (right and left, out and in); two where the street ends within a join's length,
    // at the town's edge, 300 m out.
    const stubs = new Map<number, number>();
    for (const e of graph.edges) if (e.kind === 'driveway') for (const id of [e.from, e.to]) if (graph.nodes[id]!.end === 'driveway') stubs.set(id, (stubs.get(id) ?? 0) + 1);
    const atEnd = (n: { x: number; z: number }) => Math.abs(n.x) > 300 - G.trafficPlan.join - 0.5 || n.z > 300 - G.trafficPlan.join - 0.5 || n.z < -740 + G.trafficPlan.join + 0.5;
    for (const n of graph.nodes.filter((x) => x.end === 'driveway')) expect(stubs.get(n.id), `driveway at ${n.x.toFixed(1)}, ${n.z.toFixed(1)}`).toBe(atEnd(n) ? 2 : 4);
    expect(graph.nodes.filter((n) => n.end === 'parking').length).toBeGreaterThan(100);
    expect(graph.edges.filter((e) => e.kind === 'mouth').length).toBeGreaterThanOrEqual(4 * 4);
    const dead = graph.nodes.filter((n) => n.end === 'deadEnd');
    expect(dead.length).toBe(1);
    expect(dead[0]!.z).toBeCloseTo(-440 - 56.45, 6);   // the back lane north of HARVEST, at the strip mall's corner
  });

  it('gives people one connected network of sidewalks, corners and crosswalks, crossing driveways where cars cross them', () => {
    const ped = graph.ped;
    const next = new Map<number, number[]>();
    for (const e of ped.edges) { next.set(e.from, [...(next.get(e.from) ?? []), e.to]); next.set(e.to, [...(next.get(e.to) ?? []), e.from]); }
    const seen = new Set([0]), todo = [0];
    while (todo.length) for (const m of next.get(todo.pop()!) ?? []) if (!seen.has(m)) { seen.add(m); todo.push(m); }
    expect(seen.size).toBe(ped.nodes.length);
    expect(ped.edges.filter((e) => e.kind === 'crosswalk').length).toBe(12);
    expect(ped.nodes.filter((n) => n.kind === 'wait').length).toBe(3 * 8);
    // A car leaving a driveway crosses the sidewalk: each driveway's stubs meet a driveway crossing.
    const drivewayPed = new Set(ped.edges.filter((e) => e.kind === 'driveway').map((e) => e.id));
    const stubIds = new Set(graph.edges.filter((e) => e.kind === 'driveway').map((e) => e.id));
    const met = new Set(graph.pedConflicts.filter((c) => drivewayPed.has(c.ped) && stubIds.has(c.lane)).map((c) => c.lane));
    expect(met.size / stubIds.size).toBeGreaterThan(0.95);
  });
});

describe('the lane graph check catches a broken graph', () => {
  it('a stop sign moved to the wrong side of the road', () => {
    const file = structuredClone(town) as unknown as TownFile;
    const aspen = file.intersections.find((i) => i.id === 'aspen')!;
    const sign = aspen.signs.find((s) => s.kind === 'stop' && s.faceSouth)!;
    sign.x = -sign.x;
    const grid = buildGrid(file);
    const problems = laneGraphProblems(grid, buildLaneGraph(grid));
    expect(problems).toContain('aspen fromSouth: a stop line with no stop sign on its approach');
  });

  it('a turn cut across the corner', () => {
    const g = clone(graph);
    const right = g.edges.find((e) => e.kind === 'turn' && e.turn === 'right' && e.intersection === 'aspen')!;
    const mid = right.points[Math.floor(right.points.length / 2)]!;
    mid[0] += Math.sign(mid[0]) * 8; mid[1] += Math.sign(mid[1] - -220) * 8;
    expect(laneGraphProblems(G, g).some((p) => p.includes(`right turn ${right.id} at aspen passes`))).toBe(true);
  });

  it('a missing piece of lane (a dead end)', () => {
    const g = clone(graph);
    const i = g.edges.findIndex((e) => e.kind === 'lane' && e.road === 'ns' && e.intersection === 'aspen');
    g.edges.splice(i, 1);
    expect(laneGraphProblems(G, g).some((p) => p.includes('has no way'))).toBe(true);
  });

  it('a crossing with no conflict point', () => {
    const g = clone(graph);
    g.conflicts = g.conflicts.filter((c) => c.kind !== 'cross' || g.edges[c.a]!.intersection !== 'harvest');
    expect(laneGraphProblems(G, g).some((p) => p.startsWith('harvest:') && p.includes('no conflict point'))).toBe(true);
  });
});
