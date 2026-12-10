import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockGeometry } from '../src/render/houseGeometry';
import type { HouseModelInfo } from '../src/render/houseLayout';
import { boundingRect, layoutRealBuildings, REAL_LAYOUT } from '../src/render/realLayout';
import { layoutRealTrees } from '../src/render/realTrees';
import type { TreeSpecies } from '../src/render/treeLayout';
import { phase0World } from '../src/world';
import { buildStreetLaneGraph } from '../src/world/streetLaneGraph';
import { STREET_SCENERY, streetFurnitureOf, streetParkedCars } from '../src/world/streetScenery';
import { buildStreetSurface } from '../src/world/streetSurface';
import type { StreetWorld } from '../src/world/streetWorld';

// R8 stage (d): buildings on real footprints, trees, street furniture and parked cars on the real curbs.

type P2 = [number, number];
const world = JSON.parse(readFileSync(new URL('../src/world/saskatoon.json', import.meta.url), 'utf8')) as StreetWorld;
const surface = buildStreetSurface(world, buildStreetLaneGraph(world));
const model = (name: string, w: number, d: number): HouseModelInfo => ({ name, x0: -w / 2, x1: w / 2, z0: -d, z1: 1, height: 6, garage: null, carport: null, kinds: [] });
const models = [model('deep', 8, 12), model('square', 10, 9), model('wide', 14, 8)];
const species: TreeSpecies[] = [
  { variant: 'elm-a', kind: 'elm', size: 'large', height: 12, crownRadius: 5, crownBase: 3, trunkRadius: 0.3 },
  { variant: 'maple-a', kind: 'maple', size: 'medium', height: 8, crownRadius: 3.5, crownBase: 2, trunkRadius: 0.2 },
  { variant: 'spruce-a', kind: 'spruce', size: 'medium', height: 9, crownRadius: 2.2, crownBase: 0.5, trunkRadius: 0.2 },
];

describe('the pieces', () => {
  it('finds the rectangle round a turned footprint', () => {
    // 10 by 4, turned 30 degrees about (5, 5).
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const poly = ([[-5, -2], [5, -2], [5, 2], [-5, 2]] as P2[]).map(([x, z]): P2 => [5 + x * c - z * s, 5 + x * s + z * c]);
    const r = boundingRect(poly);
    expect(r.c[0]).toBeCloseTo(5, 6);
    expect(r.c[1]).toBeCloseTo(5, 6);
    expect([r.hu, r.hv].sort((a, b) => a - b).map((v) => +v.toFixed(6))).toEqual([2, 5]);
  });

  it('pushes an outline up into walls, windows and a roof', () => {
    const square: P2[] = [[-10, -6], [10, -6], [10, 6], [-10, 6]];
    const full = blockGeometry(square, 9, 3), plain = blockGeometry(square, 9, 3, { plain: true });
    full.computeBoundingBox();
    expect(full.boundingBox!.max.y).toBeCloseTo(9.3, 5);
    expect(full.boundingBox!.min.y).toBe(0);
    expect(plain.getIndex()!.count / 3).toBe(4 * 2 * 2 + 2);
    expect(full.getIndex()!.count).toBeGreaterThan(plain.getIndex()!.count * 3);
    const doors = blockGeometry(square, 9, 3, { doors: true, front: { a: square[0]!, b: square[1]! } });
    expect(doors.getIndex()!.count).toBeGreaterThan(full.getIndex()!.count);
    // Every wall faces out: no normal points toward the middle.
    const pos = full.getAttribute('position'), nor = full.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) if (Math.abs(nor.getY(i)) < 0.5) expect(pos.getX(i) * nor.getX(i) + pos.getZ(i) * nor.getZ(i)).toBeGreaterThan(0);
  });
});

describe('buildings on the real footprints', () => {
  const layout = layoutRealBuildings(world, surface, models);
  const count = (kind: string): number => world.buildings.filter((b) => b.kind === kind && b.area >= REAL_LAYOUT.minArea).length;

  it('builds every footprint that is not a shed', () => {
    expect(layout.houses.length).toBeGreaterThan(850);
    expect(layout.houses.length).toBeLessThanOrEqual(count('house'));
    expect(layout.garages.length).toBeGreaterThan(400);
    expect(layout.blocks.length).toBe(count('block') + 1);
    expect(layout.blocks.filter((b) => b.exam)).toHaveLength(1);
    expect(layout.skipped).toBeLessThan(200);
    expect(layout.houses.length + layout.garages.length + layout.blocks.length + layout.skipped).toBe(world.buildings.length);
  });

  it('keeps each house model inside its limits and on its own footprint', () => {
    const byWay = new Map(world.buildings.map((b) => [`osm-${b.osmWay}`, b]));
    for (const h of layout.houses) {
      expect(h.scale).toBeGreaterThanOrEqual(REAL_LAYOUT.minScale);
      expect(h.scale).toBeLessThanOrEqual(REAL_LAYOUT.maxScale);
      const rect = boundingRect(byWay.get(h.lotId)!.poly.map((p): P2 => [p[0], p[1]]));
      const m = models.find((x) => x.name === h.model)!;
      // The model's origin is on its front wall line: within half its own depth (and a stoop) of the footprint's middle.
      expect(Math.hypot(h.x - rect.c[0], h.z - rect.c[1])).toBeLessThan(((m.z1 - m.z0) / 2 + (m.x1 - m.x0) / 2) * h.scale + 0.01);
    }
    expect(new Set(layout.houses.map((h) => h.model)).size).toBe(models.length);
  });

  it('faces houses toward a street: the front wall is nearer the road than the back', () => {
    let right = 0, n = 0;
    for (const h of layout.houses.filter((x) => !x.backdrop)) {
      const f: P2 = [Math.sin(h.rotation), Math.cos(h.rotation)];
      const front = surface.curbDistance([h.x + f[0] * 2, h.z + f[1] * 2]), back = surface.curbDistance([h.x - f[0] * 8, h.z - f[1] * 8]);
      if (!Number.isFinite(front) || !Number.isFinite(back)) continue;
      n++;
      if (front < back) right++;
    }
    expect(n).toBeGreaterThan(300);
    expect(right / n).toBeGreaterThan(0.8);
  });

  it('gives garages a door toward a back lane where there is one, in shared sizes', () => {
    for (const g of layout.garages) {
      expect(g.width % REAL_LAYOUT.garageStep).toBe(0);
      expect(g.width).toBeGreaterThanOrEqual(REAL_LAYOUT.garageMin);
      expect(g.depth).toBeLessThanOrEqual(REAL_LAYOUT.garageMax);
    }
    expect(new Set(layout.garages.map((g) => `${g.width}x${g.depth}`)).size).toBeLessThan(170);
  });

  it('stands nothing on the road', () => {
    const on = [...layout.houses, ...layout.garages, ...layout.blocks].filter((b) => !b.backdrop && surface.inRoad([b.x, b.z]));
    expect(on.length).toBeLessThanOrEqual(3);
  });

  it('marks the exam centre and gives it a front on 2nd Ave N', () => {
    const exam = layout.blocks.find((b) => b.exam)!;
    expect(Math.hypot(exam.x, exam.z)).toBeLessThan(40);
    // Its front is a long wall that looks out at the street the test starts on.
    const a = exam.front.a, b = exam.front.b, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const out: P2 = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    const mid: P2 = [exam.x + (a[0] + b[0]) / 2, exam.z + (a[1] + b[1]) / 2];
    expect(l).toBeGreaterThan(10);
    expect(out[0] * (world.start.x - mid[0]) + out[1] * (world.start.z - mid[1])).toBeGreaterThan(0);
    expect(surface.inRoad([mid[0] + out[0] * 12, mid[1] + out[1] * 12], 6)).toBe(true);
  });
});

describe('what stands along the streets', () => {
  const cars = streetParkedCars(world, surface, phase0World.parkingPlan);
  const furniture = streetFurnitureOf(world, surface, phase0World.furniturePlan);
  const trees = layoutRealTrees(world, surface, species);

  it('parks cars on the asphalt at the curb, clear of curb cuts, the start and each other', () => {
    expect(cars.length).toBeGreaterThan(150);
    expect(cars.length).toBeLessThan(1500);
    for (const c of cars) {
      expect(surface.inRoad([c.x, c.z]), `${c.x.toFixed(0)}, ${c.z.toFixed(0)}`).toBe(true);
      expect(surface.curbDistance([c.x, c.z])).toBeLessThan(c.width / 2 + phase0World.parkingPlan.curbGap + 0.6);
      expect(Math.hypot(c.x - world.start.x, c.z - world.start.z)).toBeGreaterThan(10);
      for (const o of surface.openings) expect(Math.hypot(c.x - (o.a[0] + o.b[0]) / 2, c.z - (o.a[1] + o.b[1]) / 2)).toBeGreaterThan(2.5);
    }
    const sorted = [...cars].sort((a, b) => a.x - b.x);
    for (let i = 0; i < sorted.length; i++) for (let k = i + 1; k < sorted.length && sorted[k]!.x - sorted[i]!.x < 3; k++) expect(Math.hypot(sorted[k]!.x - sorted[i]!.x, sorted[k]!.z - sorted[i]!.z)).toBeGreaterThan(1.9);
  });

  it('parks the same cars every time', () => {
    expect(streetParkedCars(world, surface, phase0World.parkingPlan)).toEqual(cars);
  });

  it('stands lights, hydrants and poles off the road', () => {
    expect(furniture.lights.length).toBeGreaterThan(300);
    expect(furniture.hydrants.length).toBeGreaterThan(40);
    expect(furniture.poles.length).toBeGreaterThan(100);
    for (const p of [...furniture.lights, ...furniture.hydrants]) expect(surface.inRoad([p.x, p.z])).toBe(false);
    // Street lights stand at the curb; the short ones are the park-path lamps the map has (A1), wherever they are.
    const path = furniture.lights.filter((p) => p.height === STREET_SCENERY.pathLampHeight);
    expect(path.length).toBeLessThan(40);
    // The ones the map has stand where the map says, up to STREET_SCENERY.mapLampCurb from a curb.
    const mapped = (p: { x: number; z: number }): boolean => (world.lamps ?? []).some((m) => Math.hypot(m[0] - p.x, m[1] - p.z) < 3);
    for (const p of furniture.lights) if (!path.includes(p)) expect(surface.curbDistance([p.x, p.z])).toBeLessThan(mapped(p) ? STREET_SCENERY.mapLampCurb + 0.01 : 2);
  });

  it('plants boulevard rows, the map\'s own trees and the parks, never on a road or a drive', () => {
    const by = (role: string): number => trees.filter((t) => t.role === role).length;
    expect(by('boulevard')).toBeGreaterThan(1200);
    expect(by('fill')).toBeGreaterThan(50);
    expect(trees.length).toBeLessThan(5000);
    for (const t of trees) {
      expect(surface.drivable([t.x, t.z]), `${t.x.toFixed(0)}, ${t.z.toFixed(0)}`).toBe(false);
      expect(t.scale).toBeGreaterThan(0.4);
      expect(t.scale).toBeLessThan(2);
    }
    expect(layoutRealTrees(world, surface, species)).toEqual(trees);
  });
});
