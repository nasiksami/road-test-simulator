import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { modelFor } from '../src/render/traffic';
import { phase0World as W } from '../src/world';

/* R6 stage (b): the moving-car models. The built file is the truth: npm run assets writes each car's size and wheel
   centres to the manifest, and the world data and renderer must agree with it. */

type Built = { id: string; length: number; width: number; height: number; wheels: Array<{ x: number; y: number; z: number; r: number }> };
const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')) as { models: Array<{ name: string; bytes: number; cars?: Built[] }> };
const traffic = manifest.models.find((m) => m.name === 'traffic');

describe('the traffic-car models', () => {
  it('are built, and small', () => {
    expect(traffic).toBeDefined();
    expect(traffic!.bytes).toBeLessThan(1_000_000);
  });

  it('match the sizes the traffic plan lists, in the same order', () => {
    const built = traffic!.cars!;
    expect(built.map((c) => c.id)).toEqual(W.trafficPlan.cars.map((c) => c.id));
    for (const c of W.trafficPlan.cars) {
      const b = built.find((x) => x.id === c.id)!;
      expect(c.length).toBeCloseTo(b.length, 2);
      expect(c.width).toBeCloseTo(b.width, 2);
    }
  });

  it('have four wheels each: front left, front right, rear left, rear right, standing on the ground', () => {
    for (const c of traffic!.cars!) {
      const [fl, fr, rl, rr] = c.wheels;
      expect(c.wheels).toHaveLength(4);
      // Front is -z, left is -x.
      expect(fl!.z).toBeLessThan(rl!.z);
      expect(fr!.z).toBeLessThan(rr!.z);
      expect(fl!.x).toBeLessThan(fr!.x);
      expect(rl!.x).toBeLessThan(rr!.x);
      for (const w of c.wheels) {
        expect(w.r).toBeGreaterThan(0.25);
        expect(w.r).toBeLessThan(0.4);
        expect(Math.abs(w.y - w.r)).toBeLessThan(0.05);
      }
    }
  });

  it('every car id gets a model, and any run of as many ids as there are models uses every model', () => {
    const n = W.trafficPlan.cars.length;
    for (let start = -10; start < 30; start++) {
      const run = new Set<number>();
      for (let id = start; id < start + n; id++) {
        const m = modelFor(id, n);
        expect(m).toBeGreaterThanOrEqual(0);
        expect(m).toBeLessThan(n);
        run.add(m);
      }
      expect(run.size).toBe(n);
    }
  });

  it('the traffic plan has paint colours as sRGB hex', () => {
    expect(W.trafficPlan.colours.length).toBeGreaterThanOrEqual(4);
    for (const c of W.trafficPlan.colours) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });
});
