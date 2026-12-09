import type { StreetFurniture } from './furniture';
import type { ParkedCar } from './parking';
import type { StreetSurface } from './streetSurface';
import type { StreetWorld } from './streetWorld';
import type { FurniturePlan, ParkingPlan } from './types';

/* What stands along the real streets (R8 stage (d)): parked cars at the curbs, street lights, hydrants and the poles
   down the back lanes. Pure: no Three.js, no DOM, no Math.random. Everything is placed from the surface plan, so a
   car is parked against the curb that is drawn and nothing stands in a curb cut. */

type P2 = [number, number];

/** Rules of the placement. */
export const STREET_SCENERY = {
  /** Street classes with parallel parking at both curbs, and the least width that leaves two lanes between them. */
  parkingClasses: ['residential', 'unclassified'] as string[],
  parkingMinWidth: 9,
  /** No parking this close to where a street's own surface ends at a junction (m), a curb cut, or the start. */
  cornerClear: 9,
  openingClear: 2.5,
  startClear: 14,
  /** Street lights: spacing along one side; the two sides are staggered. Not on ramps and links. */
  lightSpacing: 55,
  lightSetback: 0.9,
  hydrantSpacing: 160,
  hydrantSetback: 1.3,
  /** Poles down a back lane: spacing, and how far from its middle. */
  poleSpacing: 42,
  poleAside: 2.2,
} as const;

const rngOf = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};
const hashText = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
/** Bearing (radians, 0 = north, clockwise) of a direction on the map. */
const bearing = (d: P2): number => Math.atan2(d[0], -d[1]);

interface Edge { pts: P2[]; out: P2[]; dir: P2[]; len: number[] }

/** One curb of a street strip as a line, with the way out of the road and the way along at each point. `side` +1 is
    the right of the street's own a-to-b direction. */
function edgeOf(strip: StreetSurface['roads'][number], side: 1 | -1): Edge {
  const st = strip.stations;
  const pts = st.map((s) => (side > 0 ? s.r : s.l));
  const out = st.map((s, i): P2 => { const e = pts[i]!, l = Math.hypot(e[0] - s.p[0], e[1] - s.p[1]) || 1; return [(e[0] - s.p[0]) / l, (e[1] - s.p[1]) / l]; });
  const dir = pts.map((_, i): P2 => { const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(pts.length - 1, i + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  return { pts, out, dir, len };
}

function at(e: Edge, m: number): { p: P2; out: P2; dir: P2 } {
  let i = 1;
  while (i < e.len.length - 1 && e.len[i]! < m) i++;
  const t = Math.max(0, Math.min(1, (m - e.len[i - 1]!) / (e.len[i]! - e.len[i - 1]! || 1)));
  const mix = (a: P2, b: P2): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { p: mix(e.pts[i - 1]!, e.pts[i]!), out: mix(e.out[i - 1]!, e.out[i]!), dir: mix(e.dir[i - 1]!, e.dir[i]!) };
}

const nearOpening = (surface: StreetSurface, p: P2, clear: number): boolean => surface.openings.some((o) => {
  const mx = (o.a[0] + o.b[0]) / 2, mz = (o.a[1] + o.b[1]) / 2, half = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) / 2;
  return Math.hypot(p[0] - mx, p[1] - mz) < half + clear;
});

/** Cars parked along the curbs of the residential streets: the practice town's own models, colours, gaps and share
    of curb taken, on the real curbs. Each car faces the way traffic on its side of the street flows. */
export function streetParkedCars(world: StreetWorld, surface: StreetSurface, plan: ParkingPlan): ParkedCar[] {
  const S = STREET_SCENERY;
  const cars: ParkedCar[] = [];
  const classOf = new Map(world.streets.map((s) => [s.id, s]));
  for (const strip of surface.roads) {
    const street = classOf.get(strip.street);
    if (!street || !S.parkingClasses.includes(street.cls)) continue;
    if (Math.min(...strip.stations.map((s) => s.hw * 2)) < S.parkingMinWidth) continue;
    for (const side of [1, -1] as const) {
      const r = rngOf(hashText(`${strip.street}:${side}`) ^ plan.seed);
      const e = edgeOf(strip, side), L = e.len[e.len.length - 1]!;
      let m = S.cornerClear + r() * 6;
      while (m < L - S.cornerClear) {
        const model = Math.floor(r() * plan.models.length), spec = plan.models[model]!;
        const mid = m + spec.length / 2;
        if (mid + spec.length / 2 > L - S.cornerClear) break;
        const taken = r() < plan.chance;
        const { p, out, dir } = at(e, mid);
        const inset = plan.curbGap + spec.width / 2;
        const c: P2 = [p[0] - out[0] * inset, p[1] - out[1] * inset];
        // On a two-way street the left side's traffic runs b to a; a one-way street parks both sides the same way.
        const along: P2 = side > 0 || strip.oneway ? dir : [-dir[0], -dir[1]];
        const ends: P2[] = [[p[0] + dir[0] * spec.length / 2, p[1] + dir[1] * spec.length / 2], [p[0] - dir[0] * spec.length / 2, p[1] - dir[1] * spec.length / 2], p];
        const blocked = ends.some((q) => nearOpening(surface, q, S.openingClear)) || Math.hypot(c[0] - world.start.x, c[1] - world.start.z) < S.startClear || !surface.inRoad(c);
        if (taken && !blocked) cars.push({ x: c[0], z: c[1], heading: bearing(along), length: spec.length, width: spec.width, model, colour: Math.floor(r() * plan.colours.length) });
        m += spec.length + plan.gap[0] + r() * (plan.gap[1] - plan.gap[0]);
      }
    }
  }
  return cars;
}

/** Street lights along the streets (staggered side to side), hydrants now and then, and poles down the back lanes.
    No mailboxes, carts or fences yet: those belong to lots, which the real map does not have. */
export function streetFurnitureOf(world: StreetWorld, surface: StreetSurface, plan: FurniturePlan): StreetFurniture {
  const S = STREET_SCENERY;
  const out: StreetFurniture = { lights: [], hydrants: [], mailboxes: [], carts: [], fences: [], poles: [] };
  const classOf = new Map(world.streets.map((s) => [s.id, s]));
  const clear = (p: P2, pad: number): boolean => !surface.inRoad(p, pad) && !surface.drivable(p) && !nearOpening(surface, p, 1.5);
  for (const strip of surface.roads) {
    const street = classOf.get(strip.street);
    if (!street || street.cls.endsWith('_link')) continue;
    const r = rngOf(hashText(strip.street) ^ plan.seed);
    const edges = { 1: edgeOf(strip, 1), [-1]: edgeOf(strip, -1) } as Record<1 | -1, Edge>;
    const L = Math.min(edges[1].len[edges[1].len.length - 1]!, edges[-1].len[edges[-1].len.length - 1]!);
    let side: 1 | -1 = r() < 0.5 ? 1 : -1;
    for (let m = 8 + r() * 10; m < L - 6; m += S.lightSpacing / 2) {
      const { p, out: o } = at(edges[side], m);
      const q: P2 = [p[0] + o[0] * S.lightSetback, p[1] + o[1] * S.lightSetback];
      // The arm reaches back over the road.
      if (clear(q, 0.3)) out.lights.push({ x: q[0], z: q[1], facing: bearing([-o[0], -o[1]]), height: plan.lights.height, arm: plan.lights.arm });
      side = side > 0 ? -1 : 1;
    }
    for (let m = 14 + r() * 40; m < L - 10; m += S.hydrantSpacing) {
      const { p, out: o } = at(edges[1], m);
      const q: P2 = [p[0] + o[0] * S.hydrantSetback, p[1] + o[1] * S.hydrantSetback];
      if (clear(q, 0.5)) out.hydrants.push({ x: q[0], z: q[1], facing: bearing([-o[0], -o[1]]) });
    }
  }
  surface.drives.forEach((d, lane) => {
    if (d.kind !== 'backLane') return;
    let carried = S.poleSpacing / 2;
    for (let i = 1; i < d.line.length; i++) {
      const a = d.line[i - 1]!, b = d.line[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.01) continue;
      const dir: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      for (; carried < l; carried += S.poleSpacing) {
        const q: P2 = [a[0] + dir[0] * carried - dir[1] * S.poleAside, a[1] + dir[1] * carried + dir[0] * S.poleAside];
        if (!surface.inRoad(q, 2)) out.poles.push({ x: q[0], z: q[1], facing: bearing(dir), height: plan.poles.height, lane });
      }
      carried -= l;
    }
  });
  return out;
}
