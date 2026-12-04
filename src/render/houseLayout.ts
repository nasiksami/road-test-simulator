import type { Grid, Lot, Rect, World } from '../world/types';
import { keptLots } from '../world/grid';
import { halfWidthOf, propertyOffset } from '../world/curbs';

/* Where each house, garage and the school stand (R5 stage (b)). Pure: no Three.js, so it is unit-tested.

   Each lot gets one house from the house pack (or the school), chosen by the lot's own seed from the models that fit:
   - 'front' garage lots: a model with its own garage, turned and slid so the garage door meets the driveway; or a
     model without one, with a garage built beside it over the driveway.
   - 'drive' lots: a model kept clear of the driveway (which runs past it to the garage at the back), or one whose
     carport stands over the driveway.
   - 'lane' and 'none' lots: any model without its own garage, in the middle of the lot.
   The detached garages themselves come from the world data (`garageRect`).

   Frames: a model's own frame has its front wall on z = 0 facing +z, x across, y up, in metres. On a lot, `u` is the
   world coordinate along the frontage (z for lots facing east or west, x for lots facing north or south) and `i` is
   the distance into the lot from its front (property) line. */

/** What the house pack file says about one model (its mesh `extras`), in metres. */
export interface HouseModelInfo {
  name: string;
  /** Footprint: x from left to right as seen from the street; z from the back (negative) to the front of the stoop. */
  x0: number; x1: number; z0: number; z1: number;
  height: number;
  /** x span of the built-in garage door, or of the carport slab. */
  garage: [number, number] | null;
  carport: [number, number] | null;
  kinds: string[];
}

export interface Placement {
  lotId: string;
  /** World position of the model's origin (front wall, centre across, on the ground). */
  x: number;
  z: number;
  /** Turn about the vertical axis (rad): 0 faces +z (south); the model's front faces the street. */
  rotation: number;
  /** Uniform scale. */
  scale: number;
}

export interface HousePlacement extends Placement {
  model: string;
  /** Mirrored left to right. */
  mirror: boolean;
}

export interface GaragePlacement extends Placement {
  /** Footprint in metres: width across the door, depth from the door back. */
  width: number;
  depth: number;
  /** Attached garages stand beside their house on the setback line; detached ones at the back of the lot. */
  attached: boolean;
}

export interface Layout {
  houses: HousePlacement[];
  garages: GaragePlacement[];
  school: (Placement & { width: number; depth: number }) | null;
}

/** Fixed rules of the layout. */
export const LAYOUT = {
  /** Least distance from a house to the side lot lines (m). */
  sideYard: 0.9,
  /** Least gap between a house and the driveway beside it (m). */
  driveClear: 0.4,
  /** How far a carport or garage door centre may sit off the driveway's centre (m). */
  alignSlack: 0.35,
  /** Scales tried: each model is drawn at the largest that fits the lot, so house sizes vary by up to 15 %. */
  scales: [1, 0.96, 0.92, 0.88, 0.85],
  /** A garage built beside a house: width for a single and a double driveway, and depth (m). */
  attachedGarage: { single: 4, double: 6.4, depth: 7, doubleFrom: 4.5 },
  /** Share of lots that get a model meant for their kind (bungalow, bi-level, two-storey) when one fits. */
  kindPreference: 0.7,
  /** Gap kept between the back of a house and a detached garage (m). */
  garageGap: 1.5,
  /** The school: set back from the property line, width limit, and depth (m). */
  school: { setback: 12, maxWidth: 48, sideYard: 5, depth: 24 },
} as const;

/** Small seeded generator: the same street every visit. Rendering only. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** The lot's frame: where its front line is, which way is in, and which way the model's +x runs along the frontage. */
export function lotFrame(world: World, lot: Lot): { alongZ: boolean; inward: 1 | -1; front: number; a0: number; a1: number; xSign: 1 | -1; rotation: number } {
  // The front (property) line: beside the main street for lots facing east or west, else beside the cross street.
  const P = halfWidthOf(world, lot.faces === 'west' || lot.faces === 'east' ? 'ns' : 'ew') + propertyOffset(world);
  switch (lot.faces) {
    // The street is to the west: the house faces -x, so its own +x (its right, seen from the street) runs to +z.
    case 'west': return { alongZ: true, inward: 1, front: P, a0: lot.z0, a1: lot.z1, xSign: 1, rotation: -Math.PI / 2 };
    case 'east': return { alongZ: true, inward: -1, front: -P, a0: lot.z0, a1: lot.z1, xSign: -1, rotation: Math.PI / 2 };
    case 'north': return { alongZ: false, inward: 1, front: P, a0: lot.x0, a1: lot.x1, xSign: -1, rotation: Math.PI };
    case 'south': return { alongZ: false, inward: -1, front: -P, a0: lot.x0, a1: lot.x1, xSign: 1, rotation: 0 };
  }
}

type Frame = ReturnType<typeof lotFrame>;

/** World x, z of a point `i` into the lot at `u` along it. */
function toWorld(f: Frame, i: number, u: number): [number, number] {
  const across = f.front + f.inward * i;
  return f.alongZ ? [across, u] : [u, across];
}

/** The along-frontage span a model's local x span covers when its origin is at `uc`. */
function span(f: Frame, uc: number, mirror: boolean, scale: number, x0: number, x1: number): [number, number] {
  const k = f.xSign * (mirror ? -1 : 1) * scale;
  const a = uc + k * x0, b = uc + k * x1;
  return [Math.min(a, b), Math.max(a, b)];
}

/** Depth into the lot of a rectangle's near edge (from the property line). */
function nearDepth(world: World, lot: Lot, r: Rect): number {
  const f = lotFrame(world, lot);
  const edges = f.alongZ ? [r.x0, r.x1] : [r.z0, r.z1];
  return Math.min(...edges.map((v) => f.inward * (v - f.front)));
}

interface Option { model: HouseModelInfo; mirror: boolean; scale: number; uc: number; garage?: { u0: number; u1: number; width: number } }

/** Lay out every lot. `models` lists what the house pack file holds. */
export function layoutLots(world: World, models: HouseModelInfo[]): Layout {
  const out: Layout = { houses: [], garages: [], school: null };
  const setback = world.lotPlan.setback;
  let previous = '';
  for (const lot of world.lots) {
    const f = lotFrame(world, lot);
    const r = rng(lot.seed ^ 0x6f75736);

    if (lot.kind === 'school') {
      const S = LAYOUT.school;
      const width = Math.min(S.maxWidth, f.a1 - f.a0 - 2 * S.sideYard);
      const [x, z] = toWorld(f, S.setback, (f.a0 + f.a1) / 2);
      out.school = { lotId: lot.id, x, z, rotation: f.rotation, scale: 1, width, depth: S.depth };
      continue;
    }

    const lo = f.a0 + LAYOUT.sideYard, hi = f.a1 - LAYOUT.sideYard;
    const inside = (s: [number, number]): boolean => s[0] >= lo - 1e-9 && s[1] <= hi + 1e-9;
    const drive = lot.driveway ? { u0: lot.driveway.from, u1: lot.driveway.to, c: (lot.driveway.from + lot.driveway.to) / 2 } : null;
    // Room in depth: up to a detached garage, less a gap.
    const depthRoom = lot.garageRect ? nearDepth(world, lot, lot.garageRect) - LAYOUT.garageGap - setback : world.lotPlan.depth - setback - 2;
    const fitsDepth = (m: HouseModelInfo, s: number): boolean => -m.z0 * s <= depthRoom;
    const options: Option[] = [];
    // Every model may go on any lot; the lot's kind is only a preference (below), so the street does not repeat.
    const eligible = models.filter((m) => m.kinds.length > 0);

    for (const m of eligible) {
      for (const mirror of [false, true]) {
        for (const scale of LAYOUT.scales) {
          if (!fitsDepth(m, scale)) continue;
          const k = f.xSign * (mirror ? -1 : 1) * scale;
          if (lot.garage === 'front' && drive) {
            if (m.garage) {
              // Slide the house so its garage door is centred on the driveway.
              const gc = (m.garage[0] + m.garage[1]) / 2;
              const uc = drive.c - k * gc;
              if (inside(span(f, uc, mirror, scale, m.x0, m.x1))) options.push({ model: m, mirror, scale, uc });
            } else if (!m.carport) {
              // Build a garage over the driveway and stand the house beside it, flush.
              const G = LAYOUT.attachedGarage;
              const width = drive.u1 - drive.u0 > G.doubleFrom ? G.double : G.single;
              const g0 = drive.c - width / 2, g1 = drive.c + width / 2;
              if (g0 < lo - 1e-9 || g1 > hi + 1e-9) continue;
              // The house's left or right end (as placed) touches the garage, on whichever side this mirror puts it.
              const left = span(f, 0, mirror, scale, m.x0, m.x1);   // the house's along span with its origin at 0
              for (const side of [-1, 1] as const) {
                const uc = side < 0 ? g0 - left[1] : g1 - left[0];
                const s = span(f, uc, mirror, scale, m.x0, m.x1);
                if (inside(s)) options.push({ model: m, mirror, scale, uc, garage: { u0: g0, u1: g1, width } });
              }
            }
          } else if (lot.garage === 'drive' && drive) {
            if (m.garage) continue;
            if (m.carport) {
              // The carport over the driveway, the rest of the house clear of it.
              const cc = (m.carport[0] + m.carport[1]) / 2;
              const uc = drive.c - k * cc;
              const s = span(f, uc, mirror, scale, m.x0, m.x1);
              const body = span(f, uc, mirror, scale, ...(Math.abs(m.x1 - m.carport[1]) < Math.abs(m.carport[0] - m.x0) ? [m.x0, m.carport[0]] as const : [m.carport[1], m.x1] as const));
              // A carport is a little narrower than its driveway: the house beside it may reach alignSlack onto it.
              const offDrive = body[1] <= drive.u0 + LAYOUT.alignSlack + 1e-9 || body[0] >= drive.u1 - LAYOUT.alignSlack - 1e-9;
              if (inside(s) && offDrive) options.push({ model: m, mirror, scale, uc });
            } else {
              // In the widest stretch beside the driveway.
              const gaps: Array<[number, number]> = [[lo, drive.u0 - LAYOUT.driveClear], [drive.u1 + LAYOUT.driveClear, hi]];
              const width = (m.x1 - m.x0) * scale;
              for (const [g0, g1] of gaps) {
                if (g1 - g0 < width) continue;
                const s0 = span(f, 0, mirror, scale, m.x0, m.x1);
                const uc = (g0 + g1) / 2 - (s0[0] + s0[1]) / 2;
                options.push({ model: m, mirror, scale, uc });
              }
            }
          } else {
            if (m.garage) continue;
            const s0 = span(f, 0, mirror, scale, m.x0, m.x1);
            const uc = (lo + hi) / 2 - (s0[0] + s0[1]) / 2;
            if (inside(span(f, uc, mirror, scale, m.x0, m.x1))) options.push({ model: m, mirror, scale, uc });
          }
        }
      }
    }
    if (options.length === 0) continue;   // nothing fits (tested: no lot in the street is left empty)

    // Each model at the largest scale it fits at. Models are chosen first and evenly (a model that fits several ways
    // is not more likely): never the neighbour's model if there is another, and most of the time one meant for the
    // lot's kind. Then one of the ways it fits.
    const bestOf = new Map<string, number>();
    for (const o of options) bestOf.set(o.model.name, Math.max(bestOf.get(o.model.name) ?? 0, o.scale));
    let pool = options.filter((o) => o.scale >= bestOf.get(o.model.name)! - 1e-9);
    const fresh = pool.filter((o) => o.model.name !== previous);
    if (fresh.length > 0) pool = fresh;
    const kindly = pool.filter((o) => o.model.kinds.includes(lot.kind));
    if (kindly.length > 0 && r() < LAYOUT.kindPreference) pool = kindly;
    const names = [...new Set(pool.map((o) => o.model.name))];
    const name = names[Math.floor(r() * names.length)]!;
    const ways = pool.filter((o) => o.model.name === name);
    const pick = ways[Math.floor(r() * ways.length)]!;
    previous = pick.model.name;

    const [x, z] = toWorld(f, setback, pick.uc);
    out.houses.push({ lotId: lot.id, model: pick.model.name, mirror: pick.mirror, x, z, rotation: f.rotation, scale: pick.scale });
    if (pick.garage) {
      const [gx, gz] = toWorld(f, setback, (pick.garage.u0 + pick.garage.u1) / 2);
      out.garages.push({ lotId: lot.id, x: gx, z: gz, rotation: f.rotation, scale: 1, width: pick.garage.width, depth: LAYOUT.attachedGarage.depth, attached: true });
    }
    if (lot.garageRect) out.garages.push(detachedGarage(world, lot, lot.garageRect));
  }
  return out;
}

/** A detached garage on its footprint, its door toward the street ('drive') or the lane ('lane'). */
function detachedGarage(world: World, lot: Lot, g: Rect): GaragePlacement {
  const f = lotFrame(world, lot);
  const toStreet = lot.garage === 'drive';
  const i0 = nearDepth(world, lot, g);
  const along = f.alongZ ? [g.z0, g.z1] : [g.x0, g.x1];
  const width = along[1]! - along[0]!;
  const depth = (f.alongZ ? g.x1 - g.x0 : g.z1 - g.z0);
  const uc = (along[0]! + along[1]!) / 2;
  const [x, z] = toWorld(f, toStreet ? i0 : i0 + depth, uc);
  return { lotId: lot.id, x, z, rotation: toStreet ? f.rotation : f.rotation + Math.PI, scale: 1, width, depth, attached: false };
}

/** A placed model's footprint on the ground as a world rectangle (for tests and for keeping trees off houses). */
export function footprint(p: Placement, x0: number, x1: number, z0: number, z1: number, mirror = false): Rect {
  const c = Math.cos(p.rotation), s = Math.sin(p.rotation);
  const xs: number[] = [], zs: number[] = [];
  for (const lx of [x0, x1]) {
    for (const lz of [z0, z1]) {
      const mx = (mirror ? -lx : lx) * p.scale, mz = lz * p.scale;
      // Turn about +y: x' = x cos + z sin, z' = -x sin + z cos.
      xs.push(p.x + mx * c + mz * s);
      zs.push(p.z - mx * s + mz * c);
    }
  }
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/** The houses of the whole town. Each intersection's lots are laid out in its own frame (`locals`, for the tree
    layout, which plants round them in the same frame); `layout` holds the ones on kept lots, in world coordinates. */
export interface TownLayout {
  layout: Layout;
  locals: Map<string, Layout>;
}

export function townLayout(grid: Grid, models: HouseModelInfo[]): TownLayout {
  const out: Layout = { houses: [], garages: [], school: null };
  const locals = new Map<string, Layout>();
  for (const g of grid.intersections) {
    const local = layoutLots(g.local, models);
    locals.set(g.id, local);
    const kept = new Set(keptLots(grid, g).map((l) => l.id));
    const move = <T extends Placement>(p: T): T => ({ ...p, z: p.z + g.z });
    out.houses.push(...local.houses.filter((h) => kept.has(h.lotId)).map(move));
    out.garages.push(...local.garages.filter((h) => kept.has(h.lotId)).map(move));
    if (local.school && kept.has(local.school.lotId) && !out.school) out.school = move(local.school);
  }
  return { layout: out, locals };
}
