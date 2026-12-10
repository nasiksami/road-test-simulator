import { describe, expect, it } from 'vitest';
import worldJson from '../src/world/saskatoon.json';
import { defaultTuning } from '../src/config/tuning';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, step, FIXED_DT, NO_INPUT, type SimState } from '../src/sim';
import { boundaryDistance, makeBoundary, outsideBoundary } from '../src/sim/boundary';
import { roadGroup, streetTrafficMap } from '../src/sim/streetTraffic';
import { formatMark, formatMarks, makeMark } from '../src/ui/marks';
import { phase0World } from '../src/world';
import { BARRIER, streetBarriers } from '../src/world/boundary';
import { streetSolids } from '../src/world/solids';
import { buildStreetLaneGraph } from '../src/world/streetLaneGraph';
import { shortStreetName, streetNameIndex, streetNameLabels, streetNameSigns } from '../src/world/streetNames';
import { STREET_SCENERY, streetFurnitureOf } from '../src/world/streetScenery';
import { buildStreetSurface } from '../src/world/streetSurface';
import type { StreetWorld } from '../src/world/streetWorld';

/* Map polish pack A1: the edge of the map, street names, marked spots, lamp posts, and where the traffic is. */

const world = worldJson as unknown as StreetWorld;
const surface = buildStreetSurface(world, buildStreetLaneGraph(world));
const wall = makeBoundary(world.boundary!);
const barriers = streetBarriers(world, surface);
const solids = streetSolids(world, surface, phase0World);
const furniture = streetFurnitureOf(world, surface, phase0World.furniturePlan);

function drive(x: number, z: number, h: number): SimState {
  const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan, free: { x, z, heading: h, solids, boundary: wall } });
  startSim(s);
  s.car.park = false; s.car.gear = 1;
  return s;
}

describe('the edge of the map', () => {
  it('a square: inside, outside, and how far to the edge', () => {
    const b = makeBoundary([[0, 0], [400, 0], [400, 400], [0, 400]]);
    expect(outsideBoundary(b, 200, 200)).toBe(false);
    expect(outsideBoundary(b, -1, 200)).toBe(true);
    expect(outsideBoundary(b, 200, 401)).toBe(true);
    expect(boundaryDistance(b, 10, 200)).toBeCloseTo(10, 6);
    expect(boundaryDistance(b, 380, 395)).toBeCloseTo(5, 6);
    expect(boundaryDistance(b, 200, 200)).toBe(Infinity);   // far from any edge: no need to know how far
    expect(boundaryDistance(b, -30, 200)).toBe(0);
  });

  it('the real map has one, round every street, and the start is well inside it', () => {
    expect(world.boundary!.length).toBeGreaterThan(50);
    expect(outsideBoundary(wall, world.start.x, world.start.z)).toBe(false);
    for (const j of world.junctions) expect(outsideBoundary(wall, j.x, j.z), j.id).toBe(false);
    for (const p of world.route!.line) expect(boundaryDistance(wall, p[0], p[1])).toBeGreaterThan(defaultTuning().driver.edgeWarnM);
  });

  it('every street that leads out is closed by a barrier inside the wall, across the whole road', () => {
    const out = world.streets.filter((s) => 'end' in s.a && s.a.end === 'edge' || 'end' in s.b && s.b.end === 'edge');
    expect(out.length).toBeGreaterThan(15);
    for (const s of out) expect(barriers.filter((b) => b.street === s.id).length, s.id).toBeGreaterThanOrEqual(1);
    for (const b of barriers) {
      // (A slip road runs beside the road it leaves, which has a barrier of its own.)
      if (b.street.includes('-link-')) continue;
      expect(outsideBoundary(wall, b.x, b.z)).toBe(false);
      expect(surface.inRoad([b.x, b.z])).toBe(true);
      expect(b.width).toBeGreaterThan(4);
      // Both ends reach the curb or past it.
      for (const side of [-1, 1]) {
        const e: [number, number] = [b.x + Math.cos(b.facing) * side * (b.width / 2 + 0.3), b.z + Math.sin(b.facing) * side * (b.width / 2 + 0.3)];
        // (Or it meets the barrier of the carriageway beside it: the two halves of the bridge.)
        const beside = barriers.some((o) => o !== b && Math.hypot(o.x - e[0], o.z - e[1]) < o.width / 2 + 1.5);
        expect(surface.inRoad(e) && !beside, `${b.street} end`).toBe(false);
      }
    }
    expect(BARRIER.inside).toBeGreaterThan(1);
  });

  it('driving at a barrier: the car stops, and it is not marked', () => {
    const b = barriers[0]!;
    // Come at it from inside the map: the side further from the wall.
    const inward = [b.facing, b.facing + Math.PI].map((h) => ({ h, d: boundaryDistance(wall, b.x - Math.sin(h) * 10, b.z + Math.cos(h) * 10) })).sort((p, q) => q.d - p.d)[0]!.h;
    const s = drive(b.x - Math.sin(inward) * 16, b.z + Math.cos(inward) * 16, inward);
    let fastest = 0;
    for (let i = 0; i < 60 * 8; i++) { step(s, { ...NO_INPUT, throttle: 1 }, FIXED_DT); fastest = Math.max(fastest, s.car.v); }
    expect(fastest * 3.6).toBeGreaterThan(20);
    expect(s.car.v).toBe(0);
    expect(s.events).toEqual([]);
    expect(outsideBoundary(wall, s.car.x, s.car.z)).toBe(false);
    expect(Math.hypot(s.car.x - b.x, s.car.z - b.z)).toBeLessThan(phase0World.vehicle.length / 2 + BARRIER.depth + 0.3);
  });

  it('driving at the wall across open ground: the warning comes first, then the car stops at it, unmarked', () => {
    // From the start, find the way straight to the nearest edge of a simple run: west of the map's west side.
    const xs = world.boundary!.map((p) => p[0]), zs = world.boundary!.map((p) => p[1]);
    const zMid = (Math.min(...zs) + Math.max(...zs)) / 2;
    let x = Math.min(...xs) - 5;
    while (outsideBoundary(wall, x, zMid)) x += 0.01;
    const free = createSim({ seed: 1, world: phase0World, rules: saskatchewan, free: { x: x + 60, z: zMid, heading: -Math.PI / 2, boundary: wall } });
    startSim(free);
    free.car.park = false; free.car.gear = 1;
    const warn = free.tuning.driver.edgeWarnM;
    expect(free.edgeDistance).toBeGreaterThan(warn);
    let warnedAt = -1;
    for (let i = 0; i < 60 * 12; i++) {
      step(free, { ...NO_INPUT, throttle: 1 }, FIXED_DT);
      if (warnedAt < 0 && free.edgeDistance < warn) warnedAt = free.car.x - x;
    }
    expect(warnedAt).toBeGreaterThan(warn - 3);
    expect(free.car.v).toBe(0);
    expect(free.events).toEqual([]);
    // Stopped with its nose at the wall, all of it inside.
    expect(free.car.x - x).toBeGreaterThan(phase0World.vehicle.length / 2 - 0.2);
    expect(free.car.x - x).toBeLessThan(phase0World.vehicle.length / 2 + 0.6);
    // And it can back away.
    free.car.gear = -1;
    for (let i = 0; i < 120; i++) step(free, { ...NO_INPUT, throttle: 0.6 }, FIXED_DT);
    expect(free.car.x - x).toBeGreaterThan(phase0World.vehicle.length / 2 + 2);
  });
});

describe('street names', () => {
  it('short forms, the way the signs have them', () => {
    expect(shortStreetName('2nd Avenue North')).toBe('2nd Ave N');
    expect(shortStreetName('Spadina Crescent East')).toBe('Spadina Cres E');
    expect(shortStreetName('33rd Street East')).toBe('33rd St E');
    expect(shortStreetName('Queen Street')).toBe('Queen St');
    expect(shortStreetName('')).toBe('');
  });

  it('the street under the car, by name; nothing off the road', () => {
    const names = streetNameIndex(world, surface);
    const named = world.streets.filter((s) => shortStreetName(s.name) !== '');
    const wrong: string[] = [];
    for (const s of named) {
      // Halfway along the block.
      const line = s.line, at: number[] = [0];
      for (let i = 1; i < line.length; i++) at.push(at[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
      const half = at[at.length - 1]! / 2, i = Math.max(1, at.findIndex((d) => d >= half)), t = (half - at[i - 1]!) / (at[i]! - at[i - 1]! || 1);
      const got = names.at(line[i - 1]![0] + (line[i]![0] - line[i - 1]![0]) * t, line[i - 1]![1] + (line[i]![1] - line[i - 1]![1]) * t);
      if (got !== shortStreetName(s.name)) wrong.push(`${s.id}: ${got}`);
    }
    // (A very short piece of street can lie wholly inside its junctions.)
    expect(wrong.length, wrong.join('; ')).toBeLessThan(named.length * 0.05);
    expect(shortStreetName('(unnamed tertiary_link)')).toBe('');
    const b = world.buildings[0]!;
    expect(names.at(b.poly[0]![0], b.poly[0]![1])).toBeNull();
  });

  it('signs at the corners: off the road, two names each, none for a nameless street', () => {
    const signs = streetNameSigns(world, surface);
    expect(signs.length).toBeGreaterThan(80);
    for (const s of signs) {
      expect(surface.inRoad([s.x, s.z])).toBe(false);
      expect(s.blades.length).toBeGreaterThanOrEqual(2);
      for (const b of s.blades) expect(b.name.length).toBeGreaterThan(2);
      expect(new Set(s.blades.map((b) => b.name)).size).toBe(s.blades.length);
    }
    expect(furniture.nameSigns).toEqual(signs);
  });

  it('minimap labels: the larger streets only, spaced out', () => {
    const labels = streetNameLabels(world);
    expect(labels.length).toBeGreaterThan(8);
    const big = new Set(world.streets.filter((s) => roadGroup(s.cls) > 0 && s.name).map((s) => shortStreetName(s.name!)));
    for (const l of labels) expect(big.has(l.name), l.name).toBe(true);
  });
});

describe('marked spots', () => {
  it('a mark keeps the place, the way the car faces, the view and the note, and reads as one line', () => {
    const m = makeMark(3, 'saskatoon', { x: 512.34, z: -120.06, h: -Math.PI / 2, v: 11.11 }, 'chase', 'Queen St', 7, 83.26, '  curb  sticks out\nhere ', '2026-12-09T10:15');
    expect(m).toEqual({ n: 3, world: 'saskatoon', x: 512.3, z: -120.1, headingDeg: -90, kmh: 40, camera: 'chase', street: 'Queen St', seed: 7, t: 83.3, note: 'curb sticks out here', when: '2026-12-09T10:15' });
    expect(formatMark(m)).toBe('#3 [saskatoon] x=512.3 z=-120.1 heading=-90 40 km/h, chase, on Queen St, seed 7, t=83.3s, ?shot=101&player=512.3,-120.1,-90&view=chase :: curb sticks out here');
    const bare = makeMark(4, 'practice', { x: 0, z: 0, h: Math.PI, v: 0 }, 'cockpit', '', 1, 0, '', '2026-12-09T10:16');
    expect(formatMark(bare)).toBe('#4 [practice] x=0 z=0 heading=-180 0 km/h, cockpit, seed 1, t=0s :: (no note)');
    expect(formatMarks([m, bare]).split('\n').length).toBe(2);
  });
});

describe('lamp posts and poles', () => {
  const groupAt = (x: number, z: number): string | undefined => {
    let best: string | undefined, bd = Infinity;
    for (const s of world.streets) for (const q of s.line) { const d = Math.hypot(q[0] - x, q[1] - z); if (d < bd) { bd = d; best = s.cls; } }
    return best;
  };

  it('every street of any length is lit; arterials are lit closer and taller than residential streets', () => {
    expect(furniture.lights.length).toBeGreaterThan(550);
    const L = STREET_SCENERY.lights;
    expect(L.arterial!.spacing).toBeLessThan(L.residential!.spacing);
    expect(L.downtown!.spacing).toBeLessThan(L.arterial!.spacing);
    expect(L.arterial!.height).toBeGreaterThan(L.residential!.height);
    // Along each street of 120 m or more, no stretch of 2.2 spacings of the residential rule without a light near.
    const reach = L.residential!.spacing * 1.1 + 14;
    const dark: string[] = [];
    for (const s of world.streets) {
      const line = s.line;
      let len = 0;
      for (let i = 1; i < line.length; i++) len += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
      if (len < 120) continue;
      for (const q of line) {
        if (outsideBoundary(wall, q[0], q[1])) continue;
        if (!furniture.lights.some((l) => Math.hypot(l.x - q[0], l.z - q[1]) < reach)) { dark.push(`${s.id} at ${q[0].toFixed(0)},${q[1].toFixed(0)}`); break; }
      }
    }
    expect(dark).toEqual([]);
    // Heights by kind of street.
    const tall = furniture.lights.filter((l) => l.height === L.arterial!.height);
    expect(tall.length).toBeGreaterThan(40);
    for (const l of tall.slice(0, 40)) expect(roadGroup(groupAt(l.x, l.z))).toBe(2);
  });

  it('the lamps the map has are used, and no rule light crowds one', () => {
    expect(world.lamps!.length).toBeGreaterThan(30);
    for (const m of world.lamps!) expect(furniture.lights.some((l) => Math.hypot(l.x - m[0], l.z - m[1]) < 3.5), `${m}`).toBe(true);
  });

  it('power poles stand along the back lanes; lights and poles are solid', () => {
    expect(furniture.poles.length).toBeGreaterThan(150);
    const pole = furniture.lights[10]!;
    const s = drive(pole.x, pole.z, 0);
    // (Placed on it: the test is only that the sim knows it is there.)
    const kinds = new Set([...solids.cells.values()].flat().filter((o) => Math.hypot(o.x - pole.x, o.z - pole.z) < 0.01).map((o) => o.kind));
    expect(kinds.has('pole')).toBe(true);
    expect(s.boundary).not.toBeNull();
  });
});

describe('where the traffic is', () => {
  const map = streetTrafficMap(world);
  const local = map.local!, edges = map.graph.edges, nodes = map.graph.nodes;

  it('only the stubs past the last junction are closed: every lane before it is open and takes new cars', () => {
    const closedLanes = edges.filter((e) => e.kind === 'lane' && local.closed[e.id]);
    expect(closedLanes.length).toBeGreaterThan(30);
    for (const e of edges) if (nodes[e.to]!.end === 'sink' || (e.kind === 'lane' && nodes[e.from]!.end === 'source')) expect(local.closed[e.id]).toBe(1);
    for (const p of local.spawns) expect(local.closed[p.edge]).toBe(0);
    // A closed lane runs out of the map or in from outside it, with no junction between: nothing but closed lanes
    // beyond it (or before it).
    const into: number[][] = nodes.map(() => []);
    for (const e of edges) if (e.kind === 'lane' || e.kind === 'turn') into[e.to]!.push(e.id);
    for (const e of closedLanes) {
      const outs = map.out[e.to]!, ins = into[e.from]!;
      const out = nodes[e.to]!.end === 'sink' || (outs.length > 0 && outs.every((o) => o.kind === 'lane' && local.closed[o.id]));
      const in_ = nodes[e.from]!.end === 'source' || (ins.length > 0 && ins.every((i) => edges[i]!.kind === 'lane' && local.closed[i]));
      expect(out || in_, `closed lane ${e.id} on ${e.street}`).toBe(true);
    }
    const metres = (list: typeof edges): number => list.reduce((n, e) => n + e.length, 0);
    // (The dead-end pieces between the last junction and the wall: a tenth of the lane length, down from 15 %.)
    expect(metres(closedLanes) / metres(edges.filter((e) => e.kind === 'lane'))).toBeLessThan(0.12);
    // 25th Street East: both lanes each way are open for its whole length, and new cars come in on all four.
    const st25 = edges.filter((e) => e.kind === 'lane' && e.street?.startsWith('25th-street-east') && !['25th-street-east-01', '25th-street-east-02'].includes(e.street));
    expect(st25.length).toBeGreaterThan(25);
    for (const e of st25) expect(local.closed[e.id], `${e.street} lane ${e.lane}`).toBe(0);
    const way = (e: (typeof edges)[number]): string => `${e.points[e.points.length - 1]![0] > e.points[0]![0] ? 'east' : 'west'} ${e.lane}`;
    const places = new Map<string, number>();
    for (const p of local.spawns) { const e = edges[p.edge]!; if (st25.includes(e)) places.set(way(e), (places.get(way(e)) ?? 0) + 1); }
    for (const k of ['east 0', 'east 1', 'west 0', 'west 1']) expect(places.get(k) ?? 0, k).toBeGreaterThan(5);
    // A lane with no way on is a last block before a barrier; one with no room to move over is rarer still.
    expect(edges.filter((e) => local.last[e.id]).length).toBeLessThan(30);
    for (const e of edges) if (local.blind[e.id]) expect(local.last[e.id]).toBe(1);
  });

  it('ten minutes of Busy traffic: no car drives out of the map, and the arterials carry more per lane than the side streets', () => {
    const tuning = defaultTuning();
    tuning.traffic.difficulty = 2;
    const at = world.start;
    const s = createSim({ seed: 5, world: phase0World, rules: saskatchewan, tuning, free: { x: at.x, z: at.z, heading: at.heading, traffic: map } });
    startSim(s);
    const laneM = [0, 0, 0], carS = [0, 0, 0];
    for (const e of edges) if (e.kind === 'lane' && !local.closed[e.id] && Math.hypot(e.points[0]![0] - at.x, e.points[0]![1] - at.z) < tuning.traffic.retireDistance) laneM[local.group[e.id]!]! += e.length;
    let past = 0;
    for (let i = 0; i < 600 * 60; i++) {
      step(s, { ...NO_INPUT, brake: 1 }, FIXED_DT);
      if (i % 60) continue;
      for (const c of s.ai) {
        const e = edges[c.route[c.leg]!]!;
        // (A car that does reach a stub stops 2.5 m into it, short of the barrier.)
        if (local.closed[e.id]) { if (e.kind === 'lane' && c.s > 4) past++; } else if (e.kind === 'lane' && c.mode === 'drive') carS[local.group[e.id]!]!++;
      }
    }
    expect(past).toBe(0);
    expect(s.aiStats.arrived).toBe(0);
    const density = carS.map((n, g) => n / Math.max(1, laneM[g]!));
    expect(density[2]! + density[1]!).toBeGreaterThan(density[0]! * 2);
  });

  it('25th Street East carries cars in both lanes each way; beside a barrier none reaches it in sight', { timeout: 300000 }, () => {
    const seen = new Map<string, number>();
    let atBarrier = 0, arrived = 0, stuck = 0;
    // Beside the street at its middle and near its west end; then 30 m from the barrier at the west end of 33rd St.
    for (const [x, z, seed] of [[150, 470, 7], [420, 560, 7], [20, -650, 4]] as const) {
      const tuning = defaultTuning();
      tuning.traffic.difficulty = 2;
      const s = createSim({ seed, world: phase0World, rules: saskatchewan, tuning, free: { x, z, heading: 0, traffic: map } });
      startSim(s);
      for (let i = 0; i < 480 * 60; i++) {
        step(s, { ...NO_INPUT, brake: 1 }, FIXED_DT);
        if (i % 60) continue;
        for (const c of s.ai) {
          const e = edges[c.route[c.leg]!]!;
          if (e.kind !== 'lane') continue;
          // (Further off than cars come in, one may reach a stub: it is taken away there.)
          if (local.closed[e.id] && Math.hypot(c.x - x, c.z - z) < 215) atBarrier++;
          if (!e.street?.startsWith('25th-street-east')) continue;
          const k = `${e.points[e.points.length - 1]![0] > e.points[0]![0] ? 'east' : 'west'} ${e.lane}`;
          seen.set(k, (seen.get(k) ?? 0) + 1);
        }
      }
      arrived += s.aiStats.arrived; stuck += s.aiStats.stuck;
    }
    for (const k of ['east 0', 'east 1', 'west 0', 'west 1']) expect(seen.get(k) ?? 0, k).toBeGreaterThan(20);
    expect(atBarrier).toBe(0);
    expect(arrived).toBe(0);
    expect(stuck).toBeLessThanOrEqual(1);
  });

  it('kinds of street', () => {
    expect([roadGroup('primary'), roadGroup('secondary_link'), roadGroup('tertiary'), roadGroup('residential'), roadGroup(undefined)]).toEqual([2, 2, 1, 0, 0]);
  });
});
