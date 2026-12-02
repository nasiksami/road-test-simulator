import { clamp, wrapAngle } from './math';
import type { Car, Input } from './types';

/* Kinematic bicycle model, ported unchanged from the Phase 0 prototype.
   M1 replaces this with a proper longitudinal and lateral model. */

export const WHEELBASE = 2.7;
/** Distance from the car's reference point to the front bumper. */
export const FRONT_OFFSET = 2.2;

const STEER_RATE = 5;            // 1/s, how fast the wheel follows the input
const MAX_STEER_ANGLE = 0.62;    // rad at standstill
const STEER_SPEED_FALLOFF = 7;   // m/s, higher speed means less steering angle
const DRIVE_ACCEL = 3.4;         // m/s^2 at full throttle from rest
const DRIVE_TOP_SPEED = 42;      // m/s where drive acceleration reaches zero
const REVERSE_ACCEL = 2.2;
const REVERSE_TOP_SPEED = 4;
const BRAKE_DECEL = 8.5;         // m/s^2 at full brake
const ROLLING_RESIST = 0.35;     // m/s^2
const DRAG = 0.0006;             // 1/m
const HOLD_SPEED = 0.3;          // m/s, below this a firm brake holds the car still

/** Advance the car by one tick. Returns the distance travelled. */
export function stepVehicle(c: Car, inp: Input, dt: number): number {
  const th = clamp(inp.throttle || 0, 0, 1);
  const br = clamp(inp.brake || 0, 0, 1);
  const st = clamp(inp.steer || 0, -1, 1);

  c.steer += (st - c.steer) * Math.min(1, dt * STEER_RATE);
  const ang = (c.steer * MAX_STEER_ANGLE) / (1 + Math.abs(c.v) / STEER_SPEED_FALLOFF);

  if (br > 0.5 && Math.abs(c.v) < HOLD_SPEED) {
    c.v = 0;
  } else {
    const a = c.gear === 1
      ? th * DRIVE_ACCEL * Math.max(0, 1 - c.v / DRIVE_TOP_SPEED)
      : -th * REVERSE_ACCEL * Math.max(0, 1 + c.v / REVERSE_TOP_SPEED);
    const resist = br * BRAKE_DECEL + ROLLING_RESIST + DRAG * c.v * c.v;
    const before = c.v;
    c.v += a * dt;
    const sgn = c.v > 0 ? 1 : c.v < 0 ? -1 : 0;
    c.v -= sgn * resist * dt;
    if (sgn !== 0 && c.v * sgn < 0) c.v = 0;
    if (th === 0 && Math.abs(before) < 0.05 && Math.abs(c.v) < 0.05) c.v = 0;
  }

  c.h = wrapAngle(c.h + (c.v / WHEELBASE) * Math.tan(ang) * dt);
  c.x += Math.sin(c.h) * c.v * dt;
  c.z += -Math.cos(c.h) * c.v * dt;
  return Math.abs(c.v) * dt;
}
