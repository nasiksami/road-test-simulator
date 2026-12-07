import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { minRadius, polylineLength } from '../src/world/laneGraph';
import { buildStreetLaneGraph, laneCounts, laneOffsets, pedConnectivity, roundBends, streetLaneGraphProblems } from '../src/world/streetLaneGraph';
import type { StreetWorld } from '../src/world/streetWorld';

// R8 stage (b): the lane graph and the people network of a street-and-junction world.

const world = JSON.parse(readFileSync(new URL('../src/world/saskatoon.json', import.meta.url), 'utf8')) as StreetWorld;
const graph = buildStreetLaneGraph(world);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const BIG = 'unnamed-secondary-link-x-33rd-street-east-x-3rd-avenue-north-x-warman-road';
const SPADINA = 'unnamed-primary-link-x-25th-street-east-x-spadina-crescent-x-spadina-crescent-east';
const turnsAt = (id: string) => graph.edges.filter((e) => e.kind === 'turn' && e.intersection === id);
const laneInto = (node: number) => graph.edges.find((e) => e.kind === 'lane' && e.to === node)!;
const laneOutOf = (node: number) => graph.edges.find((e) => e.kind === 'lane' && e.from === node)!;

describe('the pieces', () => {
  it('rounds a sharp bend and leaves a straight line alone', () => {
    const corner = roundBends([[0, 0], [0, -50], [50, -50]], 12);
    expect(corner.length).toBeGreaterThan(8);
    expect(minRadius(corner)).toBeGreaterThan(8);
    expect(corner[0]).toEqual([0, 0]);
    expect(corner[corner.length - 1]).toEqual([50, -50]);
    expect(polylineLength(corner)).toBeLessThan(100);
    expect(roundBends([[0, 0], [0, -50], [0.5, -100]], 12)).toHaveLength(3);
  });

  it('puts two-way lanes each side of the centre line and one-way lanes across it', () => {
    const twoWay = world.streets.find((s) => !s.oneway && s.pieces[0]!.lanesFwd === 2 && s.pieces[0]!.lanesBack === 2)!;
    const o = laneOffsets(world, twoWay, twoWay.pieces[0]!, 2, 2);
    expect(o.fwd.every((x) => x > 0 - 1.3) && o.fwd[1]! > o.fwd[0]!).toBe(true);   // forward lanes to the right, outer lane further out
    expect(o.back[1]!).toBeLessThan(o.back[0]!);
    expect(o.fwd[0]! - o.back[0]!).toBeCloseTo(o.laneWidth, 5);
    const oneWay = world.streets.find((s) => s.oneway && s.pieces[0]!.lanesFwd === 2 && s.pieces[0]!.parkingLeft === s.pieces[0]!.parkingRight)!;
    const w = laneOffsets(world, oneWay, oneWay.pieces[0]!, 2, 0);
    expect(w.back).toEqual([]);
    expect(w.fwd[0]! + w.fwd[1]!).toBeCloseTo(0, 5);
    expect(o.laneWidth).toBeGreaterThanOrEqual(world.lanePlan.laneWidthMin);
    expect(o.laneWidth).toBeLessThanOrEqual(world.lanePlan.laneWidthMax);
  });

  it('treats a short loop back to the same junction as a one-lane turning circle', () => {
    const loop = world.streets.find((s) => s.id === 'king-crescent-05')!;
    const c = laneCounts(world, loop);
    expect(c.circle).toBe(true);
    expect(c.fwd + c.back).toBe(1);
    expect(laneCounts(world, world.streets.find((s) => s.id === '2nd-avenue-north-12')!)).toEqual({ fwd: 2, back: 2, circle: false });
  });
});

describe('the Saskatoon lane graph', () => {
  it('passes every check', () => {
    expect(streetLaneGraphProblems(world, graph)).toEqual([]);
  });

  it('is the same every time it is built', () => {
    const again = buildStreetLaneGraph(world);
    expect(JSON.stringify(again.edges)).toBe(JSON.stringify(graph.edges));
    expect(JSON.stringify(again.ped)).toBe(JSON.stringify(graph.ped));
  });

  it('one-way streets carry lanes one way only, and every lane runs on the right', () => {
    for (const s of world.streets) {
      const mine = graph.edges.filter((e) => e.kind === 'lane' && e.street === s.id);
      expect(mine.length, s.id).toBeGreaterThan(0);
      if (s.oneway) expect(mine.every((e) => e.dir === 1), s.id).toBe(true);
    }
    // A two-way street: at its middle the forward lane lies to the right of the backward lane.
    const s = world.streets.find((x) => x.id === '9th-avenue-north-04')!;
    const f = graph.edges.find((e) => e.street === s.id && e.dir === 1)!, b = graph.edges.find((e) => e.street === s.id && e.dir === -1)!;
    const d = [f.points[1]![0] - f.points[0]![0], f.points[1]![1] - f.points[0]![1]] as const;
    const across = [b.points[b.points.length - 1]![0] - f.points[0]![0], b.points[b.points.length - 1]![1] - f.points[0]![1]] as const;
    // Right of travel is (-dz, dx); the oncoming lane must be on the left.
    expect(across[0] * -d[1] + across[1] * d[0]).toBeLessThan(0);
  });

  it('every movement the map allows has a path, and no banned turn has one', () => {
    let banned = 0;
    for (const j of world.junctions) {
      const made = new Set(turnsAt(j.id).map((t) => `${laneInto(t.from).street}|${laneOutOf(t.to).street}`));
      for (const m of j.moves) if (!(m.from === m.to && laneCounts(world, world.streets.find((s) => s.id === m.from)!).circle)) expect(made.has(`${m.from}|${m.to}`), `${j.id}: ${m.from} to ${m.to}`).toBe(true);
      for (const t of j.turns.filter((r) => r.rule === 'no')) { banned++; expect(made.has(`${t.from}|${t.to}`), `${j.id}: banned ${t.osm}`).toBe(false); }
    }
    expect(banned).toBeGreaterThanOrEqual(8);
  });

  it('no path is a U-turn round a median', () => {
    for (const t of graph.edges.filter((e) => e.kind === 'turn' && !e.intersection!.startsWith('end:'))) {
      const a = laneInto(t.from), b = laneOutOf(t.to);
      const d0 = [a.points[a.points.length - 1]![0] - a.points[a.points.length - 2]![0], a.points[a.points.length - 1]![1] - a.points[a.points.length - 2]![1]];
      const d1 = [b.points[1]![0] - b.points[0]![0], b.points[1]![1] - b.points[0]![1]];
      const cos = (d0[0]! * d1[0]! + d0[1]! * d1[1]!) / (Math.hypot(d0[0]!, d0[1]!) * Math.hypot(d1[0]!, d1[1]!));
      if (laneCounts(world, world.streets.find((s) => s.id === a.street)!).circle || laneCounts(world, world.streets.find((s) => s.id === b.street)!).circle) continue;
      expect(cos, `${t.intersection} ${a.street} to ${b.street}`).toBeGreaterThan(Math.cos((160 * Math.PI) / 180));
    }
  });

  it('handles the big junctions: seven legs at 33rd and Warman, the bridge ramps at 25th and Spadina', () => {
    for (const id of [BIG, SPADINA]) {
      const j = world.junctions.find((x) => x.id === id)!;
      const turns = turnsAt(id);
      expect(turns.length).toBeGreaterThanOrEqual(j.moves.length);
      // Every path stays inside the junction's own space, and is drivable.
      for (const t of turns) {
        expect(Math.max(...t.points.map((p) => Math.hypot(p[0] - j.x, p[1] - j.z))), `${id} path ${t.id}`).toBeLessThan(j.radius + world.lanePlan.maxSetback + 25);
        expect(t.speed).toBeGreaterThan(2);
      }
      expect(graph.conflicts.filter((c) => turns.some((t) => t.id === c.a)).length).toBeGreaterThan(0);
    }
    const big = world.junctions.find((x) => x.id === BIG)!;
    expect(big.legs).toBe(7);
    // Every arriving lane at the signal holds for it.
    for (const t of turnsAt(BIG)) expect(graph.nodes[t.from]!.holds.some((h) => h.kind === 'signal')).toBe(true);
  });

  it('lane ends hold what their arm faces: stop, signal, yield or nothing but the rule of the right', () => {
    const kinds = new Map<string, number>();
    for (const n of graph.nodes) for (const h of n.holds) kinds.set(h.kind, (kinds.get(h.kind) ?? 0) + 1);
    for (const k of ['stop', 'signal', 'yield', 'uncontrolled', 'crosswalk']) expect(kinds.get(k) ?? 0, k).toBeGreaterThan(0);
    // The main street through a two-way stop is free.
    const j = world.junctions.find((x) => x.control === 'stop' && x.arms.some((a) => a.control === 'free' && a.in))!;
    const free = j.arms.find((a) => a.control === 'free' && a.in)!;
    const lane = graph.edges.find((e) => e.kind === 'lane' && e.street === free.street && e.dir === (free.end === 'b' ? 1 : -1) && graph.edges.some((t) => t.kind === 'turn' && t.intersection === j.id && t.from === e.to))!;
    expect(graph.nodes[lane.to]!.holds.filter((h) => h.kind !== 'crosswalk')).toEqual([]);
  });

  it('turning paths slow for their curve; straight ones keep the limit', () => {
    const j = world.junctions.find((x) => x.id === '9th-avenue-north-x-princess-street')!;
    const turns = turnsAt(j.id);
    expect(turns).toHaveLength(12);
    for (const t of turns) {
      if (t.turn === 'straight') expect(t.speed).toBeCloseTo(50 / 3.6, 1);
      else { expect(t.speed).toBeLessThan(30 / 3.6); expect(t.speed).toBeGreaterThan(8 / 3.6); }
    }
    // A left turn is wider than a right turn.
    const r = (k: string) => Math.min(...turns.filter((t) => t.turn === k).map((t) => minRadius(t.points)));
    expect(r('left')).toBeGreaterThan(r('right'));
    // 16 crossing pairs and 12 merging pairs (three paths into each of four exits) at a plain four-way.
    const mine = graph.conflicts.filter((c) => turns.some((t) => t.id === c.a));
    expect(mine.filter((c) => c.kind === 'merge')).toHaveLength(12);
    expect(mine.filter((c) => c.kind === 'cross')).toHaveLength(16);
  });

  it('multi-lane streets have lane changes, kept clear of the approach to a junction', () => {
    const changes = graph.laneChanges!;
    expect(changes.length).toBeGreaterThan(40);
    for (const c of changes) {
      const a = graph.edges[c.from]!, b = graph.edges[c.to]!;
      expect(a.street).toBe(b.street);
      expect(Math.abs(a.lane! - b.lane!)).toBe(1);
      if (graph.edges.some((t) => t.kind === 'turn' && t.from === a.to)) expect(a.length - c.s1).toBeGreaterThanOrEqual(world.lanePlan.noLaneChangeNearEnd - 1e-6);
    }
    expect(changes.some((c) => graph.edges[c.from]!.street!.startsWith('25th-street-east'))).toBe(true);
  });

  it('the school zone is flagged only when it is switched on', () => {
    expect(graph.edges.some((e) => e.schoolZone)).toBe(false);
    const on = copy(world);
    on.zones[0]!.enabled = true;
    const g = buildStreetLaneGraph(on);
    const zoned = g.edges.filter((e) => e.schoolZone);
    expect(zoned.length).toBeGreaterThan(0);
    expect(zoned.every((e) => e.street === undefined || world.streets.find((s) => s.id === e.street)!.pieces.some((p) => p.zone === on.zones[0]!.id))).toBe(true);
    expect(g.schoolSpeed).toBeCloseTo(30 / 3.6, 5);
    expect(streetLaneGraphProblems(on, g)).toEqual([]);
  });

  it('traffic can enter and leave the area', () => {
    expect(graph.nodes.filter((n) => n.end === 'source').length).toBeGreaterThan(15);
    expect(graph.nodes.filter((n) => n.end === 'sink').length).toBeGreaterThan(15);
  });
});

describe('the checks catch a broken graph', () => {
  it('a missing path, a banned path, a wrong hold and a severed lane are each reported', () => {
    const j = world.junctions.find((x) => x.id === '9th-avenue-north-x-princess-street')!;
    const turn = turnsAt(j.id)[0]!;

    const missing = copy(graph);
    missing.edges = missing.edges.filter((e) => e.id !== turn.id).map((e, i) => ({ ...e, id: i }));
    missing.conflicts = []; missing.laneChanges = []; missing.pedConflicts = [];
    expect(streetLaneGraphProblems(world, missing).some((p) => p.includes('no turning path'))).toBe(true);

    const banned = copy(world);
    const bj = banned.junctions.find((x) => x.id === j.id)!;
    bj.moves = bj.moves.filter((m) => !(m.from === laneInto(turn.from).street && m.to === laneOutOf(turn.to).street));
    expect(streetLaneGraphProblems(banned, graph).some((p) => p.includes('does not allow'))).toBe(true);

    const hold = copy(graph);
    hold.nodes[turn.from]!.holds = [{ kind: 'stop', intersection: j.id }];
    expect(streetLaneGraphProblems(world, hold).some((p) => p.includes('arrives under "uncontrolled"'))).toBe(true);

    const noConflicts = copy(graph);
    noConflicts.conflicts = [];
    expect(streetLaneGraphProblems(world, noConflicts).some((p) => p.includes('no conflict point'))).toBe(true);

    const wrongWay = copy(graph);
    const lane = wrongWay.edges.find((e) => e.kind === 'lane' && world.streets.find((s) => s.id === e.street)!.oneway)!;
    lane.dir = -1;
    expect(streetLaneGraphProblems(world, wrongWay).some((p) => p.includes('against one-way'))).toBe(true);
  });
});

describe('the people network', () => {
  it('keeps the map\'s sidewalks, crossings and paths, and fills in what the map left out', () => {
    const kinds = new Map<string, number>();
    for (const e of graph.ped.edges) kinds.set(e.kind + (e.generated ? '*' : ''), (kinds.get(e.kind + (e.generated ? '*' : '')) ?? 0) + 1);
    expect(kinds.get('sidewalk')).toBeGreaterThan(300);
    expect(kinds.get('crosswalk')).toBeGreaterThan(200);
    expect(kinds.get('path')).toBeGreaterThan(200);
    expect(kinds.get('sidewalk*')).toBeGreaterThan(40);
    expect(kinds.get('crosswalk*')).toBeGreaterThan(40);
    expect(graph.ped.edges.some((e) => e.kind === 'crosswalk' && e.signals)).toBe(true);
  });

  it('is mostly one connected piece', () => {
    const c = pedConnectivity(graph.ped);
    expect(c.largestShare).toBeGreaterThan(0.85);
    expect(c.total).toBeGreaterThan(40000);
  });

  it('every generated crossing meets the vehicle paths it crosses, and names its junction', () => {
    const hit = new Set(graph.pedConflicts.map((c) => c.ped));
    for (const e of graph.ped.edges.filter((x) => x.kind === 'crosswalk' && x.generated)) {
      expect(hit.has(e.id), `crossing ${e.id} at ${e.intersection}`).toBe(true);
      expect(world.junctions.some((j) => j.id === e.intersection)).toBe(true);
    }
  });

  it('the route\'s plain crossings each have a crossing on every leg', () => {
    for (const id of ['9th-avenue-north-x-princess-street', '8th-avenue-north-x-princess-street']) {
      expect(graph.ped.edges.filter((e) => e.kind === 'crosswalk' && e.intersection === id).length, id).toBeGreaterThanOrEqual(4);
    }
  });
});
