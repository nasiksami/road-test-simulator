import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { footprint, layoutLots, type HouseModelInfo } from '../src/render/houseLayout';
import { lotPads } from '../src/render/streetGeometry';
import { layoutTrees, sightViolations, treeSize, type TreePlacement, type TreeSpecies } from '../src/render/treeLayout';
import { phase0World as W } from '../src/world';
import type { Rect } from '../src/world/types';

/** Mesh extras from a built model file (the JSON chunk of the glb). */
const meshes = (file: string): Array<{ name: string; extras: Record<string, unknown> }> => {
  const glb = readFileSync(new URL(`../public/assets/models/${file}`, import.meta.url));
  const length = glb.readUInt32LE(12);
  return JSON.parse(glb.subarray(20, 20 + length).toString('utf8')).meshes;
};

const models = meshes('houses.glb').filter((m) => !m.extras.lodOf).map((m) => ({ name: m.name, ...m.extras }) as HouseModelInfo);
const species = meshes('trees.glb')
  .filter((m) => m.extras.level === 0 && m.extras.part === 'leaves')
  .map((m) => m.extras as unknown as TreeSpecies);
const bySpecies = new Map(species.map((s) => [s.variant, s]));
const houses = layoutLots(W, models);
const trees = layoutTrees(W, houses, models, species);
const kindOf = (t: TreePlacement) => bySpecies.get(t.variant)!.kind;
const dist = (x: number, z: number, r: Rect) => Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));

describe('tree species from the tree file', () => {
  it('has all four kinds, each with sizes measured', () => {
    expect(new Set(species.map((s) => s.kind))).toEqual(new Set(['elm', 'spruce', 'maple', 'lilac']));
    for (const s of species) {
      expect(s.height, s.variant).toBeGreaterThan(0.5);
      expect(s.crownRadius, s.variant).toBeGreaterThan(0.2);
      expect(s.trunkRadius, s.variant).toBeGreaterThan(0);
      expect(s.crownBase, s.variant).toBeLessThan(s.height);
    }
  });
});

describe('tree layout', () => {
  it('is deterministic', () => {
    expect(layoutTrees(W, houses, models, species)).toEqual(trees);
  });

  it('uses every role, with the right kind for each', () => {
    const roles = new Set(trees.map((t) => t.role));
    expect(roles).toEqual(new Set(['boulevard', 'front', 'back', 'shrub', 'hedge', 'fill']));
    for (const t of trees) {
      const kind = kindOf(t);
      if (t.role === 'boulevard') expect(kind).toBe('elm');
      else if (t.role === 'shrub' || t.role === 'hedge') expect(kind).toBe('lilac');
      else expect(['maple', 'spruce']).toContain(kind);
    }
    expect(trees.filter((t) => t.role === 'boulevard').length).toBeGreaterThan(200);
  });

  it('never gives two boulevard neighbours the same look', () => {
    const rows = new Map<string, TreePlacement[]>();
    for (const t of trees) if (t.row) rows.set(t.row, [...(rows.get(t.row) ?? []), t]);
    expect(rows.size).toBe(8);
    for (const [id, row] of rows) {
      for (let i = 1; i < row.length; i++) {
        const a = row[i - 1]!, b = row[i]!;
        const heightDiff = Math.abs(b.scale - a.scale) / a.scale;
        const turn = Math.abs(((b.rotation - a.rotation + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        expect(heightDiff, `${id} #${i} height`).toBeGreaterThan(0.059);
        expect(turn, `${id} #${i} rotation`).toBeGreaterThan((49.9 * Math.PI) / 180);
      }
    }
  });

  it('mirrors every second or third boulevard elm', () => {
    const [lo, hi] = W.treePlan.boulevard.mirrorEvery;
    const rows = new Map<string, TreePlacement[]>();
    for (const t of trees) if (t.row) rows.set(t.row, [...(rows.get(t.row) ?? []), t]);
    for (const [id, row] of rows) {
      let since = 0, first = true;
      for (const t of row) {
        since++;
        if (!t.mirror) continue;
        // The first gap starts part-way into a count; after that every gap is in the range.
        if (!first) expect(since, id).toBeGreaterThanOrEqual(lo);
        expect(since, id).toBeLessThanOrEqual(hi);
        since = 0;
        first = false;
      }
      expect(since, `${id} ends with a long unmirrored run`).toBeLessThan(hi);
    }
  });

  it('plants boulevard elms of every age, mostly middle-aged, with slimmer trunks on young ones', () => {
    const elms = trees.filter((t) => t.role === 'boulevard');
    const elm = species.find((s) => s.kind === 'elm')!;
    const heights = elms.map((t) => treeSize(t, elm).height);
    const [young, middle, mature] = W.treePlan.boulevard.ages;
    const inRange = (h: number, [a, b]: [number, number]) => h >= a * 0.95 - 1e-6 && h <= b * 1.05 + 1e-6;
    const share = (g: typeof young) => heights.filter((h) => inRange(h, g!.height)).length / heights.length;
    expect(share(middle)).toBeGreaterThan(0.45);
    expect(share(young)).toBeGreaterThan(0.1);
    expect(share(mature)).toBeGreaterThan(0.06);
    expect(share(mature)).toBeLessThan(share(middle));
    // Trunk girth at the base follows size: the slimmest is under 60% of the thickest.
    const trunks = elms.map((t) => treeSize(t, elm).trunk);
    expect(Math.min(...trunks) / Math.max(...trunks)).toBeLessThan(0.6);
  });

  it('keeps stretch and lean in their ranges', () => {
    for (const t of trees) {
      const range = t.role === 'boulevard' ? W.treePlan.boulevard : W.treePlan.variety;
      const s = Math.max(t.stretch, 1 / t.stretch);
      expect(s).toBeGreaterThanOrEqual(1);
      expect(s).toBeLessThanOrEqual(Math.max(range.stretch[1], 1 / range.stretch[0]) + 1e-9);
      expect(t.lean).toBeGreaterThanOrEqual(range.lean[0]);
      expect(t.lean).toBeLessThanOrEqual(range.lean[1]);
    }
    expect(trees.some((t) => t.mirror && t.role !== 'boulevard')).toBe(true);
  });

  it('keeps every corner triangle and line of sight clear', () => {
    expect(sightViolations(W, trees, bySpecies)).toEqual([]);
  });

  it('keeps boulevard trunks off driveways and lanes', () => {
    const clear = W.treePlan.boulevard.drivewayClear;
    for (const t of trees.filter((t) => t.role === 'boulevard')) {
      const trunk = treeSize(t, bySpecies.get(t.variant)!).trunk;
      const ns = t.row!.startsWith('ns');
      const along = ns ? t.z : t.x;
      for (const lot of W.lots) {
        if (!lot.driveway) continue;
        const onRoad = ns ? lot.faces === 'east' || lot.faces === 'west' : lot.faces === 'north' || lot.faces === 'south';
        const sameSide = ns ? Math.sign(lot.x0 + lot.x1) === Math.sign(t.x) : Math.sign(lot.z0 + lot.z1) === Math.sign(t.z);
        if (!onRoad || !sameSide) continue;
        const gap = Math.max(lot.driveway.from - along, along - lot.driveway.to);
        expect(gap, `${t.row} tree at ${along.toFixed(1)} vs ${lot.id}`).toBeGreaterThanOrEqual(clear + trunk - 1e-6);
      }
      for (const lane of W.lanes) {
        if (ns || Math.sign(lane.z0 + lane.z1) !== Math.sign(t.z)) continue;
        expect(Math.max(lane.x0 - t.x, t.x - lane.x1), `${t.row} tree at ${t.x.toFixed(1)} vs lane`).toBeGreaterThanOrEqual(clear + trunk - 1e-6);
      }
    }
  });

  it('keeps yard trunks off driveways, pads and buildings', () => {
    const pads = W.lots.flatMap((l) => lotPads(W, l));
    const byName = new Map(models.map((m) => [m.name, m]));
    const buildings = [
      ...houses.houses.map((h) => { const m = byName.get(h.model)!; return footprint(h, m.x0, m.x1, m.z0, m.z1, h.mirror); }),
      ...houses.garages.map((g) => footprint(g, -g.width / 2, g.width / 2, -g.depth, 0)),
    ];
    for (const t of trees.filter((t) => t.role !== 'boulevard')) {
      const trunk = treeSize(t, bySpecies.get(t.variant)!).trunk;
      for (const p of pads) expect(dist(t.x, t.z, p), `${t.role} at ${t.x.toFixed(1)}, ${t.z.toFixed(1)} on a pad`).toBeGreaterThan(trunk);
      for (const b of buildings) expect(dist(t.x, t.z, b), `${t.role} at ${t.x.toFixed(1)}, ${t.z.toFixed(1)} in a building`).toBeGreaterThan(trunk);
    }
  });

  it('plants nothing at the pull-over marker', () => {
    const zone = { x0: 0, x1: W.road.halfWidth + W.road.curb.top + W.road.boulevard, z0: W.pullOver.farZ - W.treePlan.pullOverClear, z1: W.pullOver.nearZ + W.treePlan.pullOverClear };
    for (const t of trees) {
      const crown = treeSize(t, bySpecies.get(t.variant)!).trunk;
      expect(dist(t.x, t.z, zone), `${t.role} at ${t.x.toFixed(1)}, ${t.z.toFixed(1)}`).toBeGreaterThan(crown);
    }
  });
});

describe('sight checks catch a badly placed tree', () => {
  const elm = species.find((s) => s.kind === 'elm')!;
  const lilac = species.find((s) => s.kind === 'lilac')!;
  const at = (sp: TreeSpecies, x: number, z: number): TreePlacement => ({ variant: sp.variant, role: 'front', x, z, rotation: 0, scale: 1, spread: 1, stretch: 1, lean: 0, leanDir: 0, mirror: false, tint: 0, lotId: null, row: null });
  const H = W.road.halfWidth;

  it('reports a trunk inside a corner triangle', () => {
    expect(sightViolations(W, [at(elm, H + 3, H + 3)], bySpecies)[0]).toMatch(/corner triangle/);
  });

  it('reports a trunk between the driver and the stop sign', () => {
    const stop = W.signs.find((s) => s.kind === 'stop')!;
    const dir = stop.faceSouth ? 1 : -1;
    const eyeX = dir * W.road.laneOffset;
    // Halfway along the line from 40 m back to the sign.
    const x = (eyeX + stop.x) / 2, z = stop.z + dir * 20;
    expect(sightViolations(W, [at(elm, x, z)], bySpecies).join()).toMatch(/stop sign/);
  });

  it('reports a low shrub that hides cross traffic but not a tall elm crown above it', () => {
    const stop = W.signs.find((s) => s.kind === 'stop')!;
    const dir = stop.faceSouth ? 1 : -1;
    // On the line from the driver's eye at the stop to a car 40 m east on the cross road.
    const eye: [number, number] = [dir * W.road.laneOffset, stop.z - dir * 0.6 + dir * W.treePlan.sight.eyeBack];
    const target: [number, number] = [40, dir * W.road.laneOffset];
    const t = 0.7;
    const x = eye[0] + (target[0] - eye[0]) * t, z = eye[1] + (target[1] - eye[1]) * t;
    expect(sightViolations(W, [at(lilac, x, z)], bySpecies).join()).toMatch(/cross traffic|corner/);
    expect(sightViolations(W, [at(elm, 40, dir * (H + 25))], bySpecies)).toEqual([]);
  });

  it('accepts trees well away from the intersection', () => {
    expect(sightViolations(W, [at(elm, H + 2.5, 200), at(lilac, H + 30, -200)], bySpecies)).toEqual([]);
  });
});
