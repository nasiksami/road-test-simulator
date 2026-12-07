import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { footprint, layoutLots, lotFrame, LAYOUT, type HouseModelInfo, type HousePlacement } from '../src/render/houseLayout';
import { phase0World as W } from '../src/world';
import type { Lot, World } from '../src/world/types';

/* R5 stage (b): where houses and garages stand. The models are the real ones: their footprints are read from the
   house file `npm run assets` builds (the JSON part of the .glb, which holds each mesh's measurements). */

function readModels(): HouseModelInfo[] {
  const glb = readFileSync(new URL('../public/assets/models/houses.glb', import.meta.url));
  const length = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + length).toString('utf8')) as { meshes: Array<{ name: string; extras: Omit<HouseModelInfo, 'name'> }> };
  // The lower detail levels (R6) carry `lodOf` and are not models of their own.
  return json.meshes.filter((m) => !(m.extras as { lodOf?: string }).lodOf).map((m) => ({ name: m.name, ...m.extras }));
}

const models = readModels();
const byName = new Map(models.map((m) => [m.name, m]));
const layout = layoutLots(W, models);
const lotOf = (id: string): Lot => W.lots.find((l) => l.id === id)!;
const along = (lot: Lot, r: { x0: number; x1: number; z0: number; z1: number }): [number, number] =>
  lot.faces === 'west' || lot.faces === 'east' ? [r.z0, r.z1] : [r.x0, r.x1];
const depthSpan = (lot: Lot, r: { x0: number; x1: number; z0: number; z1: number }): [number, number] => {
  const f = lotFrame(W, lot);
  const e = f.alongZ ? [r.x0, r.x1] : [r.z0, r.z1];
  const d = e.map((v) => f.inward * (v - f.front));
  return [Math.min(...d), Math.max(...d)];
};
const houseRect = (h: HousePlacement) => {
  const m = byName.get(h.model)!;
  return footprint(h, m.x0, m.x1, m.z0, m.z1, h.mirror);
};
/** Where a model's local x lands along the frontage. */
const alongOf = (h: HousePlacement, x: number): number => {
  const r = footprint(h, x, x, 0, 0, h.mirror);
  return lotFrame(W, lotOf(h.lotId)).alongZ ? r.z0 : r.x0;
};

describe('house layout', () => {
  it('puts a house on every lot at least 12 m wide, and the school on its lot', () => {
    // The street's narrowest lots are 12.2 m; only a remainder at the far end of a frontage, out in the haze, is less.
    const width = (l: Lot): number => (l.faces === 'west' || l.faces === 'east' ? l.z1 - l.z0 : l.x1 - l.x0);
    const lots = W.lots.filter((l) => l.kind !== 'school' && width(l) >= 12);
    const housed = new Set(layout.houses.map((h) => h.lotId));
    for (const l of lots) expect(housed.has(l.id), l.id).toBe(true);
    for (const l of W.lots.filter((o) => !housed.has(o.id) && o.kind !== 'school')) expect(Math.abs(along(l, l)[0]), l.id).toBeGreaterThan(W.road.legLength + 100);
    expect(layout.school?.lotId).toBe(W.lots.find((l) => l.kind === 'school')!.id);
  });

  it('uses at least six different houses, and seldom the same one twice in a row', () => {
    const names = new Set(layout.houses.map((h) => h.model));
    expect(names.size).toBeGreaterThanOrEqual(6);
    let repeats = 0;
    for (let i = 1; i < layout.houses.length; i++) if (layout.houses[i]!.model === layout.houses[i - 1]!.model) repeats++;
    expect(repeats).toBeLessThan(layout.houses.length * 0.1);
  });

  it('keeps each house on its lot, side yards clear, front wall on the setback line', () => {
    for (const h of layout.houses) {
      const lot = lotOf(h.lotId);
      const [u0, u1] = along(lot, houseRect(h));
      const [a0, a1] = along(lot, lot);
      expect(u0, h.lotId).toBeGreaterThanOrEqual(a0 + LAYOUT.sideYard - 1e-6);
      expect(u1, h.lotId).toBeLessThanOrEqual(a1 - LAYOUT.sideYard + 1e-6);
      const origin = depthSpan(lot, { x0: h.x, x1: h.x, z0: h.z, z1: h.z });
      expect(origin[0], h.lotId).toBeCloseTo(W.lotPlan.setback, 6);
      const [, back] = depthSpan(lot, houseRect(h));
      expect(back, h.lotId).toBeLessThan(W.lotPlan.depth);
    }
  });

  it('keeps houses clear of detached garages', () => {
    for (const h of layout.houses) {
      const lot = lotOf(h.lotId);
      if (!lot.garageRect) continue;
      const [, back] = depthSpan(lot, houseRect(h));
      const [gNear] = depthSpan(lot, lot.garageRect);
      expect(back, h.lotId).toBeLessThanOrEqual(gNear - LAYOUT.garageGap + 1e-6);
    }
  });

  it('lines a garage door up with the driveway on every lot with an attached garage', () => {
    for (const h of layout.houses) {
      const lot = lotOf(h.lotId);
      if (lot.garage !== 'front' || !lot.driveway) continue;
      const centre = (lot.driveway.from + lot.driveway.to) / 2;
      const m = byName.get(h.model)!;
      const attached = layout.garages.find((g) => g.lotId === h.lotId && g.attached);
      if (m.garage) {
        expect(attached, h.lotId).toBeUndefined();
        expect(alongOf(h, (m.garage[0] + m.garage[1]) / 2), h.lotId).toBeCloseTo(centre, 3);
      } else {
        expect(attached, `${h.lotId} has neither a built-in nor a built garage`).toBeDefined();
        const g = attached!;
        expect(lotFrame(W, lot).alongZ ? g.z : g.x, h.lotId).toBeCloseTo(centre, 3);
      }
    }
  });

  it('keeps the house off the driveway that runs past it to a garage at the back', () => {
    for (const h of layout.houses) {
      const lot = lotOf(h.lotId);
      if (lot.garage !== 'drive' || !lot.driveway) continue;
      const m = byName.get(h.model)!;
      const { from, to } = lot.driveway;
      if (m.carport) {
        // The carport stands over the driveway; the rest of the house beside it.
        const c = alongOf(h, (m.carport[0] + m.carport[1]) / 2);
        expect(Math.abs(c - (from + to) / 2), h.lotId).toBeLessThan(LAYOUT.alignSlack + 1e-6);
      } else {
        const [u0, u1] = along(lot, houseRect(h));
        expect(u1 <= from - LAYOUT.driveClear + 1e-6 || u0 >= to + LAYOUT.driveClear - 1e-6, h.lotId).toBe(true);
      }
    }
  });

  it('gives every lot with a garage rectangle a detached garage facing the street or the lane', () => {
    const detached = layout.garages.filter((g) => !g.attached);
    const housed = new Set(layout.houses.map((h) => h.lotId));
    expect(detached.length).toBe(W.lots.filter((l) => l.garageRect && housed.has(l.id)).length);
    for (const g of detached) {
      const lot = lotOf(g.lotId);
      const f = lotFrame(W, lot);
      const turned = Math.abs(Math.cos(g.rotation - f.rotation) + 1) < 1e-9;   // facing away from the street
      expect(turned, g.lotId).toBe(lot.garage === 'lane');
    }
  });

  it('leaves a lot empty rather than squeeze a house onto it (a lot too narrow for any model)', () => {
    const narrow: Lot = { ...W.lots.find((l) => l.garage === 'none' || l.garage === 'lane')!, id: 'narrow' };
    narrow.z1 = narrow.z0 + 6;   // a 6 m lot: the smallest model needs about 7 m plus side yards
    const world: World = { ...W, lots: [narrow] };
    expect(layoutLots(world, models).houses).toHaveLength(0);
  });
});
