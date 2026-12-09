import { describe, expect, it } from 'vitest';
import { FIXED_DT, type Input } from '../src/sim';
import { newCar, steerLimit, stepVehicle } from '../src/sim/vehicle';
import { accelTime, brakingDistance, creepSpeed, steadyCircle, vehicleDefaults, wheelLockToLock } from './vehicleBench';

/* Targets for a typical compact car (roughly Corolla or Civic class).
   If a tuning change breaks one of these, either the change or the target needs a conscious decision. */

const input = (over: Partial<Input>): Input => ({ throttle: 0, brake: 0, steer: 0, headYaw: 0, headPitch: 0, ...over });

describe('acceleration', () => {
  it('0 to 50 km/h at full throttle takes 3.5 to 5.0 s', () => {
    const t = accelTime(50);
    expect(t).toBeGreaterThanOrEqual(3.5);
    expect(t).toBeLessThanOrEqual(5.0);
  });

  it('0 to 100 km/h takes 9 to 13 s', () => {
    const t = accelTime(100);
    expect(t).toBeGreaterThanOrEqual(9);
    expect(t).toBeLessThanOrEqual(13);
  });

  it('creeps at 5 to 9 km/h with no pedals', () => {
    const kmh = creepSpeed();
    expect(kmh).toBeGreaterThanOrEqual(5);
    expect(kmh).toBeLessThanOrEqual(9);
  });

  it('a firm brake holds the car against creep, a feather-light one does not', () => {
    const t = vehicleDefaults();
    const held = newCar(0, 0, 0), creeping = newCar(0, 0, 0);
    for (let i = 0; i < 300; i++) {
      stepVehicle(held, input({ brake: 0.5 }), t, FIXED_DT);
      stepVehicle(creeping, input({ brake: 0.05 }), t, FIXED_DT);
    }
    expect(held.v).toBe(0);
    expect(held.z).toBe(0);
    expect(creeping.v).toBeGreaterThan(0.5);
  });
});

describe('braking', () => {
  it('50 to 0 km/h at full brake takes 10 to 13 m', () => {
    const d = brakingDistance(50);
    expect(d).toBeGreaterThanOrEqual(10);
    expect(d).toBeLessThanOrEqual(13);
  });

  it('brake force is capped by tyre grip (mu * m * g), whatever the pedal setting says', () => {
    const strong = { ...vehicleDefaults(), maxBrakeDecel: 12 };
    const capped = brakingDistance(50, 1, strong);
    // With mu = 0.9 the best possible stop from 50 km/h is v^2 / (2 * mu * g) = 10.9 m, less a little drag.
    const v = 50 / 3.6;
    expect(capped).toBeGreaterThan((v * v) / (2 * (strong.grip * 9.81 + 0.3)));
    expect(capped).toBeCloseTo(brakingDistance(50), 1);
  });

  it('half pedal is a gentle stop: 2 to 3.5 times the full-brake distance', () => {
    const ratio = brakingDistance(50, 0.5) / brakingDistance(50);
    expect(ratio).toBeGreaterThan(2);
    expect(ratio).toBeLessThan(3.5);
  });
});

describe('turning', () => {
  it('full lock at 10 km/h: radius 3.8 to 4.6 m at the car centre', () => {
    const c = steadyCircle(10);
    expect(c.kmh).toBeCloseTo(10, 0);
    expect(c.radius).toBeGreaterThanOrEqual(3.8);
    expect(c.radius).toBeLessThanOrEqual(4.6);
  });

  it('full input at 30 km/h: radius 10 to 14 m and no spin', () => {
    const c = steadyCircle(30);
    expect(c.kmh).toBeCloseTo(30, 0);
    expect(c.radius).toBeGreaterThanOrEqual(10);
    expect(c.radius).toBeLessThanOrEqual(14);
    expect(c.maxSlipDeg).toBeLessThan(8);
    expect(c.latAccel).toBeLessThan(vehicleDefaults().grip * 9.81);
  });

  it('turns the same radius left and right', () => {
    expect(steadyCircle(30, -1).radius).toBeCloseTo(steadyCircle(30, 1).radius, 3);
  });

  it('steering authority shrinks with speed', () => {
    const t = vehicleDefaults();
    expect(steerLimit(0, t)).toBeCloseTo((t.maxSteerDeg * Math.PI) / 180, 6);
    expect(steerLimit(30 / 3.6, t)).toBeLessThan(steerLimit(10 / 3.6, t));
    expect(steerLimit(80 / 3.6, t)).toBeLessThan(steerLimit(30 / 3.6, t));
  });

  it('road wheels go lock to lock in 0.8 to 2.5 s at standstill', () => {
    // 70 deg/s over 70 deg of road wheel: 1.0 s less the last tick. Quick hands, not a snap.
    const s = wheelLockToLock();
    expect(s).toBeGreaterThan(0.8);
    expect(s).toBeLessThan(2.5);
  });
});

describe('stability', () => {
  it('holds a straight line at 80 km/h with no steering', () => {
    const t = vehicleDefaults();
    const c = newCar(0, 0, 0);
    for (let i = 0; i < 60 * 30; i++) stepVehicle(c, input({ throttle: c.v < 80 / 3.6 ? 1 : 0.2 }), t, FIXED_DT);
    expect(Math.abs(c.x)).toBeLessThan(1e-6);
    expect(Math.abs(c.h)).toBeLessThan(1e-9);
  });

  it('settles after a lane-change flick at 50 km/h and does not spin', () => {
    const t = vehicleDefaults();
    const c = newCar(0, 0, 0);
    c.v = 50 / 3.6;
    c.gearNum = 2;
    const hold = (v: number): number => (c.v < v ? 0.5 : 0);
    for (let i = 0; i < 45; i++) stepVehicle(c, input({ steer: 1, throttle: hold(50 / 3.6) }), t, FIXED_DT);
    for (let i = 0; i < 45; i++) stepVehicle(c, input({ steer: -1, throttle: hold(50 / 3.6) }), t, FIXED_DT);
    for (let i = 0; i < 240; i++) stepVehicle(c, input({ throttle: hold(50 / 3.6) }), t, FIXED_DT);
    expect(Math.abs(c.r)).toBeLessThan(0.01);
    expect(Math.abs(c.vy)).toBeLessThan(0.05);
    expect(Math.abs(c.h)).toBeLessThan(0.6);
  });

  it('never produces NaN under abusive inputs', () => {
    const t = vehicleDefaults();
    const c = newCar(0, 0, 0);
    for (let i = 0; i < 60 * 120; i++) {
      const phase = Math.floor(i / 90) % 6;
      stepVehicle(c, input({
        throttle: phase < 4 ? 1 : 0,
        brake: phase === 4 ? 1 : 0,
        steer: phase % 2 === 0 ? 1 : -1,
      }), t, FIXED_DT);
      if (phase === 5 && Math.abs(c.v) < 0.3 && i % 90 === 0) c.gear = c.gear === 1 ? -1 : 1;
    }
    for (const value of [c.x, c.z, c.h, c.v, c.vy, c.r, c.rpm, c.steerAngle, c.ax, c.ay]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('reverses under control and is limited by gearing', () => {
    const t = vehicleDefaults();
    const c = newCar(0, 0, 0);
    c.gear = -1;
    for (let i = 0; i < 60 * 3; i++) stepVehicle(c, input({ throttle: 0.3 }), t, FIXED_DT);
    expect(c.v).toBeLessThan(-0.5);
    expect(c.z).toBeGreaterThan(0.5);   // moved south (backwards)
  });
});
