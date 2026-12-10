import { halfWidthOf } from './curbs';
import { ownsRoad, ownsSide } from './grid';
import { blocksSignLine, distToSegment, sightLines, type P2, type SightLine } from './sight';
import type { Grid, GridIntersection, Lot, Rect, World } from './types';
import type { Barrier } from './boundary';
import type { NameSign } from './streetNames';

/* Where the street furniture stands (R5 stage (d)): street lights, fire hydrants, community mailboxes, garbage and
   recycling carts, back-yard fences and the power poles along the back lanes. Pure and deterministic, worked out from
   `furniturePlan` and the lots, so the renderer draws it, the tree layout keeps clear of it and the parking layout
   keeps clear of the hydrants, all from the same answer.

   Roads: 'ns' runs north-south (along = z), 'ew' east-west (along = x). Side +1 is east of the ns road or south of
   the ew road. */

export type Road = 'ns' | 'ew';

export interface Placed {
  x: number;
  z: number;
  /** Bearing the object's front faces (radians, 0 = north, clockwise). */
  facing: number;
}

export interface StreetLight extends Placed { height: number; arm: number }
export interface Cart extends Placed { kind: 'garbage' | 'recycling' | 'organics' }
export interface Fence { x0: number; z0: number; x1: number; z1: number; height: number }
export interface Pole extends Placed { height: number; lane: number }

export interface StreetFurniture {
  /** Road-closed barriers where a street leaves the map, and the name signs at intersections (the real map only). */
  barriers: Barrier[];
  nameSigns: NameSign[];
  lights: StreetLight[];
  hydrants: Placed[];
  mailboxes: Placed[];
  carts: Cart[];
  fences: Fence[];
  poles: Pole[];
}

/** Footprint radius of each kind, for clearances (m). */
export const FURNITURE_RADIUS = { light: 0.15, hydrant: 0.25, mailbox: 0.8, cart: 0.45, pole: 0.18 } as const;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** A point beside a road: `across` m from its centre line on `side`, `along` m from the intersection. */
export function besideRoad(road: Road, side: 1 | -1, along: number, across: number): [number, number] {
  return road === 'ns' ? [side * across, along] : [along, side * across];
}

/** Bearing from a point on `side` of `road` toward the road. */
export function towardRoad(road: Road, side: 1 | -1): number {
  if (road === 'ns') return side > 0 ? -Math.PI / 2 : Math.PI / 2;   // east side faces west, west side faces east
  return side > 0 ? 0 : Math.PI;                                      // south side faces north
}

/** The lots fronting one side of a road. */
export function lotsOn(world: World, road: Road, side: 1 | -1): Lot[] {
  const faces = road === 'ns' ? (side > 0 ? 'west' : 'east') : side > 0 ? 'north' : 'south';
  return world.lots.filter((l) => l.faces === faces);
}

/** Stretches of curb on one side of a road that are cut by a driveway or a back lane: [from, to] along the road. */
export function curbOpenings(world: World, road: Road, side: 1 | -1): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const lot of lotsOn(world, road, side)) if (lot.driveway) out.push([lot.driveway.from, lot.driveway.to]);
  if (road === 'ew') {
    for (const lane of world.lanes) {
      // A lane meets the east-west road where its end touches the road's side of the block.
      const H = halfWidthOf(world, 'ew');
      const touches = side > 0 ? lane.z0 > 0 && lane.z0 < H + 10 : lane.z1 < 0 && lane.z1 > -H - 10;
      if (touches) out.push([lane.x0, lane.x1]);
    }
  }
  return out;
}

export function streetFurniture(world: World): StreetFurniture {
  const plan = world.furniturePlan;
  const road = world.road;
  /** Each road's half width, and where its corners end along it (the other road's half width plus the radius). */
  const Hof = (rd: Road): number => halfWidthOf(world, rd);
  const cornerEndOf = (rd: Road): number => halfWidthOf(world, rd === 'ns' ? 'ew' : 'ns') + road.cornerRadius;
  const lines = sightLines(world);
  const out: StreetFurniture = { barriers: [], nameSigns: [], lights: [], hydrants: [], mailboxes: [], carts: [], fences: [], poles: [] };
  const taken: Array<{ x: number; z: number; r: number }> = [];
  const cornerEnd = cornerEndOf('ns');

  /** Can a post of radius r stand on `side` of `road` at `along`? Off driveways and lanes, away from signs, other
      furniture and the corner curves, and out of every driver's view of a sign. */
  const clearAt = (rd: Road, side: 1 | -1, along: number, across: number, r: number, openings: Array<[number, number]>): boolean => {
    if (Math.abs(along) < cornerEndOf(rd) + r + 0.5) return false;
    for (const [a, b] of openings) if (along > a - plan.drivewayClear - r && along < b + plan.drivewayClear + r) return false;
    const [x, z] = besideRoad(rd, side, along, across);
    for (const s of world.signs) if (Math.hypot(s.x - x, s.z - z) < plan.signClear + r) return false;
    for (const t of taken) if (Math.hypot(t.x - x, t.z - z) < t.r + r + 0.6) return false;
    return blocksSignLine(lines, x, z, r, 0.3) === null;
  };
  /** The nearest clear spot to `along` within `reach` m (tries 0, +s, -s, +2s, ...), or null. */
  const nudge = (rd: Road, side: 1 | -1, along: number, across: number, r: number, reach: number, step = 0.75): number | null => {
    const openings = curbOpenings(world, rd, side);
    for (let k = 0; k * step <= reach; k++) {
      for (const sign of k === 0 ? [1] : [1, -1]) {
        const a = along + sign * k * step;
        if (clearAt(rd, side, a, across, r, openings)) return a;
      }
    }
    return null;
  };
  const place = (list: Placed[], rd: Road, side: 1 | -1, along: number, across: number, r: number, extra: object = {}): void => {
    const [x, z] = besideRoad(rd, side, along, across);
    list.push({ x, z, facing: towardRoad(rd, side), ...extra });
    taken.push({ x, z, r });
  };
  const roads: Road[] = ['ns', 'ew'];
  const sides: Array<1 | -1> = [1, -1];
  const behindCurb = (setback: number, rd: Road = 'ns'): number => Hof(rd) + setback;

  // --- Hydrants first (the parking layout keeps clear of them): near the two corners without a stop sign, then every `spacing` m
  // along each leg, alternating sides.
  const hyd = plan.hydrants, hr = FURNITURE_RADIUS.hydrant;
  for (const [rd, side, along] of [['ns', 1, -hyd.cornerAlong], ['ns', -1, hyd.cornerAlong]] as const) {
    const a = nudge(rd, side, along, behindCurb(hyd.setback, rd), hr, 8);
    if (a !== null) place(out.hydrants, rd, side, a, behindCurb(hyd.setback, rd), hr);
  }
  for (const rd of roads) {
    for (const dir of [1, -1]) {
      let side: 1 | -1 = rd === 'ns' ? (dir > 0 ? -1 : 1) : dir > 0 ? 1 : -1;
      for (let along = hyd.spacing; along <= hyd.extent; along += hyd.spacing) {
        const a = nudge(rd, side, dir * along, behindCurb(hyd.setback, rd), hr, 10);
        if (a !== null) place(out.hydrants, rd, side, a, behindCurb(hyd.setback, rd), hr);
        side = side > 0 ? -1 : 1;
      }
    }
  }

  // --- Street lights: staggered, each side every `spacing` m, the far side offset by half; and two corner lights.
  const lp = plan.lights, lr = FURNITURE_RADIUS.light;
  const light = { height: lp.height, arm: lp.arm };
  for (const [rd, side, along] of [['ns', 1, -(cornerEnd + 2)], ['ns', -1, cornerEnd + 2]] as const) {
    const a = nudge(rd, side, along, behindCurb(lp.setback, rd), lr, 4);
    if (a !== null) place(out.lights, rd, side, a, behindCurb(lp.setback, rd), lr, light);
  }
  for (const rd of roads) {
    for (const side of sides) {
      for (const dir of [1, -1]) {
        for (let along = side > 0 ? lp.spacing / 2 : lp.spacing; along <= lp.extent; along += lp.spacing) {
          const a = nudge(rd, side, dir * along, behindCurb(lp.setback, rd), lr, 9);
          if (a !== null) place(out.lights, rd, side, a, behindCurb(lp.setback, rd), lr, light);
        }
      }
    }
  }

  // --- Community mailboxes, where the plan says, nudged off driveways. On the boulevard, facing the sidewalk.
  const mr = FURNITURE_RADIUS.mailbox;
  for (const m of plan.mailboxes) {
    const across = Hof(m.road) + road.curb.top + road.boulevard - mr - 0.15;
    const a = nudge(m.road, m.side, m.along, across, mr, 12);
    if (a === null) continue;
    const [x, z] = besideRoad(m.road, m.side, a, across);
    out.mailboxes.push({ x, z, facing: towardRoad(m.road, m.side) + Math.PI });
    taken.push({ x, z, r: mr });
  }

  // --- Carts at the curb beside some driveways: black garbage and blue recycling, sometimes green organics.
  const r = rng(plan.seed);
  const cr = FURNITURE_RADIUS.cart;
  for (const rd of roads) {
    for (const side of sides) {
      const openings = curbOpenings(world, rd, side);
      for (const lot of lotsOn(world, rd, side)) {
        if (!lot.driveway || lot.kind === 'school') continue;
        if (r() >= plan.cartChance) continue;
        const kinds: Cart['kind'][] = r() < 0.3 ? ['garbage', 'recycling', 'organics'] : ['garbage', 'recycling'];
        const after = r() < 0.5;
        const across = Hof(rd) + road.curb.top + 0.75;
        const spots = kinds.map((_, i) => (after ? lot.driveway!.to + 0.75 + i * 0.8 : lot.driveway!.from - 0.75 - i * 0.8));
        // Carts may stand right beside their own driveway, so that one is left out of the openings check.
        const others = openings.filter(([a, b]) => a !== lot.driveway!.from || b !== lot.driveway!.to);
        const ok = spots.every((a) => {
          if (Math.abs(a) < cornerEndOf(rd) + 1) return false;
          if (others.some(([o0, o1]) => a > o0 - cr && a < o1 + cr)) return false;
          const [x, z] = besideRoad(rd, side, a, across);
          if (world.signs.some((s) => Math.hypot(s.x - x, s.z - z) < 1.2)) return false;
          return taken.every((t) => Math.hypot(t.x - x, t.z - z) > t.r + cr + 0.3);
        });
        if (!ok) continue;
        kinds.forEach((kind, i) => {
          const [x, z] = besideRoad(rd, side, spots[i]!, across);
          out.carts.push({ x, z, facing: towardRoad(rd, side) + (r() - 0.5) * 0.4, kind });
          taken.push({ x, z, r: cr });
        });
      }
    }
  }

  // --- Fences on the side line between neighbouring back yards, cut round detached garages.
  const fp = plan.fences;
  const fr = rng(plan.seed ^ 0x5eed);
  for (const rd of roads) {
    for (const side of sides) {
      const lots = lotsOn(world, rd, side).filter((l) => l.kind !== 'school');
      const span = (l: Lot): [number, number] => (rd === 'ns' ? [l.z0, l.z1] : [l.x0, l.x1]);
      lots.sort((a, b) => span(a)[0] - span(b)[0]);
      for (let i = 1; i < lots.length; i++) {
        const a = lots[i - 1]!, b = lots[i]!;
        if (Math.abs(span(a)[1] - span(b)[0]) > 0.01) continue;
        if (fr() >= fp.chance) continue;
        const line = span(b)[0];
        // From `from` behind the front property line to the back of the lot.
        const front = Hof(rd) + road.curb.top + road.boulevard + road.sidewalk;
        const depth = world.lotPlan.depth;
        let pieces: Array<[number, number]> = [[front + fp.from, front + depth - 0.3]];
        for (const g of [a.garageRect, b.garageRect]) {
          if (!g) continue;
          const [g0, g1] = rd === 'ns' ? [g.z0, g.z1] : [g.x0, g.x1];
          if (line < g0 - 0.3 || line > g1 + 0.3) continue;
          const [d0, d1] = rd === 'ns' ? [Math.abs(g.x0), Math.abs(g.x1)].sort((p, q) => p - q) : [Math.abs(g.z0), Math.abs(g.z1)].sort((p, q) => p - q);
          pieces = pieces.flatMap(([p0, p1]) => [[p0, Math.min(p1, d0! - 0.3)], [Math.max(p0, d1! + 0.3), p1]] as Array<[number, number]>).filter(([p0, p1]) => p1 - p0 > 1.2);
        }
        for (const [p0, p1] of pieces) {
          const [x0, z0] = besideRoad(rd, side, line, p0);
          const [x1, z1] = besideRoad(rd, side, line, p1);
          out.fences.push({ x0, z0, x1, z1, height: fp.height });
        }
      }
    }
  }

  // --- Power poles along each back lane, near one edge, every `spacing` m.
  const pp = plan.poles;
  world.lanes.forEach((lane: Rect, li) => {
    const alongZ = lane.z1 - lane.z0 > lane.x1 - lane.x0;
    const [a0, a1] = alongZ ? [lane.z0, lane.z1] : [lane.x0, lane.x1];
    const start = Math.max(a0, -pp.extent), end = Math.min(a1, pp.extent);
    for (let a = start + 4; a <= end - 4 + 1e-9; a += pp.spacing) {
      const [x, z] = alongZ ? [lane.x0 + pp.setback, a] : [a, lane.z0 + pp.setback];
      out.poles.push({ x, z, facing: alongZ ? 0 : Math.PI / 2, height: pp.height, lane: li });
    }
  });
  return out;
}

/** Distance from a point to the nearest fence. */
export function distToFences(fences: Fence[], x: number, z: number): number {
  let best = Infinity;
  for (const f of fences) best = Math.min(best, distToSegment(x, z, [f.x0, f.z0], [f.x1, f.z1]));
  return best;
}

// --- The town -------------------------------------------------------------------------------------------------------

/** Every intersection's sign lines (trunks and posts must keep off them), in world coordinates. */
export function townSignLines(grid: Grid): Array<{ g: GridIntersection; lines: SightLine[] }> {
  return grid.intersections.map((g) => ({
    g,
    // Only its own signs: the copies of earlier intersections' signs in its world are there for clearance only.
    lines: sightLines({ ...g.local, signs: g.signs }).map((l) => ({ ...l, a: [l.a[0], l.a[1] + g.z] as P2, b: [l.b[0], l.b[1] + g.z] as P2 })),
  }));
}

/** Street furniture for the whole town, in world coordinates. Each intersection places its own as if it stood alone
    (so the road test's intersection keeps exactly what it had). A piece is kept where its intersection owns the
    ground: along a curb, the side seam; poles and pieces out along a cross street, the road seam. Where two
    neighbourhoods meet, a later (more northern) piece that crowds one already kept, or stands in another
    intersection's view of its signs, is dropped. */
export function townFurniture(grid: Grid): StreetFurniture {
  const out: StreetFurniture = { barriers: [], nameSigns: [], lights: [], hydrants: [], mailboxes: [], carts: [], fences: [], poles: [] };
  const signLines = townSignLines(grid);
  const kept: Array<{ x: number; z: number; r: number; kind: string; gi: number }> = [];
  const plan = grid.furniturePlan;
  /** How close a later piece may come to an earlier one of the same kind on the same side of the main street. */
  const sameKindGap: Record<string, number> = { light: plan.lights.spacing * 0.4, hydrant: plan.hydrants.spacing * 0.25 };
  grid.intersections.forEach((g, gi) => {
    const f = streetFurniture(g.local);
    const others = signLines.filter((s) => s.g !== g).flatMap((s) => s.lines);
    const ok = (p: Placed, kind: keyof typeof FURNITURE_RADIUS): boolean => {
      const z = p.z + g.z;
      if (!ownsSide(grid, g, p.x, z)) return false;
      const r = FURNITURE_RADIUS[kind];
      for (const k of kept) {
        if (k.gi === gi) continue;   // its own pieces were spaced by its own layout
        if (Math.hypot(k.x - p.x, k.z - z) < k.r + r + 0.6) return false;
        const gap = sameKindGap[kind];
        if (gap && k.kind === kind && Math.sign(k.x) === Math.sign(p.x) && Math.hypot(k.x - p.x, k.z - z) < gap) return false;
      }
      return blocksSignLine(others, p.x, z, r, 0.3) === null;
    };
    const take = <T extends Placed>(list: T[], into: T[], kind: keyof typeof FURNITURE_RADIUS): void => {
      for (const p of list) {
        if (!ok(p, kind)) continue;
        into.push({ ...p, z: p.z + g.z });
        kept.push({ x: p.x, z: p.z + g.z, r: FURNITURE_RADIUS[kind], kind, gi });
      }
    };
    take(f.lights, out.lights, 'light');
    take(f.hydrants, out.hydrants, 'hydrant');
    take(f.mailboxes, out.mailboxes, 'mailbox');
    take(f.carts, out.carts, 'cart');
    for (const run of f.fences) {
      if (ownsSide(grid, g, (run.x0 + run.x1) / 2, (run.z0 + run.z1) / 2 + g.z)) out.fences.push({ ...run, z0: run.z0 + g.z, z1: run.z1 + g.z });
    }
    // Lane numbers stay apart between intersections, so the wires never join poles of two lanes.
    for (const p of f.poles) if (ownsRoad(grid, g, p.z + g.z)) out.poles.push({ ...p, z: p.z + g.z, lane: gi * 1000 + p.lane });
  });
  return out;
}
