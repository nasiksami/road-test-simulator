import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { realStreetGeometry, tileTriangles } from '../src/render/realStreetGeometry';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, toggleGear } from '../src/sim/state';
import { step } from '../src/sim/step';
import { NO_INPUT } from '../src/sim/types';
import { phase0World } from '../src/world';
import type { LaneEdge } from '../src/world/laneGraph';
import { buildStreetLaneGraph, sameOriginCrossings } from '../src/world/streetLaneGraph';
import { buildStreetSurface, curbClearance, pointInPolygon, streetAt, triangulate } from '../src/world/streetSurface';
import type { StreetWorld } from '../src/world/streetWorld';

// R8 stage (c): the road surface of the real streets, the paths on it, and the free drive.

type P2 = [number, number];
const world = JSON.parse(readFileSync(new URL('../src/world/saskatoon.json', import.meta.url), 'utf8')) as StreetWorld;
const graph = buildStreetLaneGraph(world);
const surface = buildStreetSurface(world, graph);
const FORK = '2nd-avenue-north-x-3rd-avenue-north';
const BIG = 'unnamed-secondary-link-x-33rd-street-east-x-3rd-avenue-north-x-warman-road';
const area = (poly: P2[]): number => poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

describe('the pieces', () => {
  it('cuts a polygon into triangles that cover it, hollow corners included', () => {
    const ell: P2[] = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];
    const tris = triangulate(ell);
    expect(tris.length).toBe((ell.length - 2) * 3);
    let sum = 0;
    for (let i = 0; i < tris.length; i += 3) sum += Math.abs(area([ell[tris[i]!]!, ell[tris[i + 1]!]!, ell[tris[i + 2]!]!]));
    expect(sum).toBeCloseTo(12, 6);
  });

  it('tells inside a polygon from outside it', () => {
    const sq: P2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    expect(pointInPolygon([5, 5], sq)).toBe(true);
    expect(pointInPolygon([15, 5], sq)).toBe(false);
  });
});

describe('the surface of the Saskatoon core', () => {
  it('shapes every street and junction without a problem', () => {
    expect(surface.problems).toEqual([]);
    expect(surface.roads.length).toBe(world.streets.length);
    for (const r of surface.roads) expect(r.stations.length, r.street).toBeGreaterThanOrEqual(2);
    expect(surface.junctions.length).toBeGreaterThan(80);
    for (const j of surface.junctions) {
      expect(j.outline.length, j.id).toBeGreaterThanOrEqual(4);
      expect(Math.abs(area(j.outline)), j.id).toBeGreaterThan(10);
      expect(triangulate(j.outline).length, j.id).toBe((j.outline.length - 2) * 3);
    }
  });

  it('knows asphalt from the blocks between the streets', () => {
    expect(surface.inRoad([world.start.x, world.start.z])).toBe(true);
    // The middle of the widest block in reach: the furthest point from any curb on a coarse grid.
    let best: P2 = [0, 0], far = 0;
    for (let x = -300; x <= 900; x += 20) for (let z = -600; z <= 400; z += 20) { const d = surface.curbDistance([x, z]); if (!surface.inRoad([x, z]) && d > far) { far = d; best = [x, z]; } }
    expect(far).toBeGreaterThan(25);
    expect(surface.inRoad(best)).toBe(false);
    expect(streetAt(world, surface, best)).toBeUndefined();
    expect(surface.groundHeight(best)).toBeCloseTo(world.surfacePlan.groundY, 3);
    expect(streetAt(world, surface, [world.start.x, world.start.z])?.name).toBe('2nd Avenue North');
  });

  it('paints lines only where there is road', () => {
    const count = (k: string) => surface.markings.filter((m) => m.kind === k).length;
    for (const k of ['centre', 'lane', 'stop', 'crosswalk']) expect(count(k), k).toBeGreaterThan(20);
    for (const m of surface.markings) {
      expect(m.colour, m.kind).toBe(m.kind === 'centre' ? 'yellow' : 'white');
      const a = m.pts[Math.floor((m.pts.length - 1) / 2)]!, b = m.pts[Math.floor((m.pts.length - 1) / 2) + 1]!;
      expect(surface.inRoad([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.6), `${m.kind} at ${a[0].toFixed(0)}, ${a[1].toFixed(0)}`).toBe(true);
    }
  });

  it('has the one-lane northbound piece yield at the 2nd Ave / 3rd Ave fork (hand override)', () => {
    const j = world.junctions.find((x) => x.id === FORK)!;
    expect(j.controlSrc).toBe('override');
    expect(j.arms.filter((a) => a.control === 'yield').map((a) => a.street)).toEqual(['3rd-avenue-north-09']);
    const turn = graph.edges.find((e) => e.kind === 'turn' && e.intersection === FORK && e.street === '3rd-avenue-north-09')!;
    expect(graph.nodes[turn.from]!.holds.some((h) => h.kind === 'yield')).toBe(true);
    const main = graph.edges.find((e) => e.kind === 'turn' && e.intersection === FORK && e.street === '2nd-avenue-north-12')!;
    expect(graph.nodes[main.from]!.holds.some((h) => h.kind === 'yield')).toBe(false);
  });
});

describe('the paths on the surface', () => {
  it('keeps every lane and turning path on the asphalt', () => {
    const list = curbClearance(world, graph, surface);
    expect(list.filter((c) => c.offRoad)).toEqual([]);
    // Paths that pass within half a car of a curb: listed for the user, and not allowed to grow unnoticed.
    expect(list.length).toBeLessThanOrEqual(10);
    for (const c of list) expect(c.clearance, `edge ${c.edge}`).toBeGreaterThan(0.15);
  });

  it('reports a path pushed over the curb', () => {
    const bad = JSON.parse(JSON.stringify({ nodes: graph.nodes, edges: graph.edges })) as { edges: LaneEdge[] };
    const turn = bad.edges.find((e) => e.kind === 'turn' && e.turn === 'right' && e.intersection !== BIG && e.length < 20)!;
    // Slide the whole turn 9 m toward the inside of its corner.
    const a = turn.points[0] as unknown as P2, b = turn.points[turn.points.length - 1] as unknown as P2;
    const c: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], m = turn.points[Math.floor(turn.points.length / 2)] as unknown as P2;
    const d = Math.hypot(c[0] - m[0], c[1] - m[1]) || 1;
    turn.points = turn.points.map((p) => { const q = p as unknown as P2; return [q[0] + ((c[0] - m[0]) / d) * 9, q[1] + ((c[1] - m[1]) / d) * 9] as unknown as (typeof turn.points)[number]; });
    const list = curbClearance(world, { ...graph, edges: bad.edges }, surface);
    expect(list.some((x) => x.edge === turn.id && x.offRoad)).toBe(true);
  });

  it('never lets two paths from one arm cross inside a junction', () => {
    expect(sameOriginCrossings(world, graph)).toEqual([]);
  });

  it('reports two paths from one arm that do cross', () => {
    const edges = JSON.parse(JSON.stringify(graph.edges)) as LaneEdge[];
    const straight = edges.filter((e) => e.kind === 'turn' && e.intersection === BIG && e.turn === 'straight' && e.street === '33rd-street-east-06');
    expect(straight.length).toBe(2);
    const [p, q] = [straight[0]!, straight[1]!];
    // Swap where the two lanes end up: each now cuts across the other.
    const pe = p.points[p.points.length - 1]!, qe = q.points[q.points.length - 1]!;
    p.points = [p.points[0]!, qe];
    q.points = [q.points[0]!, pe];
    [p.to, q.to] = [q.to, p.to];
    expect(sameOriginCrossings(world, { ...graph, edges }).length).toBeGreaterThan(0);
  });

  it('shares the lanes of a fork out in order, so each way on has its own lane', () => {
    const SPADINA = 'unnamed-primary-link-x-25th-street-east-x-spadina-crescent-x-spadina-crescent-east';
    const from = graph.edges.filter((e) => e.kind === 'turn' && e.intersection === SPADINA && e.street === '25th-street-east-15' && e.turn === 'straight');
    const dest = (e: LaneEdge) => graph.edges.find((x) => x.kind === 'lane' && x.from === e.to)!.street;
    // The left lane carries on along 25th St; the ramp to the bridge leaves from the right lane only.
    expect(from.filter((e) => dest(e) === 'unnamed-primary-link-01').map((e) => e.lane)).toEqual([1]);
    expect(from.filter((e) => e.lane === 0).map(dest)).toEqual(['25th-street-east-17']);
  });
});

describe('the road mesh', () => {
  const tiles = realStreetGeometry(world, surface);
  it('fits the budget: few tiles, a known number of triangles', () => {
    const t = tileTriangles(tiles);
    expect(tiles.length).toBeLessThan(45);
    expect(t.total).toBe(t.asphalt + t.concrete + t.grass + t.decals);
    expect(t.total).toBeGreaterThan(80_000);
    expect(t.total).toBeLessThan(220_000);
    expect(t.asphalt).toBeGreaterThan(20_000);
  });

  it('is the same every time it is built', () => {
    expect(tileTriangles(realStreetGeometry(world, buildStreetSurface(world, buildStreetLaneGraph(world))))).toEqual(tileTriangles(tiles));
  });
});

describe('the free drive', () => {
  const free = { x: world.start.x, z: world.start.z, heading: world.start.heading };
  const drive = (ticks: number) => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan, free });
    startSim(s);
    for (let i = 0; i < ticks; i++) { if (i === 20) toggleGear(s); step(s, { ...NO_INPUT, throttle: i < 30 ? 0 : 0.5, brake: i < 30 ? 1 : 0 }); }
    return s;
  };

  it('starts on the real street and scores nothing, whatever the car does', () => {
    const s = drive(1200);
    expect(s.free).toBe(true);
    expect(Math.hypot(s.car.x - free.x, s.car.z - free.z)).toBeGreaterThan(30);
    expect(s.points).toBe(0);
    expect(s.events).toEqual([]);
    expect(s.outcome).toBeNull();
    expect(s.phase).toBe('driving');
    expect(s.autoFail).toBeNull();
  });

  it('pulls away along 2nd Ave N on the asphalt', () => {
    const s = drive(360);
    expect(surface.inRoad([s.car.x, s.car.z])).toBe(true);
    expect(streetAt(world, surface, [s.car.x, s.car.z])?.name).toBe('2nd Avenue North');
  });

  it('replays exactly', () => {
    const a = drive(600), b = drive(600);
    expect([a.car.x, a.car.z, a.car.h, a.car.v]).toEqual([b.car.x, b.car.z, b.car.h, b.car.v]);
  });

  it('is off unless asked for: the practice route still scores', () => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
    expect(s.free).toBe(false);
    startSim(s);
    for (let i = 0; i < 1200; i++) { if (i === 20) toggleGear(s); step(s, { ...NO_INPUT, throttle: i < 30 ? 0 : 1, brake: i < 30 ? 1 : 0 }); }
    expect(s.events.length).toBeGreaterThan(0);
  });
});
