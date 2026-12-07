import type { SimState } from '../../sim/types';
import type { TrafficReport } from '../../sim/traffic';
import { record } from '../scoring';

const HARD_BRAKE = 3.2;        // m/s^2: more than this is "had to brake hard"
const MIN_OTHER_SPEED = 1;     // m/s: a car that is nearly stopped is not being cut off
const BOX_HALF_X = 6;          // the player must be in or at the intersection
const BOX_HALF_Z = 8;

/** Pulling into the through road so that another driver has to brake hard, and collisions. */
export function detectTrafficConflicts(s: SimState, report: TrafficReport): void {
  const c = s.car;
  const playerInBox = Math.abs(c.x) < BOX_HALF_X && Math.abs(c.z) < BOX_HALF_Z;
  for (const { car, decel } of report.brakedForPlayer) {
    if (decel > HARD_BRAKE && !car.penalized && car.v > MIN_OTHER_SPEED && playerInBox) {
      car.penalized = true;
      record(s, 'yield.crossTraffic', 'Intersection');
    }
  }
  // Drove into the intersection while another car was already crossing it.
  for (const car of report.enteredOnAi) {
    if (car.penalized) continue;
    car.penalized = true;
    record(s, 'yield.crossTraffic', 'Intersection');
  }
  if (report.collided) record(s, 'collision.vehicle');
}
