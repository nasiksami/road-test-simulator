import { curbClearance, propertyOffset } from './curbs';
import type { Grid, GridIntersection, Intersection, Lot, Seam, TownFile, World, WorldSign } from './types';

/* The town (R6 stage (a0)): a main street crossed by several streets. Pure: no Three.js, no DOM.

   Every layout module works on one intersection at a time, in that intersection's own frame (its centre at the
   origin), exactly as R5 wrote them for the single intersection. Each intersection is laid out as if it stood alone,
   then the results are joined: where two neighbourhoods meet, the seams written by `npm run world` decide which one
   keeps what (see scripts/world-lots.mjs). This keeps the road test's intersection exactly as it was: its own layout
   is computed from exactly the same inputs as before, and only things beyond its seams are dropped.

   Ownership, going north from one intersection to the next:
     - road surface, paint, back lanes, block fills, fill trees and power poles: the road seam;
     - lots, and everything along a curb (curbs, boulevards, sidewalks, parked cars, lights, hydrants, carts, fences,
       boulevard trees): the side seam on that side of the main street, which falls on a lot line;
     - each lot's house and yard trees: the lot's own intersection, if it keeps the lot. */

/** World x, z of a point in an intersection's own frame, and back. */
export const toWorldZ = (ix: { z: number }, localZ: number): number => localZ + ix.z;

/** Translate a local World's dated fields (the test route's places) into another intersection's frame. */
function shiftRoute(file: TownFile, dz: number): Pick<World, 'schoolZone' | 'pullOver' | 'start'> {
  return {
    schoolZone: { ...file.schoolZone, startZ: file.schoolZone.startZ - dz, endZ: file.schoolZone.endZ - dz },
    pullOver: { nearZ: file.pullOver.nearZ - dz, farZ: file.pullOver.farZ - dz },
    start: { ...file.start, z: file.start.z - dz, pullOutZoneMinZ: file.start.pullOutZoneMinZ - dz },
  };
}

/** One intersection's World in its own frame. `foreignSigns` (world coordinates) are the signs of the intersections
    laid out before it: its trees, posts and driveways keep clear of them too. The first intersection gets none, so
    its layout is exactly what it was alone. */
function localWorld(file: TownFile, ix: Intersection, foreignSigns: WorldSign[]): World {
  const { route: _route, intersections: _all, streets, parkingPlan, furniturePlan, ...shared } = file;
  void _route; void _all;
  const world: World = {
    ...shared,
    ...shiftRoute(file, ix.z),
    id: ix.z === 0 ? file.id : `${file.id}:${ix.id}`,
    stopLineZ: ix.stopLineZ,
    crosswalk: ix.crosswalk,
    signs: [...ix.signs, ...foreignSigns.map((s) => ({ ...s, z: s.z - ix.z }))],
    parkingPlan: { ...parkingPlan, noParking: ix.noParking },
    furniturePlan: { ...furniturePlan, mailboxes: ix.mailboxes },
    streets: { ...streets, ew: ix.street },
    lots: ix.lots,
    lanes: ix.lanes,
    fills: ix.fills,
  };
  if (ix.crossRoad) world.crossRoad = ix.crossRoad;
  if (ix.control) world.control = ix.control;
  if (ix.stopLineX !== undefined) world.stopLineX = ix.stopLineX;
  if (ix.crosswalkEw) world.crosswalkEw = ix.crosswalkEw;
  if (ix.reserved) world.reserved = ix.reserved;
  return world;
}

/** The town from the world file. It is also the road test intersection's World, in the town's frame. */
export function buildGrid(file: TownFile): Grid {
  const order = [...file.intersections].sort((a, b) => b.z - a.z);   // south first: the order `npm run world` used
  const signsSoFar: WorldSign[] = [];
  const built = new Map<string, GridIntersection>();
  for (const ix of order) {
    built.set(ix.id, { id: ix.id, z: ix.z, street: ix.street, local: localWorld(file, ix, signsSoFar), signs: ix.signs, seams: ix.seams });
    for (const s of ix.signs) signsSoFar.push({ ...s, z: s.z + ix.z });
  }
  const intersections = order.map((ix) => built.get(ix.id)!);
  const route = intersections.find((g) => g.id === file.route);
  if (!route) throw new Error(`world: the route intersection "${file.route}" is not in the list`);
  if (route.z !== 0) throw new Error('world: the road test intersection must sit at z 0 (the simulation reads it in the town frame)');
  return { ...route.local, route: file.route, intersections };
}

// --- Ownership -------------------------------------------------------------------------------------------------------

/** World z range an intersection owns along the main street: (north, south], from the road seam or a side's seam.
    The ends of the town stop at the main street's drawn length. */
export function zRange(grid: Grid, g: GridIntersection, which: keyof Seam): [number, number] {
  const L = grid.road.drawnLength;
  return [g.seams.north ? g.seams.north[which] : -L, g.seams.south ? g.seams.south[which] : L];
}

const within = ([north, south]: [number, number], z: number): boolean => z > north && z <= south;

/** Does this intersection own the road surface at world z? */
export function ownsRoad(grid: Grid, g: GridIntersection, z: number): boolean {
  return within(zRange(grid, g, 'road'), z);
}

/** Does this intersection own the curb-side point (world x, z)? Near the main street (its lots' depth and the back
    lane) the side seam decides; out along a cross street the road seam does. */
export function ownsSide(grid: Grid, g: GridIntersection, x: number, z: number): boolean {
  const reach = grid.road.halfWidth + propertyOffset(grid) + grid.lotPlan.depth;
  if (Math.abs(x) > reach) return ownsRoad(grid, g, z);
  return within(zRange(grid, g, x >= 0 ? 'east' : 'west'), z);
}

/** Is a world z range [z0, z1] wholly inside one of an intersection's ranges? */
export function spanWithin(range: [number, number], z0: number, z1: number): boolean {
  return z0 >= range[0] - 1e-6 && z1 <= range[1] + 1e-6;
}

/** The lots an intersection keeps (local frame): along the main street, those wholly inside its side seams; along its
    cross street, all of them. */
export function keptLots(grid: Grid, g: GridIntersection): Lot[] {
  return g.local.lots.filter((l) => {
    const alongMain = l.faces === 'east' || l.faces === 'west';
    const range = zRange(grid, g, alongMain ? (l.faces === 'west' ? 'east' : 'west') : 'road');
    return spanWithin(range, l.z0 + g.z, l.z1 + g.z);
  });
}

/** Every kept lot in the town, in world coordinates, with its intersection. */
export function townLots(grid: Grid): Array<{ lot: Lot; g: GridIntersection }> {
  return grid.intersections.flatMap((g) => keptLots(grid, g).map((lot) => ({ lot: { ...lot, z0: lot.z0 + g.z, z1: lot.z1 + g.z }, g })));
}

/** The intersection whose road a world z lies on. */
export function intersectionAt(grid: Grid, z: number): GridIntersection {
  return grid.intersections.find((g) => ownsRoad(grid, g, z)) ?? (z > 0 ? grid.intersections[0]! : grid.intersections[grid.intersections.length - 1]!);
}

/** Signed distance from a world point to the nearest curb face (positive on the road), anywhere in the town. */
export function townCurbClearance(grid: Grid, x: number, z: number): number {
  const g = intersectionAt(grid, z);
  return curbClearance(g.local, x, z - g.z);
}
