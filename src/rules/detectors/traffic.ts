import type { SimState } from '../../sim/types';
import type { TrafficReport } from '../../sim/traffic';
import { playerBoxId } from '../../sim/rightOfWay';
import { trafficMapFor } from '../../sim/trafficMap';
import { record } from '../scoring';

const HARD_BRAKE = 3.2;        // m/s^2: more than this is "had to brake hard"
const MIN_OTHER_SPEED = 1;     // m/s: a car that is nearly stopped is not being cut off
const SAME_WAY = 0.7;          // cos of the heading difference: a car behind the player going their way is following

/** Not yielding the right of way, and collisions (R6 stage (c2)).
    - The player drives into an intersection ahead of a car that had the right of way, or into one already crossing
      it: judged by the same right-of-way rules the traffic AI drives by (src/sim/rightOfWay.ts), when they enter.
    - A car crossing their way had to brake hard for them while they were in an intersection (they cut it off there).
    Either marks the player once per car. */
export function detectTrafficConflicts(s: SimState, report: TrafficReport): void {
  const c = s.car;
  if (report.brakedForPlayer.length && playerBoxId(s, trafficMapFor(s.world)) !== null) {
    for (const { car, decel } of report.brakedForPlayer) {
      const sameWay = Math.cos(car.h - c.h) > SAME_WAY;
      if (decel > HARD_BRAKE && !car.penalized && car.v > MIN_OTHER_SPEED && !sameWay) {
        car.penalized = true;
        record(s, 'yield.crossTraffic', 'Intersection');
      }
    }
  }
  for (const car of report.failedToYield) {
    if (car.penalized) continue;
    car.penalized = true;
    record(s, 'yield.crossTraffic', 'Intersection');
  }
  if (report.collidedParked) record(s, 'collision.parked');
  if (report.collided) record(s, 'collision.vehicle');
}
