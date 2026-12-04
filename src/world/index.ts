import town from './phase0-intersection.json';
import { buildGrid } from './grid';
import type { Grid, TownFile } from './types';

export type { World, Grid, GridIntersection, Intersection, WorldSign, SignKind, RouteSection, Lot, Rect, Facing, LotKind, GarageKind } from './types';
export { curbClearance, propertyOffset } from './curbs';
export { townCurbClearance } from './grid';

/** The town: WILLOW AVE crossed by PRAIRIE ST (the road test's two-way stop), ASPEN ST (an all-way stop) and HARVEST DR
    (a collector). It is also the road test intersection's World, so the simulation and the rules read it directly. */
export const phase0World: Grid = buildGrid(town as unknown as TownFile);
