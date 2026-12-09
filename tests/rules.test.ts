import { describe, expect, it } from 'vitest';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { formatLabel, makeRuleBook, record } from '../src/rules/scoring';
import { RULE_IDS } from '../src/rules/types';
import { createSim, currentHint, endSim, gearLabel, startSim, step, toggleGear, type Input } from '../src/sim';
import { phase0World } from '../src/world';
import { selectDrive } from './drivers';

const newSim = (seed = 1) => {
  const s = createSim({ seed, world: phase0World, rules: saskatchewan });
  startSim(s);
  selectDrive(s);
  return s;
};
/** A left shoulder check: the head turned 105° left, as the Q key does. */
const LEFT = (-105 * Math.PI) / 180;
const input = (over: Partial<Input>): Input => ({ throttle: 0, brake: 0, steer: 0, headYaw: 0, headPitch: 0, ...over });

describe('Saskatchewan rule pack', () => {
  it('defines every rule id exactly once', () => {
    expect(saskatchewan.rules.map((r) => r.id).sort()).toEqual([...RULE_IDS].sort());
  });

  it('is well-formed data', () => {
    for (const rule of saskatchewan.rules) {
      expect(rule.province).toBe('SK');
      expect(rule.label.length).toBeGreaterThan(0);
      if (rule.autoFail) expect(rule.points).toBe(0);
      else expect(rule.points).toBeGreaterThan(0);
    }
  });

  it('is still marked as placeholder values', () => {
    // Flip this only when docs/STATUS.md says the SGI sheet is confirmed.
    expect(saskatchewan.placeholder).toBe(true);
  });

  it('rejects a pack with a missing or duplicate rule', () => {
    expect(() => makeRuleBook({ ...saskatchewan, rules: saskatchewan.rules.slice(1) })).toThrow(/missing rule/);
    expect(() => makeRuleBook({ ...saskatchewan, rules: [...saskatchewan.rules, saskatchewan.rules[0]!] })).toThrow(/duplicate rule/);
  });
});

describe('scoring', () => {
  it('fills label placeholders from the detail', () => {
    expect(formatLabel('reached {kmh} km/h in a {limit} km/h zone', { kmh: 72, limit: 50 })).toBe('reached 72 km/h in a 50 km/h zone');
    expect(formatLabel('no detail {here}')).toBe('no detail {here}');
  });

  it('adds points from the pack, not from the detector', () => {
    const s = newSim();
    record(s, 'stop.rolling', 'Stop sign');
    expect(s.points).toBe(4);
    expect(s.events[0]).toMatchObject({ ruleId: 'stop.rolling', pts: 4, where: 'Stop sign', auto: false });
  });

  it('a different pack changes the score without touching the detectors', () => {
    const strict = { ...saskatchewan, province: 'XX', rules: saskatchewan.rules.map((r) => ({ ...r, points: r.autoFail ? 0 : r.points * 2 })) };
    const s = createSim({ seed: 1, world: phase0World, rules: strict });
    startSim(s);
    record(s, 'stop.rolling');
    expect(s.points).toBe(8);
  });

  it('records only the first automatic fail and adds no points for it', () => {
    const s = newSim();
    record(s, 'collision.vehicle');
    record(s, 'lane.leftRoadway');
    expect(s.autoFail).toBe('Collision with another vehicle');
    expect(s.events).toHaveLength(1);
    expect(s.events[0]).toMatchObject({ pts: null, auto: true });
    expect(s.points).toBe(0);
  });

  it('passes at the threshold and fails one point over it', () => {
    const atLimit = newSim();
    atLimit.points = saskatchewan.passMax;
    endSim(atLimit, 'finished');
    expect(atLimit.passed).toBe(true);

    const over = newSim();
    over.points = saskatchewan.passMax + 1;
    endSim(over, 'finished');
    expect(over.passed).toBe(false);
  });

  it('an unfinished route is never a pass', () => {
    const s = newSim();
    endSim(s, 'ended');
    expect(s.passed).toBe(false);
  });
});

describe('starting in Park', () => {
  const parked = () => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
    startSim(s);
    return s;
  };

  it('does not move or creep, whatever the pedals do, and marks nothing', () => {
    const s = parked();
    for (let i = 0; i < 300; i++) step(s, input({ throttle: i < 150 ? 0 : 1 }));
    expect(s.car.park).toBe(true);
    expect(gearLabel(s.car)).toBe('P');
    expect(s.car.z).toBe(phase0World.start.z);
    expect(s.car.v).toBe(0);
    expect(s.moved).toBe(false);
    expect(s.events).toEqual([]);
    expect(currentHint(s)).toBe('selectDrive');
  });

  it('the gear key is refused without the brake', () => {
    const s = parked();
    step(s, input({}));
    expect(toggleGear(s)).toBe(false);
    expect(s.car.park).toBe(true);
  });

  it('brake plus the gear key selects Drive, and the car creeps once the brake is released', () => {
    const s = parked();
    step(s, input({ brake: 1 }));
    expect(toggleGear(s)).toBe(true);
    expect(gearLabel(s.car)).toBe('D1');
    expect(currentHint(s)).toBe('pullOut');
    for (let i = 0; i < 60; i++) step(s, input({ brake: 1 }));
    expect(s.car.v).toBe(0);
    expect(s.moved).toBe(false);
    for (let i = 0; i < 120; i++) step(s, input({}));
    expect(s.car.v).toBeGreaterThan(0.5);
    expect(s.moved).toBe(true);
  });

  it('the gear key then switches between Drive and Reverse, never back to Park', () => {
    const s = parked();
    step(s, input({ brake: 1 }));
    toggleGear(s);
    expect(toggleGear(s)).toBe(true);
    expect(gearLabel(s.car)).toBe('R');
    expect(toggleGear(s)).toBe(true);
    expect(gearLabel(s.car)).toBe('D1');
  });

  it('pull-out checks apply from the first movement: time spent in Park does not excuse them', () => {
    // Fail case: shoulder check done long before moving, no signal.
    const late = parked();
    for (let i = 0; i < 30; i++) step(late, input({ headYaw: LEFT, brake: 1 }));
    for (let i = 0; i < 60 * 6; i++) step(late, input({ brake: 1 }));
    toggleGear(late);
    for (let i = 0; i < 120; i++) step(late, input({ throttle: 0.5 }));
    expect(late.events.map((e) => e.ruleId)).toEqual(['pullOut.noSignal', 'pullOut.noShoulderCheck']);

    // Pass case: select Drive, signal, check, then move.
    const good = parked();
    step(good, input({ brake: 1 }));
    toggleGear(good);
    good.signal = -1;
    for (let i = 0; i < 30; i++) step(good, input({ headYaw: LEFT, brake: 1 }));
    for (let i = 0; i < 120; i++) step(good, input({ throttle: 0.5 }));
    expect(good.moved).toBe(true);
    expect(good.events).toEqual([]);
  });
});

describe('pulling out', () => {
  it('signal and shoulder check: no errors', () => {
    const s = newSim();
    // setSignal is exercised by the careful driver; here the state is set directly.
    s.signal = -1;
    for (let i = 0; i < 30; i++) step(s, input({ headYaw: LEFT, brake: 1 }));
    for (let i = 0; i < 60; i++) step(s, input({ throttle: 1 }));
    expect(s.moved).toBe(true);
    expect(s.events).toEqual([]);
  });

  it('no signal and no shoulder check: both errors', () => {
    const s = newSim();
    for (let i = 0; i < 60; i++) step(s, input({ throttle: 1 }));
    expect(s.events.map((e) => e.ruleId)).toEqual(['pullOut.noSignal', 'pullOut.noShoulderCheck']);
    expect(s.points).toBe(3);
  });
});

describe('leaving the roadway', () => {
  it('is an automatic fail', () => {
    const s = newSim();
    // (Without the solid things: turning hard right from the curb, the car meets a boulevard tree before it is
    // far enough off the road to be failed for leaving it. That drive is in tests/solids.test.ts.)
    s.solids = null;
    for (let i = 0; i < 60 * 20 && s.phase === 'driving'; i++) step(s, input({ throttle: 0.5, steer: 1 }));
    expect(s.autoFail).toBe('Left the roadway');
    expect(s.outcome).toBe('failed');
    expect(s.passed).toBe(false);
  });
});
