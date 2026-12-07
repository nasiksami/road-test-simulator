import type { SimState, Tick } from '../../sim/types';
import { townCurbClearance } from '../../world/grid';
import { record } from '../scoring';

const STOPPED_SPEED = 0.05;        // m/s
const SHOULDER_CHECK_WINDOW = 8;   // s, a right check must be this recent
const MAX_CURB_GAP = 0.8;          // m between the car's right side and the curb
const MAX_ANGLE = 0.17;            // rad, about 10 degrees
const END_OF_ROAD_MARGIN = 4;      // m before the end of the north leg

/** True once the car has stopped inside the pull-over box after dealing with the stop sign. */
export function hasPulledOver(s: SimState, tick: Tick): boolean {
  const c = s.car;
  const box = s.world.pullOver;
  return s.stop.state === 'done' && s.moved && tick.speed < STOPPED_SPEED &&
    c.z < box.nearZ && c.z > box.farZ && Math.abs(c.x) < s.world.road.halfWidth;
}

/** Mark the final stop: right signal, right shoulder check, distance from the curb, angle. */
export function detectPullOver(s: SimState): void {
  const c = s.car;
  if (s.signal !== 1) record(s, 'pullOver.noSignal', 'Pull-over');
  if (s.t - s.lastLookR > SHOULDER_CHECK_WINDOW) record(s, 'pullOver.noShoulderCheck', 'Pull-over');
  if (townCurbClearance(s.world, c.x + s.world.vehicle.width / 2, c.z) > MAX_CURB_GAP) record(s, 'pullOver.farFromCurb', 'Pull-over');
  if (Math.abs(c.h) > MAX_ANGLE) record(s, 'pullOver.angle', 'Pull-over');
}

/** True if the car drove past the pull-over box to the end of the road. */
export function hasMissedPullOver(s: SimState): boolean {
  return s.car.z < -s.world.road.legLength + END_OF_ROAD_MARGIN;
}

export function detectMissedPullOver(s: SimState): void {
  record(s, 'pullOver.missed', 'Final stretch');
}
