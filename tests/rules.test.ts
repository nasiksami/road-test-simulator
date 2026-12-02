import { describe, expect, it } from 'vitest';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { formatLabel, makeRuleBook, record } from '../src/rules/scoring';
import { RULE_IDS } from '../src/rules/types';
import { createSim, endSim, startSim, step, type Input } from '../src/sim';
import { phase0World } from '../src/world';

const newSim = (seed = 1) => {
  const s = createSim({ seed, world: phase0World, rules: saskatchewan });
  startSim(s);
  return s;
};
const input = (over: Partial<Input>): Input => ({ throttle: 0, brake: 0, steer: 0, lookL: false, lookR: false, ...over });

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

describe('pulling out', () => {
  it('signal and shoulder check: no errors', () => {
    const s = newSim();
    // setSignal is exercised by the careful driver; here the state is set directly.
    s.signal = -1;
    for (let i = 0; i < 30; i++) step(s, input({ lookL: true, brake: 1 }));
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
    for (let i = 0; i < 60 * 20 && s.phase === 'driving'; i++) step(s, input({ throttle: 0.5, steer: 1 }));
    expect(s.autoFail).toBe('Left the roadway');
    expect(s.outcome).toBe('failed');
    expect(s.passed).toBe(false);
  });
});
