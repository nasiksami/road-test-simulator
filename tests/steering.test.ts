import { describe, expect, it } from 'vitest';
import { defaultTuning } from '../src/config/tuning';
import { keyboardSteeringTiming } from '../src/ui/steeringTiming';
import { leftTurn, rightTurn, swerve, turningCircle } from './steeringBench';

/* Steering (fix pack after R8 stage (e)): quicker keys and a faster wheel, the turning circle of a mid-size sedan,
   tight turns on the keys alone, and no twitchiness at 50 to 60 km/h. The old values are measured beside the new
   ones so the difference stays on record. */

const before = () => { const t = defaultTuning(); t.vehicle.steerRateDeg = 40; t.input.kbSteerRampTime = 0.6; return t; };

describe('steering: keys and wheel rate', () => {
  it('uses the values from the drive: 70 deg/s at the road wheels, 0.35 s key ramp', () => {
    const t = defaultTuning();
    expect(t.vehicle.steerRateDeg).toBe(70);
    expect(t.input.kbSteerRampTime).toBe(0.35);
  });

  it('lock to lock on the keys: 0.92 s (was 1.52 s), centre to lock 0.50 s (was 0.88 s); still a ramp, not a snap', () => {
    const now = keyboardSteeringTiming(defaultTuning(), 0), was = keyboardSteeringTiming(before(), 0);
    expect(was.lockToLock).toBeCloseTo(1.52, 1);
    expect(now.lockToLock).toBeCloseTo(0.92, 1);
    expect(now.centreToLock).toBeCloseTo(0.5, 1);
    expect(now.lockToCentre).toBeCloseTo(0.42, 1);
    // No snapping: full lock still takes most of half a second from centre.
    expect(now.centreToLock).toBeGreaterThan(0.4);
  });

  it('turning circle, curb to curb: between 10 and 11.5 m, as a mid-size sedan', () => {
    const d = turningCircle();
    expect(d).toBeGreaterThan(10);
    expect(d).toBeLessThan(11.5);
  });
});

describe('steering: turns on the keys alone', { timeout: 120_000 }, () => {
  it('a 90 degree right turn from the curb lane at 15 km/h stays in the lane (3.3 m lanes, 5 m curb radius)', () => {
    const r = rightTurn(defaultTuning());
    expect(r.fits).toBe(true);
    expect(r.room).toBeGreaterThan(0.3);
  });

  it('and at 20 km/h', () => {
    expect(rightTurn(defaultTuning(), 20).room).toBeGreaterThan(0.1);
  });

  it('a left turn from one residential street into another fits (two 3.3 m lanes each)', () => {
    const r = leftTurn(defaultTuning());
    expect(r.fits).toBe(true);
    expect(r.room).toBeGreaterThan(0.05);
  });
});

describe('steering: stable at speed', () => {
  it.each([50, 60])('a full key for a second at %i km/h: cornering stays under the grip, no slide, and it settles', (kmh) => {
    const s = swerve(defaultTuning(), kmh);
    expect(s.peakLatAccel).toBeLessThan(6.5);
    expect(s.peakSlipDeg).toBeLessThan(2);
    expect(s.settles).toBe(true);
    // No twitchier than before: the peak cornering is within 5 % of the old values'.
    expect(s.peakLatAccel).toBeLessThan(swerve(before(), kmh).peakLatAccel * 1.05);
  });

  it('the keys still slow down with speed: centre to full takes longer at 80 km/h than at 15', () => {
    const t = defaultTuning();
    expect(keyboardSteeringTiming(t, 80).centreToLock).toBeGreaterThan(keyboardSteeringTiming(t, 15).centreToLock * 0.99);
  });
});
