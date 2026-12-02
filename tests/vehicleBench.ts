import { defaultTuning, type VehicleTuning } from '../src/config/tuning';
import { FIXED_DT, type Input } from '../src/sim';
import { newCar, stepVehicle } from '../src/sim/vehicle';

/* Standard manoeuvres run on the bare vehicle model, with pedals and steering applied directly
   (no keyboard easing), on a flat open surface. Used by the Vitest targets. */

const KMH = 3.6;
const input = (over: Partial<Input>): Input => ({ throttle: 0, brake: 0, steer: 0, lookL: false, lookR: false, ...over });

export const vehicleDefaults = (): VehicleTuning => defaultTuning().vehicle;

/** Seconds to reach `toKmh` from rest at full throttle. */
export function accelTime(toKmh: number, t = vehicleDefaults()): number {
  const c = newCar(0, 0, 0);
  let time = 0;
  while (c.v * KMH < toKmh && time < 60) {
    stepVehicle(c, input({ throttle: 1 }), t, FIXED_DT);
    time += FIXED_DT;
  }
  return time;
}

/** Metres to stop from `fromKmh` at the given brake pedal position, pedal applied instantly. */
export function brakingDistance(fromKmh: number, pedal = 1, t = vehicleDefaults()): number {
  const c = newCar(0, 0, 0);
  c.v = fromKmh / KMH;
  c.gearNum = 2;
  let distance = 0, time = 0;
  while (c.v > 0 && time < 60) {
    distance += stepVehicle(c, input({ brake: pedal }), t, FIXED_DT);
    time += FIXED_DT;
  }
  return distance;
}

export interface CircleResult {
  /** Radius of the path of the car's centre, m. */
  radius: number;
  kmh: number;
  /** Lateral acceleration, m/s^2. */
  latAccel: number;
  /** Largest sideslip angle seen once settled, degrees. A spin shows up as a large value. */
  maxSlipDeg: number;
}

/** Hold `kmh` with the given steering input and measure the settled turning circle. */
export function steadyCircle(kmh: number, steer = 1, t = vehicleDefaults()): CircleResult {
  const c = newCar(0, 0, 0);
  const target = kmh / KMH;
  let sumSpeed = 0, sumYaw = 0, n = 0, maxSlip = 0, integral = 0;
  const total = Math.round(30 / FIXED_DT), settle = Math.round(15 / FIXED_DT);
  for (let i = 0; i < total; i++) {
    const err = target - Math.hypot(c.v, c.vy);
    // Get up to speed in a straight line first, then steer and hold the speed (PI cruise control).
    const steering = i * FIXED_DT > 6 ? steer : 0;
    integral = Math.max(-0.5, Math.min(1, integral + err * 0.4 * FIXED_DT));
    const pedal = err * 0.6 + integral;
    stepVehicle(c, input({ throttle: Math.max(0, Math.min(1, pedal)), brake: Math.max(0, Math.min(1, -pedal)), steer: steering }), t, FIXED_DT);
    if (i >= settle) {
      sumSpeed += Math.hypot(c.v, c.vy);
      sumYaw += Math.abs(c.r);
      maxSlip = Math.max(maxSlip, Math.abs(Math.atan2(c.vy, Math.max(c.v, 0.1))));
      n++;
    }
  }
  const speed = sumSpeed / n, yaw = sumYaw / n;
  return { radius: speed / yaw, kmh: speed * KMH, latAccel: speed * yaw, maxSlipDeg: (maxSlip * 180) / Math.PI };
}

/** Speed the car settles at with no pedals, km/h. */
export function creepSpeed(t = vehicleDefaults()): number {
  const c = newCar(0, 0, 0);
  for (let i = 0; i < 20 / FIXED_DT; i++) stepVehicle(c, input({}), t, FIXED_DT);
  return c.v * KMH;
}

/** Seconds for the road wheels to go from full left to full right at standstill, input applied instantly. */
export function wheelLockToLock(t = vehicleDefaults()): number {
  const c = newCar(0, 0, 0);
  for (let i = 0; i < 10 / FIXED_DT; i++) stepVehicle(c, input({ steer: -1, brake: 1 }), t, FIXED_DT);
  let time = 0;
  while (c.steer < 0.999 && time < 20) {
    stepVehicle(c, input({ steer: 1, brake: 1 }), t, FIXED_DT);
    time += FIXED_DT;
  }
  return time;
}
