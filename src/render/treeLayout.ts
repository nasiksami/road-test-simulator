import type { Grid, GridIntersection, Rect, World } from '../world/types';
import { keptLots, ownsRoad, ownsSide } from '../world/grid';
import { halfWidthOf } from '../world/curbs';
import { distToRect, distToSegment, inCornerTriangle, sightLines, type P2 } from '../world/sight';
import { distToFences, FURNITURE_RADIUS, streetFurniture, townFurniture } from '../world/furniture';

export { sightLines, type SightLine } from '../world/sight';
import { footprint, lotFrame, type HouseModelInfo, type Layout, type TownLayout } from './houseLayout';
import { lotPads } from './streetGeometry';

/* Where trees and shrubs stand (R5 stage (c)). Pure: no Three.js, so it is tested in Node.

   - Elms line every boulevard, a trunk every 9.5 to 12.5 m, out past the haze.
   - Maples and spruce stand in front and back yards, lilacs beside houses and as hedges along front side lines.
   - The block fills behind the lots get trees too, so the skyline behind the houses is treed, not bare.
   - Nothing stands in a corner's clear-vision triangle, in a driver's view of a sign, on a driveway or lane entry,
     beside the pull-over zone, or in a building. A crown that starts lower than eye level (`treePlan.sight.height`:
     spruce, lilacs, small maples) also keeps out of the view of cross traffic from each stop line. Elm trunks may
     stand along the cross road beyond the corner triangle: a driver sees a car 80 m off between them, as on any
     treed street.
   - Every tree is sized, stretched and turned on its own, and no two neighbours in a row match. */

export type TreeKind = 'elm' | 'spruce' | 'maple' | 'lilac';
export type TreeRole = 'boulevard' | 'front' | 'back' | 'shrub' | 'hedge' | 'fill';

/** A model variant, measured by `npm run assets` (the tree file's mesh extras), at its own size. */
export interface TreeSpecies {
  variant: string;
  kind: TreeKind;
  size: 'large' | 'medium' | 'small' | null;
  height: number;
  crownRadius: number;
  crownBase: number;
  trunkRadius: number;
}

export interface TreePlacement {
  variant: string;
  role: TreeRole;
  x: number;
  z: number;
  /** Turn about the vertical (radians). */
  rotation: number;
  /** Size, as a multiple of the model's own. */
  scale: number;
  /** Crown width on top of `scale` (stretches across, not up). */
  spread: number;
  /** Width along the tree's own x over `spread` (its z width is `spread` divided by it), so crowns are not round. */
  stretch: number;
  /** Tilt from upright (radians), toward the bearing `leanDir` (radians, 0 = north, clockwise). */
  lean: number;
  leanDir: number;
  /** Mirrored left to right. */
  mirror: boolean;
  /** For colour variety, 0 to 1. */
  tint: number;
  lotId: string | null;
  /** Boulevard row this tree is in (neighbours are consecutive entries of the same row). */
  row: string | null;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}
const between = (r: () => number, [lo, hi]: readonly [number, number]): number => lo + r() * (hi - lo);

/** Sizes of a placed tree in metres. */
export function treeSize(p: Pick<TreePlacement, 'scale' | 'spread'> & { stretch?: number }, s: TreeSpecies): { trunk: number; crown: number; crownBase: number; height: number } {
  // The widest way across, for clearances.
  const wide = p.spread * Math.max(p.stretch ?? 1, 1 / (p.stretch ?? 1));
  return { trunk: s.trunkRadius * p.scale * wide, crown: s.crownRadius * p.scale * wide, crownBase: s.crownBase * p.scale, height: s.height * p.scale };
}

/** What a placed tree breaks, if anything: corner triangles and lines of sight. For the layout and for tests. */
export function sightViolations(world: World, placements: TreePlacement[], species: Map<string, TreeSpecies>): string[] {
  const s = world.treePlan.sight;
  const lines = sightLines(world);
  const out: string[] = [];
  for (const p of placements) {
    const sp = species.get(p.variant);
    if (!sp) { out.push(`${p.variant}: unknown variant`); continue; }
    const size = treeSize(p, sp);
    const low = size.crownBase < s.height;
    const r = low ? size.crown : size.trunk;
    if (inCornerTriangle(world, p.x, p.z, r)) out.push(`${p.role} ${p.variant} at ${p.x.toFixed(1)}, ${p.z.toFixed(1)} is in a corner triangle`);
    const clear = low ? size.crown : size.trunk + s.trunkClear;
    for (const line of lines) {
      if (!low && !line.trunks) continue;
      if (distToSegment(p.x, p.z, line.a, line.b) < clear) { out.push(`${p.role} ${p.variant} at ${p.x.toFixed(1)}, ${p.z.toFixed(1)} blocks ${line.label}`); break; }
    }
  }
  return out;
}

interface Disc { x: number; z: number; crown: number; trunk: number; low: boolean; role: TreeRole }

/** Plant the street. `houseModels` are the house file's models (for footprints); `species` the tree file's. */
export function layoutTrees(world: World, houses: Layout, houseModels: HouseModelInfo[], species: TreeSpecies[]): TreePlacement[] {
  const plan = world.treePlan;
  const road = world.road;
  const H = road.halfWidth;
  const bySpecies = new Map(species.map((s) => [s.variant, s]));
  const lines = sightLines(world);
  const out: TreePlacement[] = [];
  const discs: Disc[] = [];

  // Buildings and concrete pads, as world rectangles.
  const models = new Map(houseModels.map((m) => [m.name, m]));
  const buildings: Rect[] = [];
  for (const h of houses.houses) {
    const m = models.get(h.model);
    if (m) buildings.push(footprint(h, m.x0, m.x1, m.z0, m.z1, h.mirror));
  }
  for (const g of houses.garages) buildings.push(footprint(g, -g.width / 2 - 0.4, g.width / 2 + 0.4, -g.depth - 0.3, 0.3));
  if (houses.school) { const s = houses.school; buildings.push(footprint(s, -s.width / 2, s.width / 2, -s.depth - 1.1, 3.8)); }
  const pads: Rect[] = world.lots.flatMap((l) => lotPads(world, l));
  // Street furniture (stage (d)): posts, hydrants, mailboxes and carts as discs, fences as lines.
  const furniture = streetFurniture(world);
  const R = FURNITURE_RADIUS;
  const posts = [
    ...furniture.lights.map((p) => ({ ...p, r: R.light })), ...furniture.hydrants.map((p) => ({ ...p, r: R.hydrant })),
    ...furniture.mailboxes.map((p) => ({ ...p, r: R.mailbox })), ...furniture.carts.map((p) => ({ ...p, r: R.cart })),
    ...furniture.poles.map((p) => ({ ...p, r: R.pole })),
  ];
  // The pull-over zone, its boulevard and the marker post (east side of the north-south road).
  const pullOver: Rect = { x0: 0, x1: H + road.curb.top + road.boulevard + 0.5, z0: world.pullOver.farZ - plan.pullOverClear, z1: world.pullOver.nearZ + plan.pullOverClear };

  /** Can a tree of this species and size stand here? `skipRoles`: roles it may overlap (a hedge's own bushes). */
  const fits = (x: number, z: number, sp: TreeSpecies, scale: number, spread: number, role: TreeRole, opts: { boulevard?: boolean } = {}): boolean => {
    const size = treeSize({ scale, spread }, sp);
    const low = size.crownBase < plan.sight.height;
    if (inCornerTriangle(world, x, z, low ? size.crown : size.trunk)) return false;
    const clear = low ? size.crown : size.trunk + plan.sight.trunkClear;
    for (const line of lines) if ((low || line.trunks) && distToSegment(x, z, line.a, line.b) < clear) return false;
    if (distToRect(x, z, pullOver) < (low ? size.crown : size.trunk)) return false;
    for (const b of buildings) if (distToRect(x, z, b) < Math.max(size.trunk + 0.5, size.crown * (low ? 0.85 : 0.35))) return false;
    // A crown may hang over a post or a fence; a trunk or a low bush may not stand on one.
    for (const f of posts) if (Math.hypot(f.x - x, f.z - z) < f.r + (low ? size.crown * 0.6 : size.trunk + 0.6)) return false;
    if (distToFences(furniture.fences, x, z) < (low ? size.crown * 0.5 : size.trunk + 0.3)) return false;
    if (!opts.boulevard) for (const pad of pads) if (distToRect(x, z, pad) < (low ? size.crown * 0.7 : size.trunk + 0.8)) return false;
    for (const d of discs) {
      const gap = Math.hypot(d.x - x, d.z - z);
      const hedgePair = role === 'hedge' && d.role === 'hedge';
      const k = hedgePair ? 0.45 : d.low || low ? 0.75 : 0.5;
      if (gap < Math.max(d.trunk + size.trunk + 0.3, k * (d.crown + size.crown))) return false;
    }
    return true;
  };
  const add = (p: TreePlacement): void => {
    const sp = bySpecies.get(p.variant)!;
    const size = treeSize(p, sp);
    out.push(p);
    discs.push({ x: p.x, z: p.z, crown: size.crown, trunk: size.trunk, low: size.crownBase < plan.sight.height, role: p.role });
  };
  /** A turn at least 50 degrees away from `previous`. */
  const turn = (r: () => number, previous: number | null): number => {
    let a = r() * Math.PI * 2;
    if (previous !== null) {
      const diff = Math.abs(((a - previous + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (diff < (50 * Math.PI) / 180) a = previous + Math.PI * (0.5 + r());
    }
    return a % (Math.PI * 2);
  };
  const pick = (r: () => number, list: TreeSpecies[], avoid: string | null): TreeSpecies | null => {
    const choices = list.length > 1 ? list.filter((s) => s.variant !== avoid) : list;
    return choices.length ? choices[Math.floor(r() * choices.length)]! : null;
  };
  const of = (kind: TreeKind, size?: TreeSpecies['size']): TreeSpecies[] => species.filter((s) => s.kind === kind && (size === undefined || s.size === size));
  /** Stretch, lean and mirroring for a yard tree, shrub or fill tree. */
  const vary = (r: () => number): Pick<TreePlacement, 'stretch' | 'lean' | 'leanDir' | 'mirror'> => {
    const v = plan.variety;
    const s = between(r, v.stretch);
    return { stretch: r() < 0.5 ? s : 1 / s, lean: between(r, v.lean), leanDir: r() * Math.PI * 2, mirror: r() < v.mirrorChance };
  };
  const wide = (spread: number, stretch: number): number => spread * Math.max(stretch, 1 / stretch);

  // --- Boulevard elms: a row each side of each road leg. -------------------------------------------------------
  const elm = of('elm')[0];
  if (elm) {
    // Each road's boulevard centre line, and where its row starts: past the corner, which ends at the other road's
    // curb plus the radius.
    const midOf = (rd: 'ns' | 'ew'): number => halfWidthOf(world, rd) + road.curb.top + road.boulevard / 2;
    const b = plan.boulevard;
    type Row = { id: string; at: (a: number) => P2; openings: Array<[number, number]>; corner: number };
    const rows: Row[] = [];
    for (const side of [1, -1] as const) {
      for (const dir of [1, -1] as const) {
        // North-south road: lots facing west stand east of it (side +1).
        const nsFaces = side > 0 ? 'west' : 'east';
        const nsLots = world.lots.filter((l) => l.faces === nsFaces && Math.sign((l.z0 + l.z1) / 2) === dir);
        rows.push({
          id: `ns${side > 0 ? 'E' : 'W'}${dir > 0 ? 'S' : 'N'}`,
          at: (a) => [side * midOf('ns'), dir * a],
          openings: nsLots.flatMap((l) => (l.driveway ? [[l.driveway.from, l.driveway.to] as [number, number]] : [])),
          corner: halfWidthOf(world, 'ew') + road.cornerRadius,
        });
        // East-west road: lots facing north stand south of it (side +1 = +z).
        const ewFaces = side > 0 ? 'north' : 'south';
        const ewLots = world.lots.filter((l) => l.faces === ewFaces && Math.sign((l.x0 + l.x1) / 2) === dir);
        const lanes = world.lanes.filter((ln) => Math.sign(ln.z0 + ln.z1) === side && Math.sign(ln.x0 + ln.x1) === dir).map((ln) => [ln.x0, ln.x1] as [number, number]);
        rows.push({
          id: `ew${side > 0 ? 'S' : 'N'}${dir > 0 ? 'E' : 'W'}`,
          at: (a) => [dir * a, side * midOf('ew')],
          openings: [...ewLots.flatMap((l) => (l.driveway ? [[l.driveway.from, l.driveway.to] as [number, number]] : [])), ...lanes],
          corner: halfWidthOf(world, 'ns') + road.cornerRadius,
        });
      }
    }
    const lowest = Math.min(...b.ages.map((g) => g.height[0])), highest = Math.max(...b.ages.map((g) => g.height[1]));
    const shares = b.ages.reduce((sum, g) => sum + g.share, 0);
    /** An age class by its share of the row. */
    const age = (r: () => number): (typeof b.ages)[number] => {
      let roll = r() * shares;
      for (const g of b.ages) { roll -= g.share; if (roll <= 0) return g; }
      return b.ages[b.ages.length - 1]!;
    };
    for (const [ri, row] of rows.entries()) {
      const r = rng(plan.seed ^ Math.imul(ri + 1, 0x9e3779b1));
      let a = row.corner + 2 + r() * 2;
      let prevH: number | null = null, prevTurn: number | null = null;
      let untilMirror = Math.round(between(r, b.mirrorEvery));
      while (a <= b.extent) {
        const g = age(r);
        let height = between(r, g.height);
        if (prevH !== null && Math.abs(height - prevH) < prevH * 0.06) height = prevH + (height > prevH ? 1 : -1) * prevH * (0.06 + r() * 0.06);
        height = Math.min(highest * 1.05, Math.max(lowest * 0.95, height));
        // The spread follows the height inside its class, so a tall young tree is not as broad as a mature one.
        const t = (height - g.height[0]) / (g.height[1] - g.height[0] || 1);
        const spread = g.spread[0] + (g.spread[1] - g.spread[0]) * Math.min(1, Math.max(0, 0.5 * t + 0.5 * r()));
        const s = between(r, b.stretch), stretch = r() < 0.5 ? s : 1 / s;
        const scale = height / elm.height;
        const [x, z] = row.at(a);
        const along = row.id.startsWith('ns') ? z : x;
        const trunk = elm.trunkRadius * scale * wide(spread, stretch);
        const inOpening = row.openings.some(([o0, o1]) => along > o0 - b.drivewayClear - trunk && along < o1 + b.drivewayClear + trunk);
        if (inOpening || !fits(x, z, elm, scale, wide(spread, stretch), 'boulevard', { boulevard: true })) { a += 0.75; continue; }
        const rotation = turn(r, prevTurn);
        const mirror = --untilMirror <= 0;
        if (mirror) untilMirror = Math.round(between(r, b.mirrorEvery));
        add({ variant: elm.variant, role: 'boulevard', x, z, rotation, scale, spread, stretch, lean: between(r, b.lean), leanDir: r() * Math.PI * 2, mirror, tint: r(), lotId: null, row: row.id });
        prevH = height; prevTurn = rotation;
        a += between(r, b.spacing);
      }
    }
  }

  // --- Yards. ------------------------------------------------------------------------------------------------------
  const lotById = new Map(world.lots.map((l) => [l.id, l]));
  let prevFront: string | null = null, prevBack: string | null = null, prevShrub: string | null = null;
  for (const h of houses.houses) {
    const lot = lotById.get(h.lotId);
    const model = models.get(h.model);
    if (!lot || !model) continue;
    const r = rng(lot.seed ^ plan.seed ^ 0x7ee5);
    const f = lotFrame(world, lot);
    const toWorld = (i: number, u: number): P2 => (f.alongZ ? [f.front + f.inward * i, u] : [u, f.front + f.inward * i]);
    const depthOf = (rect: Rect): [number, number] => {
      const e = f.alongZ ? [rect.x0, rect.x1] : [rect.z0, rect.z1];
      const d = e.map((v) => f.inward * (v - f.front));
      return [Math.min(...d), Math.max(...d)];
    };
    const alongOf = (rect: Rect): [number, number] => (f.alongZ ? [rect.z0, rect.z1] : [rect.x0, rect.x1]);
    const house = footprint(h, model.x0, model.x1, model.z0, model.z1, h.mirror);
    const [, houseBack] = depthOf(house);
    const [hu0, hu1] = alongOf(house);
    const garages = houses.garages.filter((g) => g.lotId === lot.id && !g.attached).map((g) => footprint(g, -g.width / 2, g.width / 2, -g.depth, 0));
    const backLimit = Math.min(world.lotPlan.depth - 2.5, ...garages.map((g) => depthOf(g)[0] - 1.5));
    const lot0 = f.a0, lot1 = f.a1;
    const sized = (sp: TreeSpecies): [number, number] => {
      const range = sp.kind === 'spruce' ? plan.scale.spruce : sp.kind === 'lilac' ? (sp.size === 'small' ? plan.scale.lilacSmall : plan.scale.lilac) : sp.size === 'large' ? plan.scale.mapleLarge : plan.scale.maple;
      return [between(r, range), 0.9 + r() * 0.2];
    };
    const tryPlace = (role: TreeRole, list: TreeSpecies[], avoid: string | null, spot: () => P2, tries: number): string | null => {
      const sp = pick(r, list, avoid);
      if (!sp) return null;
      const [scale, spread] = sized(sp);
      const look = vary(r);
      for (let t = 0; t < tries; t++) {
        const [x, z] = spot();
        if (fits(x, z, sp, scale, wide(spread, look.stretch), role)) {
          add({ variant: sp.variant, role, x, z, rotation: r() * Math.PI * 2, scale, spread, ...look, tint: r(), lotId: lot.id, row: null });
          return sp.variant;
        }
      }
      return null;
    };

    // Front yard: one spruce or maple a third of the way back, now and then.
    if (r() < plan.frontChance) {
      const list = r() < 0.4 ? of('spruce') : [...of('maple', 'small'), ...of('maple', 'medium')];
      const placed = tryPlace('front', list, prevFront, () => toWorld(between(r, [2.2, world.lotPlan.setback - 2]), between(r, [lot0 + 1.5, lot1 - 1.5])), 14);
      if (placed) prevFront = placed;
    }
    // Back yard: one or two, mostly maples, between the house and the garage or the back of the lot.
    if (backLimit - (houseBack + 2.5) > 1.5) {
      const count = Math.round(between(r, [plan.backCount[0], plan.backCount[1] + 0.999]) - 0.499);
      for (let n = 0; n < count; n++) {
        const roll = r();
        const list = roll < 0.3 ? of('maple', 'large') : roll < 0.75 ? of('maple', 'medium') : of('spruce');
        const placed = tryPlace('back', list, prevBack, () => toWorld(between(r, [houseBack + 2.5, backLimit]), between(r, [lot0 + 1.5, lot1 - 1.5])), 16);
        if (placed) prevBack = placed;
      }
    }
    // Lilacs beside the house: in a side yard, else at a front corner of the house.
    const shrubs = Math.round(between(r, [plan.shrubCount[0], plan.shrubCount[1] + 0.999]) - 0.499);
    for (let n = 0; n < shrubs; n++) {
      const side = r() < 0.5;
      const placed: string | null = tryPlace('shrub', of('lilac', 'large'), prevShrub, () => {
        const u = side ? between(r, [lot0 + 0.3, Math.max(lot0 + 0.4, hu0 - 0.3)]) : between(r, [Math.min(lot1 - 0.4, hu1 + 0.3), lot1 - 0.3]);
        return toWorld(between(r, [world.lotPlan.setback - 0.5, Math.max(world.lotPlan.setback, houseBack - 1)]), u);
      }, 10) ?? tryPlace('shrub', of('lilac', 'small'), prevShrub, () => toWorld(world.lotPlan.setback - between(r, [0.9, 1.4]), side ? hu0 + between(r, [0.5, 1.5]) : hu1 - between(r, [0.5, 1.5])), 6);
      if (placed) prevShrub = placed;
    }
    // A lilac hedge along one front side line, on the side away from the driveway.
    if (r() < plan.hedgeChance) {
      const drive = lot.driveway ? (lot.driveway.from + lot.driveway.to) / 2 : (lot0 + lot1) / 2 + (r() - 0.5);
      const u = drive > (lot0 + lot1) / 2 ? lot0 + 0.55 : lot1 - 0.55;
      let prev: string | null = null;
      for (let i = 1.3; i <= world.lotPlan.setback - 0.4; i += between(r, [1.15, 1.45])) {
        const placed: string | null = tryPlace('hedge', of('lilac', 'small'), prev, () => toWorld(i, u + (r() - 0.5) * 0.2), 2);
        if (placed) prev = placed;
      }
    }
  }

  // --- Block fills: the next streets' back yards. ---------------------------------------------------------------
  const cell = Math.sqrt(10000 / plan.fill.density);
  for (const [fi, fill] of world.fills.entries()) {
    const r = rng(plan.seed ^ Math.imul(fi + 101, 0x85ebca6b));
    const x0 = Math.max(fill.x0, -plan.fill.extent), x1 = Math.min(fill.x1, plan.fill.extent);
    const z0 = Math.max(fill.z0, -plan.fill.extent), z1 = Math.min(fill.z1, plan.fill.extent);
    let prev: string | null = null;
    for (let gx = x0 + cell / 2; gx < x1; gx += cell) {
      for (let gz = z0 + cell / 2; gz < z1; gz += cell) {
        const x = Math.min(x1 - 1, Math.max(x0 + 1, gx + (r() - 0.5) * cell * 0.8));
        const z = Math.min(z1 - 1, Math.max(z0 + 1, gz + (r() - 0.5) * cell * 0.8));
        if (Math.hypot(x, z) > plan.fill.extent) continue;
        const roll = r();
        const list = roll < 0.12 ? of('spruce') : roll < 0.4 ? of('maple', 'large') : of('maple', 'medium');
        const sp = pick(r, list, prev);
        if (!sp) continue;
        const range = sp.kind === 'spruce' ? plan.scale.spruce : sp.size === 'large' ? plan.scale.mapleLarge : plan.scale.maple;
        const scale = between(r, range), spread = 0.9 + r() * 0.2;
        const look = vary(r);
        if (!fits(x, z, sp, scale, wide(spread, look.stretch), 'fill')) continue;
        add({ variant: sp.variant, role: 'fill', x, z, rotation: r() * Math.PI * 2, scale, spread, ...look, tint: r(), lotId: null, row: null });
        prev = sp.variant;
      }
    }
  }
  return out;
}

/** Trees for the whole town, in world coordinates. Each intersection plants its own streets in its own frame round
    its own houses (`houses.locals`), exactly as it would alone. A tree is kept where its intersection owns the ground:
    yard trees with their lot, boulevard trees by the side seam (along the main street) or the road seam (along a
    cross street), block-fill trees by the road seam. Where two neighbourhoods meet, a later (more northern) tree that
    crowds a kept one or a kept post, or stands in another intersection's corner triangle or view of its signs, is
    dropped. */
export function townTrees(grid: Grid, houses: TownLayout, houseModels: HouseModelInfo[], species: TreeSpecies[]): TreePlacement[] {
  const bySpecies = new Map(species.map((s) => [s.variant, s]));
  const furniture = townFurniture(grid);
  const R = FURNITURE_RADIUS;
  const posts = [
    ...furniture.lights.map((p) => ({ ...p, r: R.light })), ...furniture.hydrants.map((p) => ({ ...p, r: R.hydrant })),
    ...furniture.mailboxes.map((p) => ({ ...p, r: R.mailbox })), ...furniture.carts.map((p) => ({ ...p, r: R.cart })),
    ...furniture.poles.map((p) => ({ ...p, r: R.pole })),
  ];
  const out: TreePlacement[] = [];
  const kept: Array<{ x: number; z: number; trunk: number; crown: number; g: GridIntersection }> = [];
  for (const g of grid.intersections) {
    const keptIds = new Set(keptLots(grid, g).map((l) => l.id));
    const local = layoutTrees(g.local, houses.locals.get(g.id)!, houseModels, species);
    const others = grid.intersections.filter((h) => h !== g);
    for (const p of local) {
      const z = p.z + g.z;
      if (p.lotId !== null ? !keptIds.has(p.lotId) : p.role === 'boulevard' ? !ownsSide(grid, g, p.x, z) : !ownsRoad(grid, g, z)) continue;
      const sp = bySpecies.get(p.variant);
      if (!sp) continue;
      const size = treeSize(p, sp);
      // Crowding a tree or post kept from another neighbourhood.
      if (kept.some((k) => k.g !== g && Math.hypot(k.x - p.x, k.z - z) < Math.max(k.trunk + size.trunk + 1, 0.6 * (k.crown + size.crown)))) continue;
      if (posts.some((q) => Math.hypot(q.x - p.x, q.z - z) < q.r + size.trunk + 0.5 && !ownsSide(grid, g, q.x, q.z) && !ownsRoad(grid, g, q.z))) continue;
      const moved = { ...p, z, row: p.row === null ? null : `${g.id}:${p.row}` };
      if (others.some((h) => sightViolations({ ...h.local, signs: h.signs }, [{ ...moved, z: z - h.z }], bySpecies).length > 0)) continue;
      out.push(moved);
      kept.push({ x: p.x, z, trunk: size.trunk, crown: size.crown, g });
    }
  }
  return out;
}
