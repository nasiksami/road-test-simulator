import { describe, expect, it } from 'vitest';
import { phase0World as W } from '../src/world';
import { noParkingStretches, parkedCars, rectanglesOverlap, type ParkedCar } from '../src/world/parking';
import { curbOpenings, streetFurniture, type Road } from '../src/world/furniture';
import { runDrive } from './drivers';

/* R5 stage (d): cars parked at the curb. They are data the sim and the renderer share, and they are solid. */

const H = W.road.halfWidth;
const cars = parkedCars(W);
const { hydrants } = streetFurniture(W);

function roadOf(p: ParkedCar): { road: Road; side: 1 | -1; along: number; across: number } {
  const ns = Math.abs(Math.sin(p.heading)) < 0.5;
  return ns
    ? { road: 'ns', side: p.x > 0 ? 1 : -1, along: p.z, across: Math.abs(p.x) }
    : { road: 'ew', side: p.z > 0 ? 1 : -1, along: p.x, across: Math.abs(p.z) };
}

describe('parked cars', () => {
  it('fills both streets with a reasonable number of cars from both models', () => {
    expect(cars.length).toBeGreaterThan(20);
    expect(cars.length).toBeLessThan(120);
    expect(new Set(cars.map((c) => c.model)).size).toBe(W.parkingPlan.models.length);
    expect(new Set(cars.map((c) => c.colour)).size).toBeGreaterThan(4);
  });

  it('is deterministic', () => {
    expect(parkedCars(W)).toEqual(cars);
  });

  it('parks inside the parking lane, clear of the curb and the driving lane, facing the way traffic flows', () => {
    for (const c of cars) {
      const { road, side, across } = roadOf(c);
      expect(across + c.width / 2).toBeLessThanOrEqual(H - W.parkingPlan.curbGap + 1e-9);
      expect(across - c.width / 2).toBeGreaterThan(W.road.laneOffset + 0.5);
      // Traffic keeps right: east side of the ns road runs north (heading 0), south side of the ew road runs east.
      const want = road === 'ns' ? (side > 0 ? 0 : Math.PI) : side > 0 ? Math.PI / 2 : -Math.PI / 2;
      expect(c.heading).toBeCloseTo(want, 9);
    }
  });

  it('never overlaps another parked car', () => {
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) expect(rectanglesOverlap(cars[i]!, cars[j]!)).toBe(false);
    }
  });

  it('never blocks a driveway, lane mouth, hydrant, corner, the pull-over zone, the start or a no-parking stretch', () => {
    for (const c of cars) {
      const { road, side, along } = roadOf(c);
      const a0 = along - c.length / 2, a1 = along + c.length / 2;
      for (const [b0, b1] of noParkingStretches(W, road, side, hydrants)) {
        expect(a1 <= b0 + 1e-9 || a0 >= b1 - 1e-9, `${road} ${side} car at ${along.toFixed(1)} in [${b0.toFixed(1)}, ${b1.toFixed(1)}]`).toBe(true);
      }
      for (const [o0, o1] of curbOpenings(W, road, side)) expect(a1 <= o0 || a0 >= o1).toBe(true);
    }
  });

  it('keeps the Saskatoon bylaw distances from the crosswalks and corners (15 m before a marked crosswalk, 10 m after any crossing and from a corner)', () => {
    // Numbers from the bylaw, written out here rather than read from the plan, so the plan cannot drift below them.
    const BEFORE_MARKED = 15, AFTER = 10, CORNER = 10;
    const crossing = W.crosswalk.nearZ, cornerEnd = H + W.road.cornerRadius;
    let nearest = Infinity;
    for (const c of cars) {
      const { road, side, along } = roadOf(c);
      const near = Math.abs(along) - c.length / 2;   // the car's end nearest the intersection
      nearest = Math.min(nearest, near);
      // Traffic keeps right: a car is approaching when its own heading points toward the intersection.
      const forward = road === 'ns' ? -Math.cos(c.heading) : Math.sin(c.heading);
      const approaching = Math.sign(forward) === -Math.sign(along);
      const marked = W.crosswalk.marked.includes(road);
      const label = `${road} side ${side} car at ${along.toFixed(1)}`;
      expect(near - crossing, label).toBeGreaterThanOrEqual((approaching && marked ? BEFORE_MARKED : AFTER) - 1e-9);
      expect(near - cornerEnd, label).toBeGreaterThanOrEqual(CORNER - 1e-9);
    }
    // And the rule bites: the nearest car is close to the limit, not pushed far away.
    expect(nearest).toBeLessThan(cornerEnd + CORNER + 8);
  });

  it('has the pull-over zone empty', () => {
    // The pull-over zone, specifically, is empty.
    const pz = cars.filter((c) => roadOf(c).road === 'ns' && c.x > 0 && c.z + c.length / 2 > W.pullOver.farZ && c.z - c.length / 2 < W.pullOver.nearZ);
    expect(pz).toEqual([]);
  });

  it('keeps a car length clear of every hydrant', () => {
    for (const c of cars) for (const h of hydrants) expect(Math.hypot(c.x - h.x, c.z - h.z)).toBeGreaterThan(W.parkingPlan.clear.hydrant - 0.1);
  });
});

describe('rectanglesOverlap', () => {
  const a = { x: 0, z: 0, heading: 0, length: 4, width: 2 };
  it('detects overlap and separation, including when rotated', () => {
    expect(rectanglesOverlap(a, { ...a, z: 3.9 })).toBe(true);
    expect(rectanglesOverlap(a, { ...a, z: 4.1 })).toBe(false);
    expect(rectanglesOverlap(a, { ...a, x: 2.1, heading: Math.PI / 2 })).toBe(true);   // its length now runs across
    expect(rectanglesOverlap(a, { ...a, x: 3.1, heading: Math.PI / 2 })).toBe(false);
    expect(rectanglesOverlap(a, { ...a, x: 2.6, z: 2.6, heading: Math.PI / 4 })).toBe(false);
  });
});

describe('hitting a parked car', () => {
  it('passes the careful drive, which keeps to its lane', () => {
    const { sim } = runDrive(1, 'careful');
    expect(sim.outcome).toBe('finished');
    expect(sim.events.map((e) => e.ruleId)).not.toContain('collision.parked');
  });

  it('fails the drive that keeps to the middle of the parking lane', () => {
    const { sim } = runDrive(1, 'careful', { laneX: H - W.parkingPlan.curbGap - 0.9 });
    expect(sim.outcome).toBe('failed');
    expect(sim.autoFail).toBe('Struck a parked vehicle');
    expect(sim.events.map((e) => e.ruleId)).toContain('collision.parked');
  });
});

describe('the parked-car models', () => {
  it('match the sizes the parking plan uses (the built file is the truth: npm run assets writes it to the manifest)', async () => {
    const { readFileSync } = await import('node:fs');
    const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')) as { models: Array<{ name: string; cars?: Array<{ id: string; length: number; width: number }> }> };
    const built = manifest.models.find((m) => m.name === 'parked')?.cars ?? [];
    expect(built.map((c) => c.id)).toEqual(W.parkingPlan.models.map((m) => m.id));
    for (const m of W.parkingPlan.models) {
      const b = built.find((c) => c.id === m.id)!;
      expect(m.length).toBeCloseTo(b.length, 2);
      expect(m.width).toBeCloseTo(b.width, 2);
    }
  });
});
