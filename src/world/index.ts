import phase0 from './phase0-intersection.json';
import type { World } from './types';

export type { World, WorldSign, SignKind, RouteSection, Lot, Rect, Facing, LotKind, GarageKind } from './types';
export { curbClearance, propertyOffset } from './curbs';

/** The Phase 0 prototype layout: one stop sign, one school zone, one pull-over box. */
export const phase0World = phase0 as unknown as World;
