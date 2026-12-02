import type { Tuning } from '../config/tuning';
import { newCar, stepVehicle } from '../sim/vehicle';
import { KeyboardEasing } from './inputMapping';

/* How long keyboard steering really takes, end to end. A key press passes through two smoothers:
   the key ramp (src/ui/inputMapping.ts) and the road-wheel rate limit (src/sim/vehicle.ts).
   This runs both together so the combined figure can be shown in the debug panel and tested. */

const DT = 1 / 60;
const DONE = 0.999;
const NO_KEYS = { left: false, right: false, gas: false, brake: false, hardBrake: false };

export interface SteeringTiming {
  /** Seconds from holding full left to reaching full right, by pressing the right key. */
  lockToLock: number;
  /** Seconds from centre to full lock. */
  centreToLock: number;
  /** Seconds from full lock back to centre after releasing the key. */
  lockToCentre: number;
}

/** Measured at the given speed held constant (0 = standstill, where the wheels have furthest to travel). */
export function keyboardSteeringTiming(tuning: Tuning, kmh = 0): SteeringTiming {
  const car = newCar(0, 0, 0);
  const keys = new KeyboardEasing();
  const speed = kmh / 3.6;
  const tick = (left: boolean, right: boolean): void => {
    keys.update({ ...NO_KEYS, left, right }, kmh, tuning.input, DT);
    car.v = speed;
    stepVehicle(car, { throttle: 0, brake: speed === 0 ? 1 : 0, steer: keys.steer, lookL: false, lookR: false }, tuning.vehicle, DT);
    car.v = speed;
  };
  // Steering position relative to what full input gives at this speed.
  const fullLock = (): number => {
    const probe = newCar(0, 0, 0);
    probe.v = speed;
    for (let i = 0; i < 20 / DT; i++) {
      stepVehicle(probe, { throttle: 0, brake: speed === 0 ? 1 : 0, steer: 1, lookL: false, lookR: false }, tuning.vehicle, DT);
      probe.v = speed;
    }
    return probe.steer;
  };
  const full = fullLock();
  const until = (left: boolean, right: boolean, done: () => boolean): number => {
    let time = 0;
    while (!done() && time < 30) {
      tick(left, right);
      time += DT;
    }
    return time;
  };

  const centreToLock = until(false, true, () => car.steer >= full * DONE);
  const lockToCentre = until(false, false, () => car.steer <= full * (1 - DONE));
  until(true, false, () => car.steer <= -full * DONE);
  const lockToLock = until(false, true, () => car.steer >= full * DONE);
  return { lockToLock, centreToLock, lockToCentre };
}
