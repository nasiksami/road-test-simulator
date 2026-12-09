import { describe, expect, it } from 'vitest';
import { defaultTuning } from '../src/config/tuning';
import { KeyboardEasing, MouseSteer, pedalFromAxis, shapeStick, strongest } from '../src/ui/inputMapping';
import { keyboardSteeringTiming } from '../src/ui/steeringTiming';

const DT = 1 / 60;
const NONE = { left: false, right: false, gas: false, brake: false, hardBrake: false };
const secondsUntil = (done: () => boolean, tick: () => void): number => {
  let t = 0;
  while (!done() && t < 30) {
    tick();
    t += DT;
  }
  return t;
};

describe('keyboard easing', () => {
  it('ramps steering, gas and brake over the configured times', () => {
    const t = defaultTuning().input;
    const k = new KeyboardEasing();
    expect(secondsUntil(() => k.steer >= 1, () => k.update({ ...NONE, right: true }, 0, t, DT))).toBeCloseTo(t.kbSteerRampTime, 1);
    expect(secondsUntil(() => k.steer <= 0, () => k.update(NONE, 0, t, DT))).toBeCloseTo(t.kbSteerReturnTime, 1);
    expect(secondsUntil(() => k.throttle >= 1, () => k.update({ ...NONE, gas: true }, 0, t, DT))).toBeCloseTo(t.kbThrottleRampTime, 1);
    expect(secondsUntil(() => k.brake >= 1, () => k.update({ ...NONE, brake: true }, 0, t, DT))).toBeCloseTo(t.kbBrakeRampTime, 1);
  });

  it('a short tap gives a small input, not full lock', () => {
    const t = defaultTuning().input;
    const k = new KeyboardEasing();
    for (let i = 0; i < 6; i++) k.update({ ...NONE, left: true }, 0, t, DT);   // 0.1 s tap
    expect(k.steer).toBeLessThan(0);
    expect(k.steer).toBeGreaterThan(-0.3);   // 0.1 s of a 0.35 s ramp
  });

  it('Space brakes harder and faster than S', () => {
    const t = defaultTuning().input;
    const soft = new KeyboardEasing(), hard = new KeyboardEasing();
    for (let i = 0; i < 10; i++) {
      soft.update({ ...NONE, brake: true }, 50, t, DT);
      hard.update({ ...NONE, hardBrake: true }, 50, t, DT);
    }
    expect(hard.brake).toBe(1);
    expect(soft.brake).toBeLessThan(0.3);
  });

  it('steering ramps more slowly at speed', () => {
    const t = defaultTuning().input;
    const slow = new KeyboardEasing(), fast = new KeyboardEasing();
    for (let i = 0; i < 12; i++) {
      slow.update({ ...NONE, right: true }, 20, t, DT);
      fast.update({ ...NONE, right: true }, 90, t, DT);
    }
    expect(fast.steer).toBeLessThan(slow.steer);
    expect(fast.steer).toBeCloseTo(slow.steer * t.kbSteerSlowFactor, 2);
  });
});

describe('keyboard steering end to end (key ramp + road-wheel rate limit)', () => {
  it('reports the combined times at standstill with default tuning', () => {
    const timing = keyboardSteeringTiming(defaultTuning(), 0);
    // Recorded with default tuning (fix pack after R8 stage (e): 70 deg/s at the wheels, 0.35 s key ramp; was
    // 0.88 / 1.52 / 0.65 s). The wheel rate limit (70 deg/s over 35 deg) is still the slower smoother.
    expect(timing.centreToLock).toBeCloseTo(0.5, 1);
    expect(timing.lockToLock).toBeCloseTo(0.92, 1);
    expect(timing.lockToCentre).toBeCloseTo(0.42, 1);
  });

  it('responds to both tunables', () => {
    const base = keyboardSteeringTiming(defaultTuning(), 0).lockToLock;
    const quickWheel = defaultTuning();
    quickWheel.vehicle.steerRateDeg = 120;
    const slowKeys = defaultTuning();
    slowKeys.input.kbSteerRampTime = 2;
    expect(keyboardSteeringTiming(quickWheel, 0).lockToLock).toBeLessThan(base);
    expect(keyboardSteeringTiming(slowKeys, 0).lockToLock).toBeGreaterThan(base);
  });
});

describe('gamepad and mouse shaping', () => {
  it('stick: deadzone, full scale and a soft centre', () => {
    expect(shapeStick(0.05, 0.08, 1.8)).toBe(0);
    expect(shapeStick(1, 0.08, 1.8)).toBe(1);
    expect(shapeStick(-1, 0.08, 1.8)).toBe(-1);
    expect(Math.abs(shapeStick(0.5, 0.08, 1.8))).toBeLessThan(0.5);
    expect(shapeStick(-0.5, 0.08, 1.8)).toBeCloseTo(-shapeStick(0.5, 0.08, 1.8), 10);
  });

  it('wheel pedal axes map to 0..1 in either direction', () => {
    expect(pedalFromAxis(-1, false)).toBe(0);
    expect(pedalFromAxis(1, false)).toBe(1);
    expect(pedalFromAxis(1, true)).toBe(0);
    expect(pedalFromAxis(-1, true)).toBe(1);
  });

  it('mouse travel moves a virtual wheel and stops at the locks', () => {
    const t = defaultTuning().input;
    const m = new MouseSteer();
    m.move(t.mouseSteerRangePx / 2, t);
    expect(m.value).toBeCloseTo(0.5, 5);
    m.move(10000, t);
    expect(m.value).toBe(1);
    m.update(t, DT);
    expect(m.value).toBe(1);   // no auto-centre by default
  });

  it('the device pushed furthest wins', () => {
    expect(strongest(0.2, -0.7, 0)).toBe(-0.7);
    expect(strongest(0, 0, 0)).toBe(0);
  });
});
