import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, toggleGear } from '../src/sim/state';
import { step } from '../src/sim/step';
import { NO_INPUT, type Input } from '../src/sim/types';
import { phase0World } from '../src/world';
import { buildStreetLaneGraph } from '../src/world/streetLaneGraph';
import { buildStreetSurface } from '../src/world/streetSurface';
import type { StreetWorld } from '../src/world/streetWorld';

// R8, before stage (d): curbs the car feels, and curb cuts where a back lane meets a street.

type P2 = [number, number];
const world = JSON.parse(readFileSync(new URL('../src/world/saskatoon.json', import.meta.url), 'utf8')) as StreetWorld;
const surface = buildStreetSurface(world, buildStreetLaneGraph(world));
const ground = { drivable: (p: P2): boolean => surface.drivable(p), curbHeight: world.surfacePlan.curbHeight };

/** Drive from a pose: brake, into Drive, then the given input each tick. */
function drive(pose: { x: number; z: number; heading: number }, ticks: number, input: (i: number) => Partial<Input>, withGround = true) {
  const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan, free: { ...pose, ground: withGround ? ground : undefined } });
  startSim(s);
  for (let i = 0; i < ticks; i++) {
    if (i === 20) toggleGear(s);
    step(s, { ...NO_INPUT, ...(i < 30 ? { brake: 1 } : input(i)) });
  }
  return s;
}
const start = { x: world.start.x, z: world.start.z, heading: world.start.heading };

describe('curb cuts', () => {
  it('opens the curb wherever a back lane meets a street', () => {
    expect(surface.openings.length).toBeGreaterThan(60);
    for (const o of surface.openings) {
      const w = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]);
      expect(w).toBeGreaterThan(world.surfacePlan.backLaneWidth - 0.6);
      expect(w).toBeLessThanOrEqual(world.surfacePlan.backLaneWidth * 2 + 0.01);
      // Just beyond the middle of the gap is the drive, not a curb.
      const m: P2 = [(o.a[0] + o.b[0]) / 2 + o.n[0] * 0.8, (o.a[1] + o.b[1]) / 2 + o.n[1] * 0.8];
      expect(surface.drivable(m)).toBe(true);
      expect(surface.inRoad(m)).toBe(false);
    }
  });

  it('has one at the reversing spot on Princess St', () => {
    const near = surface.openings.filter((o) => Math.hypot(o.a[0] - 505, o.a[1] + 193.5) < 40);
    expect(near.length).toBeGreaterThan(0);
  });

  it('leaves the curb whole everywhere else', () => {
    // A metre outside a curb, away from any opening, is not somewhere to drive.
    let checked = 0;
    for (const line of surface.curbs.filter((_, i) => i % 9 === 0)) {
      const k = Math.floor(line.length / 2);
      const a = line[k - 1], b = line[k];
      if (!a || !b) continue;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d < 0.5) continue;
      const p: P2 = [(a[0] + b[0]) / 2 - ((b[1] - a[1]) / d) * 1, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / d) * 1];
      if (surface.openings.some((o) => Math.hypot(o.a[0] - p[0], o.a[1] - p[1]) < 12)) continue;
      if (surface.inRoad(p)) continue;   // a median a metre wide: the other carriageway
      // The end of a back lane that stops at a street's curb without an opening (one at 323, 374, as the map has it).
      if (surface.drives.some((d) => [d.line[0]!, d.line[d.line.length - 1]!].some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 6))) continue;
      expect(surface.drivable(p), `${p[0].toFixed(0)}, ${p[1].toFixed(0)}`).toBe(false);
      checked++;
    }
    expect(checked).toBeGreaterThan(40);
  });
});

describe('curbs the car feels', () => {
  it('does nothing to a car that keeps to the road', () => {
    const s = drive(start, 600, () => ({ throttle: 0.4 }));
    expect(s.curb.hits).toBe(0);
    expect(s.events).toEqual([]);
    expect(s.curb.scrape).toBe(false);
    expect(s.curb.lift).toBe(0);
  });

  it('jolts, slows and marks a car that mounts the curb, once', () => {
    // From the curb outside the exam centre, full lock toward it.
    const input = () => ({ throttle: 0.5, steer: 1 });
    const s = drive(start, 330, input);
    const free = drive(start, 330, input, false);
    expect(s.curb.hits).toBeGreaterThan(0);
    expect(s.curb.off.some(Boolean)).toBe(true);
    expect(Math.abs(s.car.v)).toBeLessThan(Math.abs(free.car.v) - 0.3);
    expect(s.curb.lift).toBeGreaterThan(0);
    expect(s.events.map((e) => e.ruleId)).toEqual(['lane.curb']);
    expect(s.points).toBe(saskatchewan.rules.find((r) => r.id === 'lane.curb')!.points);
    expect(free.events).toEqual([]);
  });

  it('marks a second mount only after the car has been back on the road', () => {
    // Up the curb, steer back down onto the road, then up again.
    const s = drive(start, 1500, (i) => ({ throttle: 0.35, steer: i < 200 ? 1 : i < 520 ? -1 : i < 900 ? 0.15 : 1 }));
    const curbEvents = s.events.filter((e) => e.ruleId === 'lane.curb');
    expect(curbEvents.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < curbEvents.length; i++) expect(curbEvents[i]!.t - curbEvents[i - 1]!.t).toBeGreaterThan(1);
  });

  it('lets a car through a curb cut into a back lane untouched', () => {
    // Stand on the road in front of an opening, square to it, and drive in.
    const o = surface.openings.find((q) => {
      const m: P2 = [(q.a[0] + q.b[0]) / 2, (q.a[1] + q.b[1]) / 2];
      const back: P2 = [m[0] - q.n[0] * 4.5, m[1] - q.n[1] * 4.5], inLane: P2 = [m[0] + q.n[0] * 18, m[1] + q.n[1] * 18];
      const w = Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]);
      return w < world.surfacePlan.backLaneWidth + 0.3 && surface.inRoad(back, -1.2) && surface.drivable(inLane) && !surface.inRoad(inLane);
    })!;
    expect(o).toBeDefined();
    const m: P2 = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
    const s = drive({ x: m[0] - o.n[0] * 4.5, z: m[1] - o.n[1] * 4.5, heading: Math.atan2(o.n[0], -o.n[1]) }, 330, () => ({ throttle: 0.3 }));
    const moved = Math.hypot(s.car.x - (m[0] - o.n[0] * 4.5), s.car.z - (m[1] - o.n[1] * 4.5));
    expect(moved).toBeGreaterThan(5);
    expect(moved).toBeLessThan(20);
    expect(s.curb.hits).toBe(0);
    expect(s.events).toEqual([]);
  });

  it('replays exactly', () => {
    const input = () => ({ throttle: 0.5, steer: 1 });
    const a = drive(start, 400, input), b = drive(start, 400, input);
    expect([a.car.x, a.car.z, a.car.v, a.curb.hits, a.curb.pitch]).toEqual([b.car.x, b.car.z, b.car.v, b.curb.hits, b.curb.pitch]);
  });
});
