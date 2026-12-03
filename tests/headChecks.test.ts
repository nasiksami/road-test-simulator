import { describe, expect, it } from 'vitest';
import { defaultTuning } from '../src/config/tuning';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, step, NO_INPUT, type Input, type SimState } from '../src/sim';
import { HeadControl, type HeadKeys } from '../src/ui/inputMapping';
import { phase0World } from '../src/world';
import { runDrive, selectDrive } from './drivers';

/* R3: shoulder and mirror checks come from where the driver's head points, not from a "look" button.
   A shoulder check is the head turned at least 70° to one side, held 0.35 s (both in tuning.driver). */

const DEG = Math.PI / 180;
const TICK = 1 / 60;
const ticks = (seconds: number): number => Math.round(seconds / TICK);
const head = (yawDeg: number, pitchDeg = 0, over: Partial<Input> = {}): Input =>
  ({ ...NO_INPUT, brake: 1, headYaw: yawDeg * DEG, headPitch: pitchDeg * DEG, ...over });

function parked(): SimState {
  const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
  startSim(s);
  return s;
}
function hold(s: SimState, inp: Input, seconds: number): void {
  for (let i = 0; i < ticks(seconds); i++) step(s, inp);
}
const kinds = (s: SimState): string[] => s.checks.map((c) => c.kind);

describe('shoulder checks from head yaw', () => {
  it('70° to the left held 0.35 s counts as a left shoulder check', () => {
    const s = parked();
    hold(s, head(-70), 0.35);
    expect(kinds(s)).toEqual(['shoulderLeft']);
    expect(s.lastLookL).toBeCloseTo(s.t, 6);
    expect(s.look).toBe(-1);
  });

  it('70° to the right held 0.35 s counts as a right shoulder check', () => {
    const s = parked();
    hold(s, head(70), 0.35);
    expect(kinds(s)).toEqual(['shoulderRight']);
    expect(s.lastLookR).toBeCloseTo(s.t, 6);
  });

  it('68° held for 3 s is not a shoulder check', () => {
    const s = parked();
    hold(s, head(-68), 3);
    expect(kinds(s)).not.toContain('shoulderLeft');
    expect(s.lastLookL).toBe(-99);
    expect(s.look).toBe(0);
  });

  it('70° for only 0.3 s is not a shoulder check', () => {
    const s = parked();
    hold(s, head(-75), 0.3);
    hold(s, head(0), 1);
    expect(kinds(s)).toEqual([]);
    expect(s.lastLookL).toBe(-99);
  });

  it('one held check is recorded once, however long it is held', () => {
    const s = parked();
    hold(s, head(-80), 2);
    hold(s, head(0), 0.5);
    hold(s, head(-80), 0.5);
    expect(kinds(s)).toEqual(['shoulderLeft', 'shoulderLeft']);
  });

  it('reads both thresholds from the tuning config', () => {
    const tuning = defaultTuning();
    tuning.driver.shoulderCheckDeg = 50;
    tuning.driver.shoulderCheckHoldS = 1;
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan, tuning });
    startSim(s);
    hold(s, head(-55), 0.9);
    expect(kinds(s)).toEqual([]);
    hold(s, head(-55), 0.2);
    expect(kinds(s)).toEqual(['shoulderLeft']);
  });
});

describe('mirror checks from head direction', () => {
  const d = defaultTuning().driver;
  const mirrors = [
    ['mirrorRear', d.mirrorRearYawDeg, d.mirrorRearPitchDeg],
    ['mirrorLeft', d.mirrorLeftYawDeg, d.mirrorLeftPitchDeg],
    ['mirrorRight', d.mirrorRightYawDeg, d.mirrorRightPitchDeg],
  ] as const;

  it.each(mirrors)('%s: looking at it for 0.3 s records it, and costs no points', (kind, yaw, pitch) => {
    const s = parked();
    hold(s, head(yaw, pitch), 0.3);
    expect(kinds(s)).toEqual([kind]);
    expect(s.events).toEqual([]);
    expect(s.points).toBe(0);
  });

  it.each(mirrors)('%s: looking 15° away from it records nothing', (_kind, yaw, pitch) => {
    const s = parked();
    hold(s, head(yaw + 15, pitch), 1);
    hold(s, head(yaw, pitch - 15), 1);
    expect(kinds(s).filter((k) => k.startsWith('mirror'))).toEqual([]);
  });

  it('a glance shorter than the hold records nothing', () => {
    const s = parked();
    hold(s, head(d.mirrorRearYawDeg, d.mirrorRearPitchDeg), 0.2);
    hold(s, head(0), 1);
    expect(kinds(s)).toEqual([]);
  });
});

describe('HeadControl (keys, look-back, mouse, gamepad)', () => {
  const t = defaultTuning().input;
  const none: HeadKeys = { left: false, right: false, back: false };
  const run = (h: HeadControl, keys: HeadKeys, seconds: number, stick = { x: 0, y: 0 }): void => {
    for (let i = 0; i < ticks(seconds); i++) h.update(keys, stick, t, TICK);
  };

  it('Q turns the head 105° left within 0.3 s; releasing it comes back to straight ahead', () => {
    const h = new HeadControl();
    run(h, { ...none, left: true }, 0.3);
    expect(h.yaw / DEG).toBeCloseTo(-105, 6);
    run(h, none, 0.3);
    expect(h.yaw).toBe(0);
  });

  it('E turns the head 105° right', () => {
    const h = new HeadControl();
    run(h, { ...none, right: true }, 0.5);
    expect(h.yaw / DEG).toBeCloseTo(105, 6);
  });

  it('look-back turns the head 160° over the right shoulder', () => {
    const h = new HeadControl();
    run(h, { ...none, back: true }, 1);
    expect(h.yaw / DEG).toBeCloseTo(160, 6);
  });

  it('a wrist flick of about 580 px reaches the 70° shoulder check', () => {
    const h = new HeadControl();
    h.move(-584, 0, t);
    run(h, none, TICK);
    expect(h.yaw / DEG).toBeLessThanOrEqual(-70);
  });

  it('mouse look holds still briefly, then recentres smoothly after 0.6 s without movement', () => {
    const h = new HeadControl();
    h.move(-600, 0, t);
    run(h, none, 0.55);
    expect(h.yaw / DEG).toBeCloseTo(-72, 6);   // held: long enough for the 0.35 s check
    run(h, none, 0.15);
    const easing = h.yaw / DEG;
    expect(easing).toBeGreaterThan(-72);
    expect(easing).toBeLessThan(-30);           // smooth, not a snap
    run(h, none, 1.5);
    expect(h.yaw).toBe(0);
  });

  it('keeps the head where it is while the mouse keeps moving', () => {
    const h = new HeadControl();
    for (let i = 0; i < 120; i++) {
      h.move(i === 0 ? -600 : (i % 2 ? 1 : -1), 0, t);
      h.update(none, { x: 0, y: 0 }, t, TICK);
    }
    expect(h.yaw / DEG).toBeLessThan(-70);
  });

  it('the recentre button straightens the head at once', () => {
    const h = new HeadControl();
    h.move(-600, 200, t);
    run(h, none, TICK);
    h.recentre();
    expect(h.yaw).toBe(0);
    expect(h.pitch).toBe(0);
  });

  it('mouse look is clamped: up to 150° to a side, 40° down, 30° up', () => {
    const h = new HeadControl();
    h.move(-5000, 5000, t);
    run(h, none, TICK);
    expect(h.yaw / DEG).toBeCloseTo(-150, 6);
    expect(h.pitch / DEG).toBeCloseTo(-40, 6);
    h.move(0, -10000, t);
    run(h, none, TICK);
    expect(h.pitch / DEG).toBeCloseTo(30, 6);
  });

  it('the gamepad right stick sets the head angle; letting go recentres', () => {
    const h = new HeadControl();
    run(h, none, 0.5, { x: -1, y: 0 });
    expect(h.yaw / DEG).toBeCloseTo(-t.padLookYawDeg, 6);
    run(h, none, 0.5);
    expect(h.yaw).toBe(0);
  });

  it('reset puts the head straight ahead', () => {
    const h = new HeadControl();
    h.move(-300, 0, t);
    run(h, { ...none, right: true }, 0.2);
    h.reset();
    expect([h.yaw, h.pitch]).toEqual([0, 0]);
  });
});

describe('checks made through the controls reach the rules', () => {
  /** Pull out after `checkFor` seconds of the given head control, with the signal on. */
  function pullOut(control: (h: HeadControl, i: number) => HeadKeys): SimState {
    const t = defaultTuning().input;
    const s = parked();
    selectDrive(s);
    s.signal = -1;
    const h = new HeadControl();
    for (let i = 0; i < ticks(1); i++) {
      const keys = control(h, i);
      h.update(keys, { x: 0, y: 0 }, t, TICK);
      step(s, { ...NO_INPUT, brake: 1, headYaw: h.yaw, headPitch: h.pitch });
    }
    for (let i = 0; i < ticks(2); i++) step(s, { ...NO_INPUT, throttle: 0.5 });
    return s;
  }
  const none: HeadKeys = { left: false, right: false, back: false };

  it('holding Q is a shoulder check', () => {
    const s = pullOut(() => ({ ...none, left: true }));
    expect(s.moved).toBe(true);
    expect(s.events).toEqual([]);
  });

  it('a mouse flick to the left is a shoulder check', () => {
    const s = pullOut((h, i) => {
      if (i === 0) h.move(-600, 0, defaultTuning().input);
      return none;
    });
    expect(s.events).toEqual([]);
  });

  it('a tap of Q that is let go at once is not', () => {
    const s = pullOut((_h, i) => ({ ...none, left: i < 6 }));
    expect(s.events.map((e) => e.ruleId)).toEqual(['pullOut.noShoulderCheck']);
  });
});

describe('a driver who never turns their head', () => {
  it.each([1, 2, 3])('seed %i: marked for both missed shoulder checks, nothing else', (seed) => {
    const careful = runDrive(seed, 'careful');
    const stiff = runDrive(seed, 'careful', { turnsHead: false });
    expect(careful.sim.events).toEqual([]);
    expect(stiff.sim.events.map((e) => e.ruleId)).toEqual(['pullOut.noShoulderCheck', 'pullOver.noShoulderCheck']);
    expect(stiff.sim.outcome).toBe('finished');
    const pts = saskatchewan.rules.filter((r) => r.id === 'pullOut.noShoulderCheck' || r.id === 'pullOver.noShoulderCheck')
      .reduce((sum, r) => sum + r.points, 0);
    expect(stiff.sim.points).toBe(pts);
  });
});
