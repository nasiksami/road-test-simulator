import { describe, expect, it } from 'vitest';
import { phase0World as W } from '../src/world';
import { curbOpenings, FURNITURE_RADIUS, streetFurniture, type Road } from '../src/world/furniture';
import { blocksSignLine, distToRect, sightLines } from '../src/world/sight';

/* R5 stage (d): street furniture is laid out from data, clear of driveways, signs and every driver's view of a sign. */

const F = streetFurniture(W);
const H = W.road.halfWidth;
const lines = sightLines(W);

/** Which road and side a point beside the street belongs to, and how far along it is. */
function where(x: number, z: number): { road: Road; side: 1 | -1; along: number } {
  return Math.abs(x) < Math.abs(z) ? { road: 'ns', side: x > 0 ? 1 : -1, along: z } : { road: 'ew', side: z > 0 ? 1 : -1, along: x };
}

const posts = [
  ...F.lights.map((p) => ({ ...p, r: FURNITURE_RADIUS.light, kind: 'light' })),
  ...F.hydrants.map((p) => ({ ...p, r: FURNITURE_RADIUS.hydrant, kind: 'hydrant' })),
  ...F.mailboxes.map((p) => ({ ...p, r: FURNITURE_RADIUS.mailbox, kind: 'mailbox' })),
];

describe('street furniture', () => {
  it('has some of everything', () => {
    expect(F.lights.length).toBeGreaterThan(10);
    expect(F.hydrants.length).toBeGreaterThan(4);
    expect(F.mailboxes.length).toBe(W.furniturePlan.mailboxes.length);
    expect(F.carts.length).toBeGreaterThan(4);
    expect(F.fences.length).toBeGreaterThan(5);
    expect(F.poles.length).toBeGreaterThan(10);
  });

  it('is deterministic', () => {
    expect(streetFurniture(W)).toEqual(F);
  });

  it('keeps lights, hydrants and mailboxes behind the curb, off driveways and lane mouths', () => {
    for (const p of posts) {
      const { road, side, along } = where(p.x, p.z);
      const across = road === 'ns' ? Math.abs(p.x) : Math.abs(p.z);
      expect(across - p.r, `${p.kind} at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`).toBeGreaterThan(H);
      for (const [a, b] of curbOpenings(W, road, side)) expect(along <= a - p.r || along >= b + p.r, `${p.kind} on an opening at ${along.toFixed(1)}`).toBe(true);
    }
  });

  it('keeps clear of signs and out of every driver\'s view of a sign', () => {
    for (const p of posts) {
      for (const s of W.signs) expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(W.furniturePlan.signClear);
      expect(blocksSignLine(lines, p.x, p.z, p.r, 0.3)?.label ?? null).toBe(null);
    }
  });

  it('spaces hydrants along each street and keeps posts apart', () => {
    for (let i = 0; i < posts.length; i++) {
      for (let j = i + 1; j < posts.length; j++) {
        const a = posts[i]!, b = posts[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.r + b.r);
      }
    }
    for (let i = 0; i < F.hydrants.length; i++) {
      for (let j = i + 1; j < F.hydrants.length; j++) {
        const a = F.hydrants[i]!, b = F.hydrants[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(20);
      }
    }
  });

  it('puts carts beside a driveway, on the boulevard, never on one', () => {
    for (const c of F.carts) {
      const { road, side, along } = where(c.x, c.z);
      const openings = curbOpenings(W, road, side);
      expect(openings.some(([a, b]) => along <= a - FURNITURE_RADIUS.cart || along >= b + FURNITURE_RADIUS.cart)).toBe(true);
      expect(openings.every(([a, b]) => along <= a || along >= b)).toBe(true);
      expect(openings.some(([a, b]) => Math.min(Math.abs(along - a), Math.abs(along - b)) < 3.5), `cart at ${along.toFixed(1)} is not by a driveway`).toBe(true);
    }
  });

  it('runs fences only in back yards and never through a garage or house', () => {
    const front = H + W.road.curb.top + W.road.boulevard + W.road.sidewalk;
    for (const f of F.fences) {
      for (const [x, z] of [[f.x0, f.z0], [f.x1, f.z1], [(f.x0 + f.x1) / 2, (f.z0 + f.z1) / 2]] as const) {
        const { road } = where(x, z);
        const across = road === 'ns' ? Math.abs(x) : Math.abs(z);
        expect(across).toBeGreaterThan(front + W.furniturePlan.fences.from - 1e-6);
        for (const lot of W.lots) if (lot.garageRect) expect(distToRect(x, z, lot.garageRect)).toBeGreaterThan(0.25);
      }
    }
  });

  it('stands power poles inside the back lanes, beside the lane edge', () => {
    for (const p of F.poles) {
      const lane = W.lanes[p.lane]!;
      expect(p.x).toBeGreaterThanOrEqual(lane.x0);
      expect(p.x).toBeLessThanOrEqual(lane.x1);
      expect(p.z).toBeGreaterThanOrEqual(lane.z0);
      expect(p.z).toBeLessThanOrEqual(lane.z1);
    }
  });
});
