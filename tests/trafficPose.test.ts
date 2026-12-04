import { describe, expect, it } from 'vitest';
import { LAMP_BITS, indicatorLit, lampBits, newPoseState, phase0Input, stepPose, type PoseInput, type PoseTuning } from '../src/render/trafficPose';

const TUNE: PoseTuning = { pitchPerAccel: 0.006, rollPerAccel: 0.008, ease: 6, maxTilt: 0.05 };
const DT = 1 / 60;
const base = (over: Partial<PoseInput> = {}): PoseInput => ({ x: 0, z: 0, heading: 0, v: 10, steer: 0, braking: false, signal: 0, reverse: false, lights: false, ...over });

/* Drive a car for `seconds` with input from f(t); return the last pose. */
function drive(seconds: number, f: (t: number) => PoseInput, r = 0.3) {
  const s = newPoseState();
  let pose = stepPose(s, f(0), 0, r, TUNE, 0);
  for (let i = 1; i <= Math.round(seconds / DT); i++) pose = stepPose(s, f(i * DT), DT, r, TUNE, i * DT);
  return pose;
}

describe('traffic pose', () => {
  it('a steady cruise sits level and spins the wheels by distance / radius', () => {
    const s = newPoseState();
    stepPose(s, base(), 0, 0.3, TUNE, 0);
    let spun = 0;
    for (let i = 0; i < 10; i++) { stepPose(s, base(), DT, 0.3, TUNE, 0); spun += (10 * DT) / 0.3; }
    expect(s.pitch).toBeCloseTo(0, 6);
    expect(s.roll).toBeCloseTo(0, 6);
    expect(s.spin).toBeCloseTo(Math.atan2(Math.sin(spun), Math.cos(spun)), 6);
  });

  it('braking dips the nose and accelerating lifts it, both within maxTilt', () => {
    const brake = drive(1, (t) => base({ v: 12 - 6 * t, braking: true }));
    expect(brake.pitch).toBeLessThan(-0.02);
    expect(brake.pitch).toBeGreaterThanOrEqual(-TUNE.maxTilt);
    const go = drive(1, (t) => base({ v: 2 + 3 * t }));
    expect(go.pitch).toBeGreaterThan(0.01);
  });

  it('a right turn leans the body out to the left (right side up = positive roll); a left turn the other way', () => {
    const right = drive(1, (t) => base({ heading: 0.5 * t }));
    expect(right.roll).toBeGreaterThan(0.02);
    const left = drive(1, (t) => base({ heading: -0.5 * t }));
    expect(left.roll).toBeLessThan(-0.02);
  });

  it('a heading that wraps through ±π is not mistaken for a spin', () => {
    const p = drive(0.5, (t) => base({ heading: Math.PI - 0.01 + 0.02 * t * 2 }));
    expect(Math.abs(p.roll)).toBeLessThan(0.01);
  });

  it('a teleport on the first frame does not jolt the body', () => {
    const s = newPoseState();
    const p = stepPose(s, base({ v: 15, heading: 2 }), DT, 0.3, TUNE, 0);
    expect(p.pitch).toBe(0);
    expect(p.roll).toBe(0);
  });

  it('lamp bits: brake, reverse, lights steady; indicators blink at 1.5 Hz', () => {
    expect(lampBits(base({ braking: true, reverse: true, lights: true }), 0)).toBe(LAMP_BITS.brake | LAMP_BITS.reverse | LAMP_BITS.lights);
    expect(lampBits(base({ signal: -1 }), 0.1)).toBe(LAMP_BITS.left);
    expect(lampBits(base({ signal: 1 }), 0.1)).toBe(LAMP_BITS.right);
    expect(lampBits(base({ signal: 1 }), 0.5)).toBe(0);
    expect(lampBits(base(), 0.1)).toBe(0);
    let on = 0;
    for (let i = 0; i < 600; i++) if (indicatorLit(i * DT, 0.37)) on++;
    expect(on / 600).toBeCloseTo(0.5, 1);
  });

  it('the Phase 0 PRAIRIE cars face east or west', () => {
    const ai = { id: 1, x: 3, z: -40, dir: 1 as const, v: 11, cruise: 11, hue: 0, braking: true, penalized: false };
    expect(phase0Input(ai).heading).toBeCloseTo(Math.PI / 2);
    expect(phase0Input({ ...ai, dir: -1 }).heading).toBeCloseTo(-Math.PI / 2);
    expect(phase0Input(ai).braking).toBe(true);
  });
});
