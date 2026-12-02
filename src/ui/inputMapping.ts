import type { InputTuning } from '../config/tuning';

/* Pure input shaping: turns raw key states, stick axes and mouse travel into analogue controls.
   No DOM here, so the easing can be unit-tested and timed in Node. */

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Move `value` toward `target` by at most `maxStep`. */
function approach(value: number, target: number, maxStep: number): number {
  const diff = target - value;
  return Math.abs(diff) <= maxStep ? target : value + Math.sign(diff) * maxStep;
}

export interface KeyState {
  left: boolean;
  right: boolean;
  gas: boolean;
  brake: boolean;
  hardBrake: boolean;
}

/** Turns on/off keys into smoothly ramping steering and pedal values. */
export class KeyboardEasing {
  steer = 0;
  throttle = 0;
  brake = 0;

  reset(): void {
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
  }

  update(keys: KeyState, kmh: number, t: InputTuning, dt: number): void {
    // Steering: ramp toward the held side, slower at speed; return to centre when released.
    const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    const over = clamp((kmh - t.kbSteerSlowKmh) / Math.max(t.kbSteerSlowKmh, 1), 0, 1);
    const rampRate = (1 - over * (1 - t.kbSteerSlowFactor)) / Math.max(t.kbSteerRampTime, 1e-3);
    const returnRate = 1 / Math.max(t.kbSteerReturnTime, 1e-3);
    if (dir === 0) {
      this.steer = approach(this.steer, 0, returnRate * dt);
    } else if (this.steer * dir < 0) {
      // Still on the other side of centre: come back through centre at the faster of the two rates.
      this.steer = approach(this.steer, 0, Math.max(returnRate, rampRate) * dt);
    } else {
      this.steer = approach(this.steer, dir, rampRate * dt);
    }

    this.throttle = keys.gas
      ? approach(this.throttle, 1, dt / Math.max(t.kbThrottleRampTime, 1e-3))
      : approach(this.throttle, 0, dt / Math.max(t.kbThrottleReleaseTime, 1e-3));

    if (keys.hardBrake) this.brake = approach(this.brake, 1, dt / Math.max(t.kbHardBrakeRampTime, 1e-3));
    else if (keys.brake) this.brake = approach(this.brake, 1, dt / Math.max(t.kbBrakeRampTime, 1e-3));
    else this.brake = approach(this.brake, 0, dt / Math.max(t.kbBrakeReleaseTime, 1e-3));
  }
}

/** Deadzone, then a response curve: small stick movements give fine control. Output -1 to 1. */
export function shapeStick(raw: number, deadzone: number, exponent: number): number {
  const mag = Math.abs(raw);
  if (!(mag > deadzone)) return 0;
  const scaled = clamp((mag - deadzone) / (1 - deadzone), 0, 1);
  return Math.sign(raw) * Math.pow(scaled, exponent);
}

/** A wheel's pedal axis (-1 to 1) as a 0 to 1 pedal position. */
export function pedalFromAxis(raw: number, pressedIsNegative: boolean): number {
  return clamp(pressedIsNegative ? (1 - raw) / 2 : (raw + 1) / 2, 0, 1);
}

/** Mouse steering: sideways travel moves a virtual wheel; optional slow return to centre. */
export class MouseSteer {
  value = 0;

  reset(): void {
    this.value = 0;
  }

  move(dxPixels: number, t: InputTuning): void {
    this.value = clamp(this.value + dxPixels / Math.max(t.mouseSteerRangePx, 1), -1, 1);
  }

  update(t: InputTuning, dt: number): void {
    this.value = approach(this.value, 0, t.mouseSteerCentreRate * dt);
  }
}

/** Several devices may steer at once; the one pushed furthest wins. */
export function strongest(...values: number[]): number {
  let best = 0;
  for (const v of values) if (Math.abs(v) > Math.abs(best)) best = v;
  return best;
}
