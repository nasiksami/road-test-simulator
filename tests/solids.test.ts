import { describe, expect, it } from 'vitest';
import worldJson from '../src/world/saskatoon.json';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, step, FIXED_DT, NO_INPUT, type SimState } from '../src/sim';
import { boxSolid, circleSolid, indexSolids, polygonSolid, solidAt, touches, type Solid, type SolidIndex, type SolidKind } from '../src/sim/solids';
import { streetTrafficMap } from '../src/sim/streetTraffic';
import { phase0World } from '../src/world';
import sceneryModels from '../src/world/sceneryModels.json';
import { streetSolids, townSolids } from '../src/world/solids';
import { buildStreetLaneGraph } from '../src/world/streetLaneGraph';
import { buildStreetSurface } from '../src/world/streetSurface';
import type { StreetWorld } from '../src/world/streetWorld';
import { readFileSync } from 'node:fs';
import { runDrive } from './drivers';

/* Solid things (fix pack after R8 stage (e)): the car stops at buildings, poles, signs, trees, fences, parked cars
   and traffic, and the collision is marked. Curbs are not solid. */

const street = worldJson as unknown as StreetWorld;
const surface = buildStreetSurface(street, buildStreetLaneGraph(street));
const real = streetSolids(street, surface, phase0World);
const town = townSolids(phase0World);
const all = (index: SolidIndex): Solid[] => [...new Set([...index.cells.values()].flat())];
const HL = phase0World.vehicle.length / 2, HW = phase0World.vehicle.width / 2;
const box = (x: number, z: number, h: number) => ({ x, z, h, hl: HL, hw: HW });

/** A free drive on the real map's solids from a pose, in Drive. */
function drive(x: number, z: number, h: number, index: SolidIndex = real): SimState {
  const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan, free: { x, z, heading: h, solids: index } });
  startSim(s);
  s.car.park = false; s.car.gear = 1;
  return s;
}

/** A solid of the kind with a clear straight run at it: the pose 14 m back, facing it. */
function approach(index: SolidIndex, kind: SolidKind, poly: boolean): { target: Solid; x: number; z: number; h: number } {
  for (const target of all(index).filter((s) => s.kind === kind && !!s.poly === poly)) {
    for (let k = 0; k < 8; k++) {
      const h = (k * Math.PI) / 4, fx = Math.sin(h), fz = -Math.cos(h);
      const back = target.r + 14;
      let clear = true;
      for (let d = back; d > target.r + HL + 1.5 && clear; d -= 0.5) clear = solidAt(index, box(target.x - fx * d, target.z - fz * d, h)) === null;
      // It must be this thing the car meets first, square on.
      const first = (() => { for (let d = target.r + HL + 1.5; d > 0; d -= 0.1) { const hit = solidAt(index, box(target.x - fx * d, target.z - fz * d, h)); if (hit) return hit; } return null; })();
      if (clear && first === target) return { target, x: target.x - fx * back, z: target.z - fz * back, h };
    }
  }
  throw new Error(`no ${kind} with a clear run at it`);
}

describe('the solid things of each map', () => {
  it('the model footprints the sim uses are the model files\' own', () => {
    const meshes = (file: string): Array<{ name: string; extras: Record<string, unknown> }> => {
      const glb = readFileSync(new URL(`../public/assets/models/${file}`, import.meta.url));
      return JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')).meshes;
    };
    expect(sceneryModels.houses).toEqual(meshes('houses.glb').filter((m) => !m.extras.lodOf).map((m) => ({ name: m.name, ...m.extras })));
    expect(sceneryModels.trees).toEqual(meshes('trees.glb').filter((m) => m.extras.level === 0 && m.extras.part === 'leaves').map((m) => m.extras));
  });

  it('the practice town has buildings, trees, poles, signs and fences; the real map buildings, trees, poles and parked cars', () => {
    const count = (index: SolidIndex): Record<string, number> => { const n: Record<string, number> = {}; for (const s of all(index)) n[s.kind] = (n[s.kind] ?? 0) + 1; return n; };
    const t = count(town), r = count(real);
    console.log(`solids: practice town ${JSON.stringify(t)}; real map ${JSON.stringify(r)}`);
    for (const kind of ['building', 'tree', 'pole', 'sign', 'fence']) expect(t[kind], kind).toBeGreaterThan(10);
    for (const kind of ['building', 'tree', 'pole', 'parked']) expect(r[kind], kind).toBeGreaterThan(50);
  });

  it('nothing solid stands in a traffic lane of the real map, nor where the car starts', () => {
    const graph = buildStreetLaneGraph(street);
    // The barriers that close the streets leading out of the map stand across their lanes: lanes the traffic
    // keeps off (map polish pack A1). Nothing else is in any lane, and no barrier is in a lane that is open.
    const closed = streetTrafficMap(street).local!.closed;
    const inLane: string[] = [];
    let shut = 0;
    for (const e of graph.edges) {
      if (e.kind !== 'lane') continue;
      for (const p of e.points) {
        const hit = solidAt(real, { x: p[0], z: p[1], h: 0, hl: 0.6, hw: 0.6 });
        if (!hit) continue;
        if (hit.kind === 'barrier' && closed[e.id]) shut++; else inLane.push(`${hit.kind} at ${p[0].toFixed(0)},${p[1].toFixed(0)} on ${e.street}`);
        break;
      }
    }
    expect(inLane).toEqual([]);
    expect(shut).toBeGreaterThan(0);
    expect(solidAt(real, box(street.start.x, street.start.z, street.start.heading))).toBeNull();
    expect(solidAt(town, box(phase0World.start.x, phase0World.start.z, phase0World.start.heading))).toBeNull();
  });

  it('touching: a box against a circle, a rectangle and an L-shaped outline', () => {
    const pole = circleSolid('pole', 0, -3, 0.2);
    expect(touches(box(0, 0, 0), pole)).toBe(false);          // front bumper at z = -2.2, pole edge at -2.8
    expect(touches(box(0, -0.65, 0), pole)).toBe(true);
    expect(touches(box(1.2, -3, 0), pole)).toBe(false);       // passing beside it: 0.9 + 0.2 < 1.2
    const car = boxSolid('parked', 0, -6, Math.PI / 2, 4.4, 1.8);
    expect(touches(box(0, -2.8, 0), car)).toBe(false);
    expect(touches(box(0, -3.0, 0), car)).toBe(true);
    const ell = polygonSolid('building', [[0, 0], [10, 0], [10, -4], [4, -4], [4, -10], [0, -10]]);
    expect(touches(box(7, -8, 0), ell)).toBe(false);          // in the crook of the L, clear of both wings
    expect(touches(box(2, -5, 0), ell)).toBe(true);           // wholly inside
    expect(solidAt(indexSolids([pole, car, ell]), box(7, -8, 0))).toBeNull();
  });
});

describe('driving into things', () => {
  const cases: [string, SolidKind, boolean, string][] = [
    ['a building', 'building', true, 'collision.object'],
    ['a pole', 'pole', false, 'collision.object'],
    ['a tree', 'tree', false, 'collision.object'],
    ['a parked car', 'parked', true, 'collision.parked'],
  ];

  it.each(cases)('%s: the car stops against it and the collision is marked once', (_name, kind, poly, rule) => {
    const a = approach(real, kind, poly);
    const s = drive(a.x, a.z, a.h);
    let fastest = 0;
    for (let i = 0; i < 60 * 6; i++) { step(s, { ...NO_INPUT, throttle: 1 }, FIXED_DT); fastest = Math.max(fastest, s.car.v); }
    // It got up to speed, hit, and is stopped: not through it, not thrown back.
    expect(fastest * 3.6).toBeGreaterThan(20);
    expect(s.car.v).toBe(0);
    expect(s.events.map((e) => e.ruleId)).toEqual([rule]);
    expect(touches(box(s.car.x, s.car.z, s.car.h), a.target)).toBe(false);
    // Stopped at it: moving the car 5 cm on would touch it. And on the line it came in on, facing the same way.
    expect(touches(box(s.car.x + Math.sin(a.h) * 0.05, s.car.z - Math.cos(a.h) * 0.05, s.car.h), a.target)).toBe(true);
    expect(Math.abs(s.car.h - a.h)).toBeLessThan(1e-6);
    // Still pushing: it stays where it is, and it is still the one collision.
    const at = { x: s.car.x, z: s.car.z };
    for (let i = 0; i < 120; i++) step(s, { ...NO_INPUT, throttle: 1 }, FIXED_DT);
    expect(Math.hypot(s.car.x - at.x, s.car.z - at.z)).toBeLessThan(0.05);
    expect(s.events.length).toBe(1);
    // It can back away, and hitting it again is a second collision.
    s.car.gear = -1;
    // (Back a few metres and stop: the run at it was only checked clear for 14 m.)
    for (let i = 0; i < 600 && Math.hypot(s.car.x - at.x, s.car.z - at.z) < 3; i++) step(s, { ...NO_INPUT, throttle: 0.6 }, FIXED_DT);
    for (let i = 0; i < 180 && s.car.v !== 0; i++) step(s, { ...NO_INPUT, brake: 1 }, FIXED_DT);
    expect(Math.hypot(s.car.x - at.x, s.car.z - at.z)).toBeGreaterThan(2);
    expect(Math.hypot(s.car.x - at.x, s.car.z - at.z)).toBeLessThan(12);
    expect(s.events.length).toBe(1);
    s.car.gear = 1;
    for (let i = 0; i < 300; i++) step(s, { ...NO_INPUT, throttle: 1 }, FIXED_DT);
    expect(s.events.map((e) => e.ruleId)).toEqual([rule, rule]);
    expect(s.car.v).toBe(0);
  });

  it('a traffic car is solid too: the player stops against it and is marked, and is not pushed through', () => {
    const s = drive(street.start.x, street.start.z, street.start.heading, real);
    const fx = Math.sin(s.car.h), fz = -Math.cos(s.car.h);
    s.ai.push({ ...({} as SimState['ai'][number]), id: 900, hue: 0, paint: null, model: 0, length: 4.6, width: 1.85, mode: 'parked', modeT: 0, space: -1, route: [], leg: 0, s: 0,
      changeAt: new Map(), shift: null, heldT: 0, x: s.car.x + fx * 12, z: s.car.z + fz * 12, h: s.car.h, v: 0, a: 0, steer: 0, ay: 0, vFactor: 1, headway: 2, reaction: 0.6, stopWait: 1, gap: 5, patience: 4,
      mistake: 'none', state: 'parked', braking: false, signal: 0, stopNode: -1, stopT: 0, arrivedT: 0, committed: -1, goT: 0, stillT: 0, penalized: false });
    const other = s.ai[0]!;
    for (let i = 0; i < 60 * 5; i++) step(s, { ...NO_INPUT, throttle: 1 }, FIXED_DT);
    expect(s.car.v).toBe(0);
    expect(s.events.map((e) => e.ruleId)).toEqual(['collision.parked']);
    const gap = Math.hypot(other.x - s.car.x, other.z - s.car.z) - HL - 2.3;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(0.05);
  });

  it('a curb is not solid: the car still mounts it (and is marked for the curb, not a collision)', () => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan, free: { x: street.start.x, z: street.start.z, heading: street.start.heading + Math.PI / 2, solids: indexSolids([]),
      ground: { drivable: (p: [number, number]): boolean => surface.drivable(p), curbHeight: street.surfacePlan.curbHeight } } });
    startSim(s);
    s.car.park = false; s.car.gear = 1;
    const from = { x: s.car.x, z: s.car.z };
    for (let i = 0; i < 60 * 8; i++) step(s, { ...NO_INPUT, throttle: i < 240 ? 1 : 0.3 }, FIXED_DT);
    // Over the curb and onto the boulevard: off the asphalt, and still moving on.
    expect(Math.hypot(s.car.x - from.x, s.car.z - from.z)).toBeGreaterThan(8);
    expect(surface.drivable([s.car.x, s.car.z])).toBe(false);
    expect(s.events.some((e) => e.ruleId.startsWith('collision'))).toBe(false);
  });

  it('the road test: turning hard right from the curb into the boulevard ends it at once, failed for the collision', () => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
    startSim(s);
    s.car.park = false; s.car.gear = 1;
    for (let i = 0; i < 60 * 20 && s.phase === 'driving'; i++) step(s, { ...NO_INPUT, throttle: 0.5, steer: 1 }, FIXED_DT);
    expect(s.autoFail).toBe('Struck a fixed object');
    expect(s.outcome).toBe('failed');
    expect(s.car.v).toBe(0);
  });

  // A wall along the east side of a street running north: its face at x = 3.
  const wall = indexSolids([polygonSolid('building', [[3, 40], [3, -200], [5, -200], [5, 40]])]);
  const into = (deg: number, kmh: number): SimState => {
    const s = drive(0, 0, (deg * Math.PI) / 180, wall);
    s.car.v = kmh / 3.6;
    return s;
  };

  it.each([10, 20])('a shallow touch (%i degrees to a wall) scrapes along it: slower, never through, marked once', (deg) => {
    const s = into(deg, 40);
    let scraped = 0, least = Infinity, before = 0, after = 0;
    for (let i = 0; i < 60 * 4; i++) {
      const v = Math.hypot(s.car.v, s.car.vy);
      step(s, { ...NO_INPUT, throttle: 0.3 }, FIXED_DT);
      if (s.scrapeV > 0) { if (!scraped) { before = v; after = Math.hypot(s.car.v, s.car.vy); } scraped++; }
      least = Math.min(least, Math.hypot(s.car.v, s.car.vy));
      expect(solidAt(wall, box(s.car.x, s.car.z, s.car.h))).toBeNull();
    }
    expect(scraped).toBeGreaterThan(5);
    expect(after).toBeLessThan(before);                    // the touch costs speed
    expect(after).toBeGreaterThan(before * 0.8);           // but it is not a stop
    expect(least * 3.6).toBeGreaterThan(10);               // and the car keeps moving along the wall
    expect(s.car.z).toBeLessThan(-25);
    expect(s.car.x + HW).toBeLessThan(3.3);                // it stayed on its own side
    expect(Math.abs(s.car.h)).toBeLessThan((deg * Math.PI) / 180);   // straightened along the wall
    expect(s.events.map((e) => e.ruleId)).toEqual(['collision.object']);
    expect(s.hitN).toBe(1);
  });

  it.each([45, 90])('a steep hit (%i degrees to the wall) still stops dead', (deg) => {
    const s = into(deg, 40);
    for (let i = 0; i < 60 * 3; i++) step(s, { ...NO_INPUT, throttle: 0.3 }, FIXED_DT);
    expect(s.car.v).toBe(0);
    expect(s.scrapeV).toBe(0);
    expect(s.events.map((e) => e.ruleId)).toEqual(['collision.object']);
    expect(s.hitV * 3.6).toBeGreaterThan(30);
  });

  it('with the slide switched off in tuning (0 degrees) a shallow touch stops dead, as before', () => {
    const s = into(10, 40);
    s.tuning.vehicle.scrapeMaxDeg = 0;
    for (let i = 0; i < 60 * 3; i++) step(s, { ...NO_INPUT, throttle: 0.3 }, FIXED_DT);
    expect(s.car.v).toBe(0);
  });

  it('the same drive twice gives the same result to the last digit', () => {
    const a = approach(real, 'building', true);
    const run = (): string => { const s = drive(a.x, a.z, a.h); for (let i = 0; i < 400; i++) step(s, { ...NO_INPUT, throttle: 1, steer: 0.1 }, FIXED_DT); return JSON.stringify([s.car.x, s.car.z, s.car.h, s.events]); };
    expect(run()).toBe(run());
  });
});

describe('the careful driver is untouched by all this', { timeout: 120_000 }, () => {
  it.each([1, 2, 3, 4, 5, 6])('seed %i: still passes with 0 points and no collision', (seed) => {
    const { sim } = runDrive(seed, 'careful');
    expect(sim.points).toBe(0);
    expect(sim.autoFail).toBeNull();
    expect(sim.outcome).toBe('finished');
  });
});
