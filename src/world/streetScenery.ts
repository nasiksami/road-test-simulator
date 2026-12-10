import { streetBarriers } from './boundary';
import type { StreetFurniture } from './furniture';
import { streetNameSigns } from './streetNames';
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
  /** Street lights, by kind of street (map polish pack A1). `spacing`: metres between lights on one side.
      `sides` 2: both sides, staggered by half the spacing; 1: the right side of the street's own direction only
      (always so on a one-way street: the other side is the median). `height`: the pole (m).
      Downtown is wherever large buildings cover `downtownCover` of the ground within a `downtownCell` square.
      These are typical figures for a prairie city, not a survey: residential streets lit from one side every
      50 m or so, collectors from both, arterials closer and taller, downtown closest. */
  lights: {
    residential: { spacing: 50, sides: 1, height: 7.6 },
    collector: { spacing: 64, sides: 2, height: 9 },
    arterial: { spacing: 46, sides: 2, height: 10.8 },
    downtown: { spacing: 34, sides: 2, height: 9 },
    link: { spacing: 50, sides: 1, height: 9 },
  } as Record<string, { spacing: number; sides: 1 | 2; height: number }>,
  downtownCell: 80,
  downtownCover: 0.22,
  lightSetback: 0.9,
  /** A lamp the map has is a street light if it stands within this of a curb; rule-placed lights keep this share
      of their spacing away from it. Other mapped lamps (park paths) are short path lamps. */
  mapLampCurb: 7,
  mapLampClear: 0.6,
  pathLampHeight: 4.5,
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

/** Is a point downtown? Where blocks (not houses) cover enough of the ground round it. */
function downtownTest(world: StreetWorld): (p: P2) => boolean {
  const C = STREET_SCENERY.downtownCell, cover = new Map<string, number>();
  for (const b of world.buildings) {
    if (b.kind !== 'block' || b.backdrop) continue;
    const cx = b.poly.reduce((s, p) => s + p[0], 0) / b.poly.length, cz = b.poly.reduce((s, p) => s + p[1], 0) / b.poly.length;
    const k = `${Math.floor(cx / C)},${Math.floor(cz / C)}`;
    cover.set(k, (cover.get(k) ?? 0) + b.area);
  }
  // The cell and its eight neighbours together, so one car park does not make a hole in downtown.
  return (p) => {
    let area = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) area += cover.get(`${Math.floor(p[0] / C) + i},${Math.floor(p[1] / C) + j}`) ?? 0;
    return area / (9 * C * C) >= STREET_SCENERY.downtownCover;
  };
}

/** Street lights along the streets (staggered side to side), hydrants now and then, and poles down the back lanes.
    No mailboxes, carts or fences yet: those belong to lots, which the real map does not have. */
export function streetFurnitureOf(world: StreetWorld, surface: StreetSurface, plan: FurniturePlan): StreetFurniture {
  const S = STREET_SCENERY;
  const out: StreetFurniture = { barriers: streetBarriers(world, surface), nameSigns: streetNameSigns(world, surface), lights: [], hydrants: [], mailboxes: [], carts: [], fences: [], poles: [] };
  const classOf = new Map(world.streets.map((s) => [s.id, s]));
  const clear = (p: P2, pad: number): boolean => !surface.inRoad(p, pad) && !surface.drivable(p) && !nearOpening(surface, p, 1.5);
  const downtown = downtownTest(world);
  // The lamps the map has: beside a curb they are street lights, facing the road; elsewhere short path lamps.
  const mapped: P2[] = [];
  for (const at of world.lamps ?? []) {
    let p: P2 = [at[0], at[1]];
    if (surface.inRoad(p, 0.3) || surface.drivable(p)) {
      // Mapped a little onto the asphalt: the nearest place behind the curb within 2.5 m, or it is left out.
      let moved: P2 | null = null;
      for (let t = 0.5; t <= 2.5 && !moved; t += 0.5) {
        for (let a = 0; a < 16 && !moved; a++) {
          const q: P2 = [p[0] + Math.sin((a * Math.PI) / 8) * t, p[1] - Math.cos((a * Math.PI) / 8) * t];
          if (!surface.inRoad(q, 0.5) && !surface.drivable(q)) moved = q;
        }
      }
      if (!moved) continue;
      p = moved;
    }
    const x = p[0], z = p[1];
    const beside = surface.curbDistance(p) <= S.mapLampCurb;
    let facing = 0;
    if (beside) {
      // Toward the nearest asphalt: the way the distance to the curb falls fastest.
      let best = Infinity;
      for (let a = 0; a < 16; a++) {
        const d: P2 = [Math.sin((a * Math.PI) / 8), -Math.cos((a * Math.PI) / 8)];
        for (let t = 0.5; t <= S.mapLampCurb + 1; t += 0.5) if (surface.inRoad([p[0] + d[0] * t, p[1] + d[1] * t])) { if (t < best) { best = t; facing = bearing(d); } break; }
      }
      if (best === Infinity) continue;
      mapped.push(p);
    }
    out.lights.push({ x, z, facing, height: beside ? S.lights.collector!.height : S.pathLampHeight, arm: plan.lights.arm });
  }
  const nearMapped = (q: P2, within: number): boolean => mapped.some((m) => Math.hypot(m[0] - q[0], m[1] - q[1]) < within);
  const nearSign = (q: P2): boolean => out.nameSigns.some((n) => Math.hypot(n.x - q[0], n.z - q[1]) < 1.2);
  for (const strip of surface.roads) {
    const street = classOf.get(strip.street);
    if (!street) continue;
    const r = rngOf(hashText(strip.street) ^ plan.seed);
    const edges = { 1: edgeOf(strip, 1), [-1]: edgeOf(strip, -1) } as Record<1 | -1, Edge>;
    const L = Math.min(edges[1].len[edges[1].len.length - 1]!, edges[-1].len[edges[-1].len.length - 1]!);
    const mid = strip.stations[Math.floor(strip.stations.length / 2)]!.p;
    const kind = street.cls.endsWith('_link') ? 'link' : downtown(mid) ? 'downtown'
      : street.cls === 'primary' || street.cls === 'secondary' ? 'arterial' : street.cls === 'tertiary' ? 'collector' : 'residential';
    const rule = S.lights[kind]!;
    const sides = strip.oneway ? 1 : rule.sides;
    // Even gaps from end to end: the first light a little way in from the intersection, the last the same.
    const first = Math.min(10, L / 2), run = L - 2 * first;
    const step = sides === 2 ? rule.spacing / 2 : rule.spacing;
    const gaps = Math.max(1, Math.round(run / step)), gap = run / gaps;
    let side: 1 | -1 = sides === 2 && r() < 0.5 ? -1 : 1;
    for (let k = 0; k <= gaps; k++) {
      const m = first + gap * k;
      for (const slide of [0, 3, -3, 6, -6]) {
        const { p, out: o } = at(edges[side], Math.max(1, Math.min(L - 1, m + slide)));
        const q: P2 = [p[0] + o[0] * S.lightSetback, p[1] + o[1] * S.lightSetback];
        if (!clear(q, 0.3) || nearSign(q)) continue;
        // The arm reaches back over the road.
        if (!nearMapped(q, rule.spacing * S.mapLampClear)) out.lights.push({ x: q[0], z: q[1], facing: bearing([-o[0], -o[1]]), height: rule.height, arm: plan.lights.arm });
        break;
      }
      if (sides === 2) side = side > 0 ? -1 : 1;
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
