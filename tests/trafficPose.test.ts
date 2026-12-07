import { describe, expect, it } from 'vitest';
import { LAMP_BITS, indicatorLit, lampBits, newPoseState, aiInput, stepPose, type PoseInput, type PoseTuning } from '../src/render/trafficPose';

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

  it('an AI car is drawn from what the sim says it does: heading, wheels, lamps and its own accelerations', () => {
    const ai = { x: 3, z: -40, h: 1.2, v: 9, a: -2.5, ay: 1.5, steer: 0.2, braking: true, signal: -1 as const } as unknown as Parameters<typeof aiInput>[0];
    const input = aiInput(ai);
    expect(input).toMatchObject({ x: 3, z: -40, heading: 1.2, v: 9, steer: 0.2, braking: true, signal: -1, ax: -2.5, ay: 1.5 });
  });

  it("given the sim's accelerations, the body leans from them, not from frame-to-frame differences", () => {
    // Speed and heading never change between frames, so finite differences would say level; the sim says braking
    // (-4 m/s²) in a right-hand curve (+3 m/s²): nose down, body leaning out to the left (right side up).
    const pose = drive(2, () => base({ ax: -4, ay: 3 }));
    expect(pose.pitch).toBeCloseTo(-4 * TUNE.pitchPerAccel, 3);
    expect(pose.roll).toBeCloseTo(3 * TUNE.rollPerAccel, 3);   // right side up: positive
    // The same frames without the sim's numbers sit level: the leaning above came from ax and ay.
    const flat = drive(2, () => base());
    expect(flat.pitch).toBeCloseTo(0, 6);
    expect(flat.roll).toBeCloseTo(0, 6);
  });
});
