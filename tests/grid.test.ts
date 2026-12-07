import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { phase0World as G } from '../src/world';
import { intersectionAt, keptLots, ownsRoad, townCurbClearance, townLots, zRange } from '../src/world/grid';
import { halfWidthOf } from '../src/world/curbs';
import { FURNITURE_RADIUS, townFurniture, townSignLines } from '../src/world/furniture';
import { rectanglesOverlap, townParkedCars, type ParkedCar } from '../src/world/parking';
import { blocksSignLine, signFacing } from '../src/world/sight';
import { buildStreetGeometry, townStreetGeometry } from '../src/render/streetGeometry';
import { townLayout, type HouseModelInfo } from '../src/render/houseLayout';
import { sightViolations, townTrees, treeSize, type TreeSpecies } from '../src/render/treeLayout';
import type { GridIntersection } from '../src/world/types';

/* R6 stage (a0): the town is three intersections along WILLOW AVE. Each is laid out as if it stood alone and the
   results are joined at seams; these tests check the joins. (The road test intersection itself is guarded by
   worldGuard.test.ts and its own layout tests, which read the same World as before.) */

const byId = (id: string): GridIntersection => G.intersections.find((g) => g.id === id)!;
const meshes = (file: string): Array<{ name: string; extras: Record<string, unknown> }> => {
  const glb = readFileSync(new URL(`../public/assets/models/${file}`, import.meta.url));
  const length = glb.readUInt32LE(12);
  return JSON.parse(glb.subarray(20, 20 + length).toString('utf8')).meshes;
};
const models = meshes('houses.glb').filter((m) => !m.extras.lodOf).map((m) => ({ name: m.name, ...m.extras }) as HouseModelInfo);
const species = meshes('trees.glb').filter((m) => m.extras.level === 0 && m.extras.part === 'leaves').map((m) => m.extras as unknown as TreeSpecies);
const bySpecies = new Map(species.map((s) => [s.variant, s]));

describe('the town', () => {
  it('has the road test intersection at the origin and two more to the north, 220 m apart', () => {
    expect(G.intersections.map((g) => [g.id, g.z, g.street])).toEqual([
      ['prairie', 0, 'PRAIRIE ST'], ['aspen', -220, 'ASPEN ST'], ['harvest', -440, 'HARVEST DR'],
    ]);
    expect(G.route).toBe('prairie');
    // The World the simulation reads is the road test intersection's own, signs and all.
    expect(G.signs).toEqual(byId('prairie').signs);
    expect(G.lots).toEqual(byId('prairie').local.lots);
  });

  it('gives each seam to exactly one intersection (ranges meet end to end)', () => {
    for (let i = 1; i < G.intersections.length; i++) {
      const south = G.intersections[i - 1]!, north = G.intersections[i]!;
      for (const k of ['road', 'east', 'west'] as const) expect(zRange(G, south, k)[0]).toBe(zRange(G, north, k)[1]);
    }
  });

  it('never overlaps two lots, across intersections too', () => {
    const lots = townLots(G).map((e) => e.lot);
    expect(new Set(lots.map((l) => l.id)).size).toBe(lots.length);
    for (let i = 0; i < lots.length; i++) {
      for (let j = i + 1; j < lots.length; j++) {
        const a = lots[i]!, b = lots[j]!;
        const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.01 && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 0.01;
        expect(overlap, `${a.id} and ${b.id}`).toBe(false);
      }
    }
    // Every intersection keeps a full neighbourhood.
    for (const g of G.intersections) expect(keptLots(G, g).length, g.id).toBeGreaterThan(90);
  });

  it('meets the curbs at every seam: the distance to the curb is the same on both sides of the line', () => {
    for (const g of G.intersections.slice(1)) {
      for (const k of ['road', 'east', 'west'] as const) {
        const z = zRange(G, g, k)[1];
        for (let x = -14; x <= 14; x += 0.5) {
          expect(Math.abs(townCurbClearance(G, x, z - 0.01) - townCurbClearance(G, x, z + 0.01)), `x ${x} at ${k} seam ${z}`).toBeLessThan(0.05);
        }
      }
    }
  });
});

describe('the new intersections', () => {
  it('makes ASPEN ST an all-way stop: a stop sign facing each of the four approaches, and four stop lines', () => {
    for (const id of ['aspen', 'harvest']) {
      const g = byId(id);
      expect(g.local.control).toEqual({ kind: 'allWayStop' });
      const stops = g.signs.filter((s) => s.kind === 'stop');
      expect(new Set(stops.map(signFacing)), id).toEqual(new Set(['north', 'south', 'east', 'west']));
      expect(buildStreetGeometry(g.local).decals.filter((d) => d.kind === 'stopLine').length, id).toBe(4);
    }
    // The road test intersection keeps its two-way stop: two stop lines, on the cross street... as before.
    expect(buildStreetGeometry(byId('prairie').local).decals.filter((d) => d.kind === 'stopLine').length).toBe(2);
  });

  it('makes HARVEST DR a collector: two lanes each way, no parking, wider than the residential streets', () => {
    const g = byId('harvest');
    expect(halfWidthOf(g.local, 'ew')).toBeCloseTo(7.3, 9);
    expect(g.local.crossRoad).toMatchObject({ lanes: 2, parking: false, centreLine: 'doubleYellow' });
    expect(townParkedCars(G).filter((c) => Math.abs(Math.sin(c.heading)) > 0.5 && ownsRoad(G, g, c.z))).toEqual([]);
    // A corner is held for the strip mall (stage (e)); no lot is laid there.
    expect(g.local.reserved?.length).toBe(1);
    for (const r of g.local.reserved!) {
      for (const l of keptLots(G, g)) expect(l.x1 <= r.x0 || l.x0 >= r.x1 || l.z1 <= r.z0 || l.z0 >= r.z1, l.id).toBe(true);
    }
  });
});

describe('the town at the seams', () => {
  const cars = townParkedCars(G);
  const F = townFurniture(G);
  const posts = [
    ...F.lights.map((p) => ({ ...p, r: FURNITURE_RADIUS.light, kind: 'light' })),
    ...F.hydrants.map((p) => ({ ...p, r: FURNITURE_RADIUS.hydrant, kind: 'hydrant' })),
    ...F.mailboxes.map((p) => ({ ...p, r: FURNITURE_RADIUS.mailbox, kind: 'mailbox' })),
    ...F.carts.map((p) => ({ ...p, r: FURNITURE_RADIUS.cart, kind: 'cart' })),
  ];
  const signs = G.intersections.flatMap((g) => g.signs.map((s) => ({ ...s, z: s.z + g.z })));
  const lines = townSignLines(G).flatMap((s) => s.lines);

  it('gives every intersection its community mailboxes, on its own blocks', () => {
    for (const g of G.intersections) {
      const own = F.mailboxes.filter((m) => intersectionAt(G, m.z) === g);
      expect(own.length, g.id).toBe(g.local.furniturePlan.mailboxes.length);
      expect(own.length, g.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('never overlaps two parked cars, and parks only in a parking lane', () => {
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) expect(rectanglesOverlap(cars[i]!, cars[j]!), `${i} ${j}`).toBe(false);
    }
    for (const c of cars as ParkedCar[]) expect(townCurbClearance(G, c.x, c.z), `car at ${c.x.toFixed(1)}, ${c.z.toFixed(1)}`).toBeGreaterThan(c.width / 2 - 0.05);
    expect(cars.filter((c) => c.z < -180).length).toBeGreaterThan(20);
  });

  it('keeps every post behind the curb, apart from the others, clear of every sign and every driver\'s view of one', () => {
    expect(posts.filter((p) => p.z < -180).length).toBeGreaterThan(15);
    for (const p of posts) {
      const label = `${p.kind} at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`;
      expect(townCurbClearance(G, p.x, p.z), label).toBeLessThan(-p.r);
      for (const s of signs) expect(Math.hypot(s.x - p.x, s.z - p.z), label).toBeGreaterThan(G.furniturePlan.signClear);
      // Carts (a metre tall, beside a driveway) were never held to the sign lines (R5); the posts are.
      if (p.kind !== 'cart') expect(blocksSignLine(lines, p.x, p.z, p.r, 0.3)?.label ?? null, label).toBe(null);
    }
    for (let i = 0; i < posts.length; i++) {
      for (let j = i + 1; j < posts.length; j++) {
        const a = posts[i]!, b = posts[j]!;
        if (a.kind === 'cart' && b.kind === 'cart') continue;   // a household's carts stand side by side
        expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.kind} ${a.x}, ${a.z} and ${b.kind} ${b.x}, ${b.z}`).toBeGreaterThan(a.r + b.r);
      }
    }
  });

  it('keeps every tree out of every intersection\'s corner triangles and views, and trunks apart', () => {
    const houses = townLayout(G, models);
    const trees = townTrees(G, houses, models, species);
    expect(trees.filter((t) => t.z < -180).length).toBeGreaterThan(500);
    for (const g of G.intersections) {
      const local = trees.map((t) => ({ ...t, z: t.z - g.z })).filter((t) => Math.abs(t.z) < 150);
      expect(sightViolations({ ...g.local, signs: g.signs }, local, bySpecies), g.id).toEqual([]);
    }
    // Sorted by x, so only near neighbours are compared.
    const sorted = trees.map((t) => ({ t, trunk: treeSize(t, bySpecies.get(t.variant)!).trunk })).sort((a, b) => a.t.x - b.t.x);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length && sorted[j]!.t.x - sorted[i]!.t.x < 2; j++) {
        const a = sorted[i]!, b = sorted[j]!;
        expect(Math.hypot(a.t.x - b.t.x, a.t.z - b.t.z), `trees at ${a.t.x.toFixed(1)}, ${a.t.z.toFixed(1)}`).toBeGreaterThan(a.trunk + b.trunk);
      }
    }
  });

  it('builds the street for the whole town, its paint inside each intersection\'s own road', () => {
    const s = townStreetGeometry(G);
    const zs = s.asphalt.positions.filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeLessThan(-440 - 100);
    expect(Math.max(...zs)).toBeGreaterThan(100);
    expect(s.decals.filter((d) => d.kind === 'stopLine').length).toBe(2 + 4 + 4);
  });
});
