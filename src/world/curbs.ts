import type { CrossRoad, World } from './types';

/* The curb line of the four-way layout, shared by the rules and the road mesh generator: the curb a player sees is
   the curb a strike is marked against.

   In each quadrant the curb runs along the north-south road, turns the corner on an arc of `cornerRadius`, and runs
   along the east-west road. Seen as a shape, each block (the land beyond the curb) is a quarter-plane with its corner
   rounded, so the distance to it has a simple exact form. Pure: no Three.js, no DOM. */

export type { Rect } from './types';

/** The cross street's cross-section: its own (a collector) or the main street's. */
export function crossRoadOf(world: World): CrossRoad {
  const r = world.road;
  return world.crossRoad ?? { halfWidth: r.halfWidth, laneOffset: r.laneOffset, lanes: 1, laneWidth: 2 * r.laneOffset, centreLine: r.centreLine, parking: true };
}

/** Centre line to curb face of the main street ('ns') or the cross street ('ew'). */
export function halfWidthOf(world: World, road: 'ns' | 'ew'): number {
  return road === 'ns' ? world.road.halfWidth : (world.crossRoad?.halfWidth ?? world.road.halfWidth);
}

/** Curb face to the property line: curb top, boulevard and sidewalk. */
export function propertyOffset(world: World): number {
  const r = world.road;
  return r.curb.top + r.boulevard + r.sidewalk;
}

/** Signed distance (m) from a point to the nearest curb face: positive on the road, negative beyond the curb. */
export function curbClearance(world: World, x: number, z: number): number {
  const r = world.road.cornerRadius;
  const cx = halfWidthOf(world, 'ns') + r, cz = halfWidthOf(world, 'ew') + r;
  // Distance to the quarter-plane {|x| >= cx, |z| >= cz}, then pushed out by r, rounds its corner by r.
  const dx = cx - Math.abs(x), dz = cz - Math.abs(z);
  const toQuarter = dx <= 0 && dz <= 0 ? Math.max(dx, dz) : Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
  return toQuarter - r;
}

/** One quadrant's curb, as a path measured in metres from the far (drawn) end of the north-south road. */
export interface CurbPath {
  sx: 1 | -1;
  sz: 1 | -1;
  /** Length of the straight along the north-south road, of the corner arc, and of the straight along the east-west road. */
  straightNS: number;
  arc: number;
  straightEW: number;
  total: number;
}

export const QUADRANTS: ReadonlyArray<readonly [1 | -1, 1 | -1]> = [[1, 1], [-1, 1], [1, -1], [-1, -1]];

export function curbPath(world: World, sx: 1 | -1, sz: 1 | -1): CurbPath {
  const { cornerRadius: r, drawnLength: L } = world.road;
  // The straight along the main street ends where the cross street's corner begins, and the other way round.
  const straightNS = L - (halfWidthOf(world, 'ew') + r), straightEW = L - (halfWidthOf(world, 'ns') + r);
  const arc = (r * Math.PI) / 2;
  return { sx, sz, straightNS, arc, straightEW, total: straightNS + straightEW + arc };
}

/** The point `d` metres beyond the curb face (into the block; negative = onto the road) at distance `s` along the
    path, and the direction along the path there (unit x, z). */
export function pathPoint(world: World, p: CurbPath, s: number, d: number): { x: number; z: number; tx: number; tz: number } {
  const { cornerRadius: r, drawnLength: L } = world.road;
  const Hx = halfWidthOf(world, 'ns'), Hz = halfWidthOf(world, 'ew');
  const cx = Hx + r, cz = Hz + r;
  let ax: number, az: number, tax: number, taz: number;
  if (s <= p.straightNS) {
    ax = Hx + d; az = L - s; tax = 0; taz = -1;
  } else if (s <= p.straightNS + p.arc) {
    // Round the corner centre (cx, cz), from pointing at -x to pointing at -z; offsets move toward the centre.
    const t = (s - p.straightNS) / r;
    const rr = r - d;
    ax = cx - rr * Math.cos(t); az = cz - rr * Math.sin(t);
    tax = Math.sin(t); taz = -Math.cos(t);
  } else {
    ax = Hx + r + (s - p.straightNS - p.arc); az = Hz + d; tax = 1; taz = 0;
  }
  return { x: p.sx * ax, z: p.sz * az, tx: p.sx * tax, tz: p.sz * taz };
}

/** Distance along the path where it is level with a point on one of its straights: for a z on the north-south
    straight, or an x on the east-west straight (both as signed world coordinates). */
export function sOnStraight(world: World, p: CurbPath, axis: 'z' | 'x', value: number): number {
  const L = world.road.drawnLength, r = world.road.cornerRadius;
  return axis === 'z' ? L - Math.abs(value) : p.straightNS + p.arc + (Math.abs(value) - (halfWidthOf(world, 'ns') + r));
}
