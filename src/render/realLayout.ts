import type { StreetSurface } from '../world/streetSurface';
import type { StreetWorld } from '../world/streetWorld';
import type { GaragePlacement, HouseModelInfo, HousePlacement } from './houseLayout';

/* Buildings on the real map's footprints (R8 stage (d)). Pure: no Three.js, no DOM.

   - A house footprint takes the house model whose shape is nearest its own, turned to face the nearest street and
     scaled (within limits) to fit inside the footprint.
   - A garage footprint takes a garage of its own width and depth, its door toward the nearest back lane or driveway,
     or the street if there is none near.
   - Everything else (downtown and mid-size blocks, the exam centre) is its own outline pushed up to its height.
   - Backdrop buildings (outside the driveable core) are placed the same way and flagged, so the renderer can keep
     them at the lowest detail. */

type P2 = [number, number];

export interface RealHouse extends HousePlacement { seed: number; backdrop: boolean; y: number }
export interface RealGarage extends GaragePlacement { seed: number; backdrop: boolean; y: number }
export interface RealBlock {
  /** Middle of the footprint, and the outline about it (clockwise seen from above, north up). */
  x: number;
  z: number;
  y: number;
  outline: P2[];
  height: number;
  levels: number;
  seed: number;
  exam: boolean;
  backdrop: boolean;
  /** The side facing the nearest street: where the exam centre's doors and sign go. */
  front: { a: P2; b: P2 };
}
export interface RealLayout { houses: RealHouse[]; garages: RealGarage[]; blocks: RealBlock[]; skipped: number }

/** Fixed rules of the fit. */
export const REAL_LAYOUT = {
  /** A house model may shrink or grow this much to fit its footprint. */
  minScale: 0.7,
  maxScale: 1.3,
  /** Garage sizes are rounded to this (m), so garages share shapes, and kept within these limits. */
  garageStep: 0.5,
  garageMin: 3,
  garageMax: 9,
  /** Footprints smaller than this (m²) are sheds: not built. */
  minArea: 8,
  /** A garage door faces a back lane or driveway within this (m), else the street. */
  driveReach: 14,
} as const;

const hash = (n: number): number => { let x = (n ^ 0x9e3779b9) >>> 0; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return (x ^ (x >>> 16)) >>> 0; };

/** The smallest rectangle round a polygon that lies along one of its sides. */
export function boundingRect(poly: P2[]): { c: P2; u: P2; hu: number; hv: number } {
  let best = { c: [0, 0] as P2, u: [1, 0] as P2, hu: 0, hv: 0 }, bestArea = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.5) continue;
    const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], v: P2 = [-u[1], u[0]];
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of poly) { const pu = p[0] * u[0] + p[1] * u[1], pv = p[0] * v[0] + p[1] * v[1]; u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv); }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestArea) {
      bestArea = area;
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { c: [u[0] * cu + v[0] * cv, u[1] * cu + v[1] * cv], u, hu: (u1 - u0) / 2, hv: (v1 - v0) / 2 };
    }
  }
  return best;
}

function nearestOn(lines: P2[][], p: P2): { d: number; q: P2 } {
  let d = Infinity, q: P2 = p;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!, b = line[i]!;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      const x = a[0] + dx * t, z = a[1] + dz * t, e = Math.hypot(p[0] - x, p[1] - z);
      if (e < d) { d = e; q = [x, z]; }
    }
  }
  return { d, q };
}

/** Which way a rectangle's front faces (a unit vector along one of its sides) to look at a point, and its width
    across that front and depth back from it. */
function facing(rect: ReturnType<typeof boundingRect>, toward: P2): { f: P2; width: number; depth: number } {
  const v: P2 = [-rect.u[1], rect.u[0]];
  const d: P2 = [toward[0] - rect.c[0], toward[1] - rect.c[1]];
  const du = d[0] * rect.u[0] + d[1] * rect.u[1], dv = d[0] * v[0] + d[1] * v[1];
  // Measured from the rectangle's edge, not its middle: a long house beside the street faces it with its long side.
  if (Math.abs(du) - rect.hu > Math.abs(dv) - rect.hv) return { f: du > 0 ? rect.u : [-rect.u[0], -rect.u[1]], width: rect.hv * 2, depth: rect.hu * 2 };
  return { f: dv > 0 ? v : [-v[0], -v[1]], width: rect.hu * 2, depth: rect.hv * 2 };
}

export function layoutRealBuildings(world: StreetWorld, surface: StreetSurface, models: HouseModelInfo[]): RealLayout {
  const L = REAL_LAYOUT;
  const streets = [...surface.roads.map((r) => r.stations.map((s) => s.p)), ...world.backdropRoads.map((r) => r.line.map((p): P2 => [p[0], p[1]]))];
  const drives = surface.drives.map((d) => d.line);
  // Streets near a point, by a coarse grid, so each building looks at a handful of lines and not all of them.
  const CELL = 120;
  const grid = new Map<string, P2[][]>();
  const cellOf = (x: number, z: number): string => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  const index = (lines: P2[][], tag: string): void => {
    for (const line of lines) {
      const seen = new Set<string>();
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1]!, b = line[i]!, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL / 2)));
        for (let k = 0; k <= n; k++) {
          const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n;
          for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) seen.add(`${tag}${cellOf(x + ix * CELL, z + iz * CELL)}`);
        }
      }
      for (const key of seen) { const c = grid.get(key); if (c) c.push(line); else grid.set(key, [line]); }
    }
  };
  index(streets, 's');
  index(drives, 'd');
  const near = (tag: string, p: P2): { d: number; q: P2 } => nearestOn(grid.get(`${tag}${cellOf(p[0], p[1])}`) ?? [], p);

  const out: RealLayout = { houses: [], garages: [], blocks: [], skipped: 0 };
  const shapes = models.map((m) => ({ m, w: m.x1 - m.x0, d: m.z1 - m.z0 }));
  for (const b of world.buildings) {
    if (b.area < L.minArea || b.poly.length < 3) { out.skipped++; continue; }
    const poly = b.poly.map((p): P2 => [p[0], p[1]]);
    const rect = boundingRect(poly);
    if (rect.hu < 1 || rect.hv < 1) { out.skipped++; continue; }
    const seed = hash(b.osmWay), backdrop = b.backdrop === true;
    const street = near('s', rect.c);
    const y = surface.groundHeight(rect.c);
    if (b.kind === 'house' && shapes.length) {
      const { f, width, depth } = facing(rect, street.q);
      // The model shaped most like the footprint; among near ties the seed picks, so a row of like lots varies.
      const want = Math.log(width / depth);
      const ranked = shapes.map((s) => ({ s, miss: Math.abs(Math.log(s.w / s.d) - want) })).sort((p, q) => p.miss - q.miss);
      const close = ranked.filter((r) => r.miss < ranked[0]!.miss + 0.12);
      const { m, w, d } = close[seed % close.length]!.s;
      const scale = Math.max(L.minScale, Math.min(L.maxScale, Math.min(width / w, depth / d)));
      const mirror = (seed >>> 8) % 2 === 1;
      const rotation = Math.atan2(f[0], f[1]);
      // The model's own middle (across, and front to back) goes on the footprint's middle.
      const mx = ((m.x0 + m.x1) / 2) * scale * (mirror ? -1 : 1), mz = ((m.z0 + m.z1) / 2) * scale;
      const ax: P2 = [Math.cos(rotation), -Math.sin(rotation)];
      out.houses.push({ lotId: `osm-${b.osmWay}`, model: m.name, mirror, scale, rotation, x: rect.c[0] - ax[0] * mx - f[0] * mz, z: rect.c[1] - ax[1] * mx - f[1] * mz, seed, backdrop, y });
    } else if (b.kind === 'garage') {
      const drive = near('d', rect.c);
      const { f, width, depth } = facing(rect, drive.d < L.driveReach ? drive.q : street.q);
      const size = (v: number): number => Math.max(L.garageMin, Math.min(L.garageMax, Math.round(v / L.garageStep) * L.garageStep));
      const w = size(width), dp = size(depth);
      out.garages.push({ lotId: `osm-${b.osmWay}`, width: w, depth: dp, attached: false, scale: 1, rotation: Math.atan2(f[0], f[1]), x: rect.c[0] + (f[0] * dp) / 2, z: rect.c[1] + (f[1] * dp) / 2, seed, backdrop, y });
    } else {
      // The side of the outline that looks most squarely at the street, longest first among those that do.
      const c: P2 = [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
      const cw = poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;
      const ring = cw ? poly : [...poly].reverse();
      // The exam centre fronts the street the test starts on.
      const aim: P2 = b.kind === 'examCentre' ? [world.start.x, world.start.z] : street.q;
      const to: P2 = [aim[0] - c[0], aim[1] - c[1]], tl = Math.hypot(to[0], to[1]) || 1;
      let front = { a: ring[0]!, b: ring[1]! }, score = -Infinity;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!, e = ring[(i + 1) % ring.length]!, l = Math.hypot(e[0] - a[0], e[1] - a[1]);
        if (l < 3) continue;
        // Clockwise seen from above with z to the south: the way out of the building is to the left of each side.
        const n: P2 = [(e[1] - a[1]) / l, -(e[0] - a[0]) / l];
        const s = ((n[0] * to[0] + n[1] * to[1]) / tl) * Math.min(l, 30);
        if (s > score) { score = s; front = { a, b: e }; }
      }
      const rel = (p: P2): P2 => [p[0] - c[0], p[1] - c[1]];
      out.blocks.push({ x: c[0], z: c[1], y, outline: ring.map(rel), height: b.height ?? 7, levels: b.levels ?? 2, seed, exam: b.kind === 'examCentre', backdrop, front: { a: rel(front.a), b: rel(front.b) } });
    }
  }
  return out;
}
