import { pointInPolygon, type StreetSurface } from '../world/streetSurface';
import type { StreetWorld } from '../world/streetWorld';
import { boundingRect } from './realLayout';
import type { TreePlacement, TreeSpecies } from './treeLayout';

/* Trees on the real map (R8 stage (d)). Pure: no Three.js, no DOM, no Math.random.

   - Boulevard elms in rows along both sides of the residential and collector streets, between curb and sidewalk:
     City Park's streets are lined with them.
   - The trees the map itself marks.
   - Trees scattered through the parks.
   Nothing is planted on a road, in a curb cut, against a building, or within the clear distance of a corner. */

type P2 = [number, number];

export const REAL_TREES = {
  /** Streets that get boulevard rows. */
  classes: ['residential', 'unclassified', 'tertiary', 'secondary'] as string[],
  /** Trunk centre behind the curb line (m), spacing along the row (m, lowest and highest), and the clear distance from
      where a street's own surface ends at a junction. */
  setback: 1.7,
  spacing: [11, 17] as [number, number],
  cornerClear: 10,
  /** Boulevard elm heights (m) and crown spread (multiple of the model's). */
  height: [8.5, 14] as [number, number],
  spread: [0.85, 1.15] as [number, number],
  /** One park tree per this many square metres, and the most in all. */
  parkArea: 260,
  parkMost: 900,
  /** Clear of a building's outline (m). */
  buildingClear: 2.5,
} as const;

const rngOf = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};
const hashText = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

export function layoutRealTrees(world: StreetWorld, surface: StreetSurface, species: TreeSpecies[]): TreePlacement[] {
  const T = REAL_TREES;
  const of = (kind: string): TreeSpecies[] => species.filter((s) => s.kind === kind);
  const elms = of('elm').filter((s) => s.size !== 'small'), maples = of('maple'), spruces = of('spruce');
  if (!elms.length && !maples.length && !spruces.length) return [];
  const anyOf = (list: TreeSpecies[], r: () => number): TreeSpecies => { const l = list.length ? list : species; return l[Math.floor(r() * l.length)]!; };

  // Buildings as circles on a coarse grid: quick to test, and generous enough for a trunk.
  const CELL = 40;
  const buildings = new Map<string, { c: P2; r: number }[]>();
  for (const b of world.buildings) {
    if (b.poly.length < 3) continue;
    const rect = boundingRect(b.poly.map((p): P2 => [p[0], p[1]]));
    const item = { c: rect.c, r: Math.hypot(rect.hu, rect.hv) * 0.8 };
    for (let x = Math.floor((rect.c[0] - item.r - 4) / CELL); x <= Math.floor((rect.c[0] + item.r + 4) / CELL); x++) {
      for (let z = Math.floor((rect.c[1] - item.r - 4) / CELL); z <= Math.floor((rect.c[1] + item.r + 4) / CELL); z++) { const k = `${x},${z}`; const c = buildings.get(k); if (c) c.push(item); else buildings.set(k, [item]); }
    }
  }
  const builtOn = (p: P2): boolean => (buildings.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []).some((b) => Math.hypot(p[0] - b.c[0], p[1] - b.c[1]) < b.r + T.buildingClear);
  const inCut = (p: P2): boolean => surface.openings.some((o) => Math.hypot(p[0] - (o.a[0] + o.b[0]) / 2, p[1] - (o.a[1] + o.b[1]) / 2) < Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) / 2 + 2.5);
  const free = (p: P2, roadClear: number): boolean => !surface.inRoad(p, roadClear) && !surface.drivable(p) && !inCut(p) && !builtOn(p);

  const out: TreePlacement[] = [];
  const add = (s: TreeSpecies, p: P2, r: () => number, role: TreePlacement['role'], height: number, spread: number, row: string | null): void => {
    const stretch = 0.9 + r() * 0.2;
    out.push({ variant: s.variant, role, x: p[0], z: p[1], rotation: r() * Math.PI * 2, scale: height / s.height, spread, stretch: r() < 0.5 ? stretch : 1 / stretch, lean: r() * 0.04, leanDir: r() * Math.PI * 2, mirror: r() < 0.5, tint: r(), lotId: null, row });
  };

  // --- Boulevard rows.
  const classOf = new Map(world.streets.map((s) => [s.id, s.cls]));
  for (const strip of surface.roads) {
    if (!T.classes.includes(classOf.get(strip.street) ?? '')) continue;
    for (const side of [1, -1] as const) {
      const r = rngOf(hashText(`trees:${strip.street}:${side}`));
      const st = strip.stations;
      const pts = st.map((s): P2 => { const e = side > 0 ? s.r : s.l, l = Math.hypot(e[0] - s.p[0], e[1] - s.p[1]) || 1; return [e[0] + ((e[0] - s.p[0]) / l) * T.setback, e[1] + ((e[1] - s.p[1]) / l) * T.setback]; });
      let total = 0;
      const lens = pts.map((p, i) => (i ? (total += Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1])) : 0));
      const elm = anyOf(elms, r);   // one kind down a row, as planted
      let seg = 1;
      for (let m = T.cornerClear + r() * 4; m < total - T.cornerClear; m += T.spacing[0] + r() * (T.spacing[1] - T.spacing[0])) {
        while (seg < lens.length - 1 && lens[seg]! < m) seg++;
        const t = (m - lens[seg - 1]!) / (lens[seg]! - lens[seg - 1]! || 1);
        const p: P2 = [pts[seg - 1]![0] + (pts[seg]![0] - pts[seg - 1]![0]) * t, pts[seg - 1]![1] + (pts[seg]![1] - pts[seg - 1]![1]) * t];
        if (!free(p, 1.2)) continue;
        add(elm, p, r, 'boulevard', T.height[0] + r() * (T.height[1] - T.height[0]), T.spread[0] + r() * (T.spread[1] - T.spread[0]), `${strip.street}:${side}`);
      }
    }
  }

  // --- The map's own trees.
  world.trees.forEach((t, i) => {
    const r = rngOf(hashText(`mapped:${i}`)), p: P2 = [t[0], t[1]];
    if (free(p, 1)) add(anyOf(r() < 0.7 ? maples : spruces, r), p, r, 'front', 6 + r() * 5, 0.9 + r() * 0.25, null);
  });

  // --- Parks.
  let planted = 0;
  world.areas.forEach((area, i) => {
    if (area.kind !== 'park') return;
    const poly = area.poly.map((p): P2 => [p[0], p[1]]);
    const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
    const r = rngOf(hashText(`park:${i}`)), step = Math.sqrt(T.parkArea);
    for (let x = Math.min(...xs); x < Math.max(...xs); x += step) {
      for (let z = Math.min(...zs); z < Math.max(...zs); z += step) {
        const p: P2 = [x + r() * step, z + r() * step], roll = r();
        if (planted >= T.parkMost || !pointInPolygon(p, poly) || !free(p, 4)) continue;
        add(anyOf(roll < 0.45 ? elms : roll < 0.8 ? maples : spruces, r), p, r, 'fill', 7 + r() * 7, 0.9 + r() * 0.3, null);
        planted++;
      }
    }
  });
  return out;
}
