import { crossRoadOf, halfWidthOf } from './curbs';
import { curbOpenings, streetFurniture, type Road } from './furniture';
import { ownsSide, spanWithin, zRange } from './grid';
import type { Grid, World } from './types';

/* Cars parked at the curb (R5 stage (d)). Pure and deterministic from `parkingPlan`, so the simulation (which makes
   them solid) and the renderer (which draws them) agree on every car. Cars park facing the way traffic flows on their
   side, in the parking lane, and never on a driveway or lane mouth, by a hydrant, near a corner, at the pull-over zone,
   in front of the start or in a no-parking stretch. */

export interface ParkedCar {
  x: number;
  z: number;
  /** Radians, 0 = north, clockwise (as the player's car). */
  heading: number;
  length: number;
  width: number;
  /** Index into `parkingPlan.models` and `parkingPlan.colours`. */
  model: number;
  colour: number;
  /** Which space of the town it stands in (`townParkingSpaces`); set for the town's cars, not a lone intersection's. */
  space?: number;
}

/** A place in the parking lane where a car may stand (R6 stage (c2)): taken by a parked car at the start of the test,
    or free. A free space is as long as the car the plan would have put there. */
export interface ParkingSpace {
  index: number;
  x: number;
  z: number;
  heading: number;
  length: number;
  width: number;
  /** The car parked there at the start, if any. */
  car: ParkedCar | null;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** Stretches of curb (along the road) where nobody may park, on one side of one road. */
export function noParkingStretches(world: World, road: Road, side: 1 | -1, hydrants: Array<{ x: number; z: number }>): Array<[number, number]> {
  const plan = world.parkingPlan, c = plan.clear;
  const H = halfWidthOf(world, road);
  const out: Array<[number, number]> = [];
  for (const [a, b] of curbOpenings(world, road, side)) out.push([a - c.driveway, b + c.driveway]);
  for (const h of hydrants) {
    const onSide = road === 'ns' ? Math.sign(h.x) === side && Math.abs(h.x) < H + 4 : Math.sign(h.z) === side && Math.abs(h.z) < H + 4;
    if (!onSide) continue;
    const along = road === 'ns' ? h.z : h.x;
    out.push([along - c.hydrant, along + c.hydrant]);
  }
  // The intersection: no parking near the crossings and the corner (see `clear`). Traffic keeps right, so on the
  // north-south road the east side flows north (toward -z) and on the east-west road the south side flows east.
  const flow = road === 'ns' ? -side : side;
  // Along this road the corner ends at the other road's curb plus the radius; its crossing is where the other road's
  // traffic crosses it.
  const cornerEnd = halfWidthOf(world, road === 'ns' ? 'ew' : 'ns') + world.road.cornerRadius;
  const crossingAt = road === 'ns' ? world.crosswalk.nearZ : (world.crosswalkEw?.near ?? world.crosswalk.nearZ);
  const marked = world.crosswalk.marked.includes(road);
  for (const end of [1, -1] as const) {
    const approach = end * flow < 0;
    const fromCrossing = crossingAt + (approach && marked ? c.crosswalkBefore : c.crosswalkAfter);
    const reach = Math.max(fromCrossing, cornerEnd + c.corner);
    out.push(end > 0 ? [0, reach] : [-reach, 0]);
  }
  // The pull-over zone and the start are on the north-south road's east side (the test route).
  if (road === 'ns' && side === Math.sign(world.start.x)) {
    out.push([world.pullOver.farZ - c.pullOverAfter, world.pullOver.nearZ + c.pullOverBefore]);
    const half = world.vehicle.length / 2;
    out.push([world.start.z - half - c.startAhead, world.start.z + half + c.startBehind]);
  }
  for (const n of plan.noParking) if (n.road === road && n.side === side) out.push([Math.min(n.from, n.to), Math.max(n.from, n.to)]);
  return out;
}

export function parkedCars(world: World): ParkedCar[] {
  return parkingLayout(world).cars;
}

/** The parked cars and the free spaces between them, from one pass of the plan (so the cars are exactly
    `parkedCars`). A free space is where the plan's dice said "no car this time". */
export function parkingLayout(world: World): { cars: ParkedCar[]; free: Omit<ParkedCar, 'colour'>[] } {
  const plan = world.parkingPlan;
  const free: Omit<ParkedCar, 'colour'>[] = [];
  const { hydrants } = streetFurniture(world);
  const out: ParkedCar[] = [];
  // A cross street with no parking (a collector) gets none; the main street always has a parking lane.
  const roads: Road[] = crossRoadOf(world).parking ? ['ns', 'ew'] : ['ns'];
  let stream = 0;
  for (const road of roads) {
    for (const side of [1, -1] as const) {
      const blocked = noParkingStretches(world, road, side, hydrants);
      // Traffic keeps right: on the ns road the east side runs north; on the ew road the south side runs east.
      const heading = road === 'ns' ? (side > 0 ? 0 : Math.PI) : side > 0 ? Math.PI / 2 : -Math.PI / 2;
      for (const dir of [1, -1]) {
        const r = rng(plan.seed ^ Math.imul(++stream, 0x9e3779b1));
        let t = 0;
        while (t < plan.extent) {
          const model = Math.floor(r() * plan.models.length);
          const m = plan.models[model]!;
          // The stretch this car would take, as an along range.
          const a0 = dir > 0 ? t : -(t + m.length), a1 = dir > 0 ? t + m.length : -t;
          const hit = blocked.find(([b0, b1]) => a1 > b0 && a0 < b1);
          if (hit) {
            // Jump past the blocked stretch.
            t = (dir > 0 ? hit[1] : -hit[0]) + 0.3;
            continue;
          }
          const along = (a0 + a1) / 2;
          const across = halfWidthOf(world, road) - plan.curbGap - m.width / 2;
          const [x, z] = road === 'ns' ? [side * across, along] : [along, side * across];
          if (r() < plan.chance) out.push({ x, z, heading, length: m.length, width: m.width, model, colour: Math.floor(r() * plan.colours.length) });
          else free.push({ x, z, heading, length: m.length, width: m.width, model });
          t += m.length + plan.gap[0] + r() * (plan.gap[1] - plan.gap[0]);
        }
      }
    }
  }
  return { cars: out, free };
}

/** Every parked car in the town, in world coordinates. Each intersection parks its own streets as if it stood alone;
    a car is kept where its intersection owns the curb (the side seam), and wholly inside it, so cars from two
    neighbourhoods never overlap at a seam. */
export function townParkedCars(grid: Grid): ParkedCar[] {
  return townParkingSpaces(grid).flatMap((s) => (s.car ? [s.car] : []));
}

const spaceCache = new WeakMap<Grid, ParkingSpace[]>();

/** Every parking space in the town, taken or free, in world coordinates, numbered in a fixed order (cars first, as
    `townParkedCars` lists them, then the free spaces). Kept where the intersection owns the curb, as the cars are. */
export function townParkingSpaces(grid: Grid): ParkingSpace[] {
  const cached = spaceCache.get(grid);
  if (cached) return cached;
  const keep = (g: Grid['intersections'][number]) => (c: { x: number; z: number; heading: number; length: number }): boolean => {
    const alongMain = Math.abs(Math.sin(c.heading)) < 0.5;
    if (!alongMain) return ownsSide(grid, g, c.x, c.z);
    return spanWithin(zRange(grid, g, c.x >= 0 ? 'east' : 'west'), c.z - c.length / 2, c.z + c.length / 2);
  };
  const layouts = grid.intersections.map((g) => {
    const l = parkingLayout(g.local);
    return {
      cars: l.cars.map((car) => ({ ...car, z: car.z + g.z })).filter(keep(g)),
      free: l.free.map((f) => ({ ...f, z: f.z + g.z })).filter(keep(g)),
    };
  });
  const spaces: ParkingSpace[] = [];
  for (const l of layouts) {
    for (const car of l.cars) {
      const index = spaces.length;
      spaces.push({ index, x: car.x, z: car.z, heading: car.heading, length: car.length, width: car.width, car: { ...car, space: index } });
    }
  }
  for (const l of layouts) {
    for (const f of l.free) spaces.push({ index: spaces.length, x: f.x, z: f.z, heading: f.heading, length: f.length, width: f.width, car: null });
  }
  spaceCache.set(grid, spaces);
  return spaces;
}

/** True if two rectangles (centre, heading as above, length along the heading, width across) overlap. */
export function rectanglesOverlap(
  a: { x: number; z: number; heading: number; length: number; width: number },
  b: { x: number; z: number; heading: number; length: number; width: number },
): boolean {
  const axes = (h: number): [[number, number], [number, number]] => [[Math.sin(h), -Math.cos(h)], [Math.cos(h), Math.sin(h)]];
  const corners = (c: typeof a): Array<[number, number]> => {
    const [[fx, fz], [rx, rz]] = axes(c.heading);
    const hl = c.length / 2, hw = c.width / 2;
    return [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([i, j]) => [c.x + fx * hl * i! + rx * hw * j!, c.z + fz * hl * i! + rz * hw * j!]);
  };
  const ca = corners(a), cb = corners(b);
  for (const [ax, az] of [...axes(a.heading), ...axes(b.heading)]) {
    const project = (pts: Array<[number, number]>): [number, number] => {
      let lo = Infinity, hi = -Infinity;
      for (const [x, z] of pts) { const p = x * ax + z * az; lo = Math.min(lo, p); hi = Math.max(hi, p); }
      return [lo, hi];
    };
    const [a0, a1] = project(ca), [b0, b1] = project(cb);
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}
