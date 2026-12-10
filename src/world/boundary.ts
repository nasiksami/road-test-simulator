import { outsideBoundary, makeBoundary } from '../sim/boundary';
import type { StreetSurface } from './streetSurface';
import type { StreetWorld } from './streetWorld';

/* Where the streets that lead out of the map are closed (map polish pack A1). Every street whose end is the edge of
   the map gets a barrier across it, just inside the wall the player's car cannot pass (`world.boundary`), or near
   the street's own end where that comes first. Pure: the renderer draws the barriers, the sim stops the car at
   them, and both get them from here. */

type P2 = [number, number];

export interface Barrier {
  x: number;
  z: number;
  /** Bearing the barrier's face looks toward: back down the street, at the driver coming up to it (radians). */
  facing: number;
  /** Across the road, curb to curb and a little more (m). */
  width: number;
  street: string;
}

export const BARRIER = {
  /** The barrier stands this far inside the wall, or this far short of the street's end. */
  inside: 2.5,
  beforeEnd: 4,
  /** And never nearer than this to the intersection the street comes from. */
  afterJunction: 6,
  /** Past each curb. */
  overhang: 0.5,
  /** Depth of its footprint along the road (m). */
  depth: 0.7,
} as const;

export function streetBarriers(world: StreetWorld, surface: StreetSurface): Barrier[] {
  if (!world.boundary) return [];
  const wall = makeBoundary(world.boundary);
  const out: Barrier[] = [];
  const strips = new Map(surface.roads.map((r) => [r.street, r]));
  for (const s of world.streets) {
    for (const end of ['a', 'b'] as const) {
      const e = s[end];
      if (!('end' in e) || e.end !== 'edge') continue;
      const strip = strips.get(s.id);
      if (!strip || strip.stations.length < 2) continue;
      // The street's cross-sections from the intersection outward.
      const st = end === 'b' ? strip.stations : [...strip.stations].reverse();
      const at = [0];
      for (let i = 1; i < st.length; i++) at.push(at[i - 1]! + Math.hypot(st[i]!.p[0] - st[i - 1]!.p[0], st[i]!.p[1] - st[i - 1]!.p[1]));
      const total = at[at.length - 1]!;
      const point = (m: number): { p: P2; d: P2; hw: number } => {
        let i = 1;
        while (i < st.length - 1 && at[i]! < m) i++;
        const a = st[i - 1]!, b = st[i]!, len = at[i]! - at[i - 1]! || 1, t = Math.max(0, Math.min(1, (m - at[i - 1]!) / len));
        return { p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t], d: [(b.p[0] - a.p[0]) / len, (b.p[1] - a.p[1]) / len], hw: a.hw + (b.hw - a.hw) * t };
      };
      // Where the street's middle first passes the wall.
      let cross = total;
      for (let m = 0; m <= total; m += 0.5) if (outsideBoundary(wall, ...point(m).p)) { cross = m; break; }
      // Clear of the intersection where there is room; but always this side of the wall.
      const m = Math.max(Math.min(BARRIER.afterJunction, total / 2, Math.max(0, cross - 1)), Math.min(cross - BARRIER.inside, total - BARRIER.beforeEnd));
      const { p, d, hw } = point(m);
      out.push({ x: p[0], z: p[1], facing: Math.atan2(-d[0], d[1]), width: hw * 2 + BARRIER.overhang * 2, street: s.id });
    }
  }
  return out;
}
