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

const DEG = Math.PI / 180;
/** Below this (rad) a recentring head snaps to straight ahead. */
const SNAP = 0.5 * DEG;

/** The head-turn keys held this tick. */
export interface HeadKeys {
  /** Q: shoulder check left. */
  left: boolean;
  /** E: shoulder check right. */
  right: boolean;
  /** B: look back over the right shoulder. */
  back: boolean;
}

/** The driver's head (R3): keys, the look-back key, mouse look and the gamepad's right stick, combined.
    Keys and the stick turn the head at a limited speed and let go to straight ahead; the mouse sets an offset that
    eases back to straight ahead after a short pause, so the driver is never left looking sideways by accident.
    Output in radians, yaw positive right, pitch positive up. */
export class HeadControl {
  yaw = 0;
  pitch = 0;
  /** The part driven by keys and the stick, eased toward its target. */
  private heldYaw = 0;
  private heldPitch = 0;
  /** The part driven by the mouse. */
  private mouseYaw = 0;
  private mousePitch = 0;
  private idle = 0;

  reset(): void {
    this.yaw = this.pitch = 0;
    this.heldYaw = this.heldPitch = 0;
    this.recentre();
  }

  /** Mouse travel in pixels (screen convention: positive x right, positive y down). */
  move(dx: number, dy: number, t: InputTuning): void {
    const k = t.mouseLookDegPerPx * DEG;
    this.mouseYaw = clamp(this.mouseYaw + dx * k, -t.mouseLookMaxYawDeg * DEG, t.mouseLookMaxYawDeg * DEG);
    this.mousePitch = clamp(this.mousePitch - dy * k, -t.mouseLookDownDeg * DEG, t.mouseLookUpDeg * DEG);
    this.idle = 0;
    this.combine();
  }

  /** Straighten the mouse look at once (right mouse button). */
  recentre(): void {
    this.mouseYaw = this.mousePitch = 0;
    this.idle = 0;
    this.combine();
  }

  /** `stick` is the shaped right stick, -1 to 1 on each axis (y positive = pushed up). */
  update(keys: HeadKeys, stick: { x: number; y: number }, t: InputTuning, dt: number): void {
    let targetYaw = stick.x * t.padLookYawDeg * DEG;
    const targetPitch = stick.y * t.padLookPitchDeg * DEG;
    if (keys.back) targetYaw = t.lookBackDeg * DEG;
    else if (keys.left !== keys.right) targetYaw = (keys.right ? 1 : -1) * t.headKeyDeg * DEG;
    const rate = t.headTurnRateDeg * DEG * dt;
    this.heldYaw = approach(this.heldYaw, targetYaw, rate);
    this.heldPitch = approach(this.heldPitch, targetPitch, rate);

    this.idle += dt;
    if (this.idle > t.headRecentreDelayS) {
      const keep = Math.exp(-t.headRecentreRate * dt);
      this.mouseYaw = Math.abs(this.mouseYaw * keep) < SNAP ? 0 : this.mouseYaw * keep;
      this.mousePitch = Math.abs(this.mousePitch * keep) < SNAP ? 0 : this.mousePitch * keep;
    }
    this.combine();
  }

  private combine(): void {
    this.yaw = clamp(this.heldYaw + this.mouseYaw, -170 * DEG, 170 * DEG);
    this.pitch = clamp(this.heldPitch + this.mousePitch, -70 * DEG, 60 * DEG);
  }
}
