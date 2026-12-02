import { nearCar } from '../../sim/pedestrian';
import type { Pedestrian, SimState, Tick } from '../../sim/types';
import type { World } from '../../world/types';
import { record } from '../scoring';

const STRIKE_MIN_SPEED = 0.3; // m/s

/** True while the pedestrian still has a claim on the northbound player's path. */
export function pedRelevant(p: Pedestrian | null, world: World): boolean {
  if (!p) return false;
  if (Math.abs(p.x) > 4.6) return false;
  if (p.dir > 0) return p.x < world.road.halfWidth;  // walking east: still has the player's lane to cross
  return p.x > -0.5;                                  // walking west: relevant until clear of the player's half
}

/** Automatic fail for driving into the pedestrian. */
export function detectPedestrianStrike(s: SimState, tick: Tick): void {
  const p = s.ped;
  if (p && nearCar(s.car, tick, p.x, p.z, 2.35, 1.05) && tick.speed > STRIKE_MIN_SPEED) {
    record(s, 'collision.pedestrian');
  }
}

/** Entering the crosswalk while a pedestrian still has the right of way. */
export function detectPedestrianYield(s: SimState, tick: Tick): void {
  const near = s.world.crosswalk.nearZ;
  if (tick.northbound && tick.prevFz > near && tick.fz <= near && pedRelevant(s.ped, s.world)) {
    record(s, 'yield.pedestrian', 'Crosswalk');
  }
}
