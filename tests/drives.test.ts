import { describe, expect, it } from 'vitest';
import { runDrive, type DriverMode } from './drivers';

/* Golden values: the output of `node reference/sim.test-drives.js` for seeds 1 to 6,
   recorded on 2026-12-02. The typed port must reproduce the prototype exactly. */

const SEEDS = [1, 2, 3, 4, 5, 6] as const;

const PULL_OUT = ['No left signal before pulling out:1', 'No left shoulder check before pulling out:2'];
const ROLLING = 'Rolling stop at the stop sign:4';
const CUT_OFF = 'Did not yield to cross traffic: another driver had to brake hard:5';
const SLOPPY_PULL_OVER = [
  'No right signal before pulling over:1',
  'No right shoulder check before pulling over:1',
  'Parked too far from the curb:1',
];
const PED = 'Did not yield to a pedestrian in the crosswalk:5';
const RAN_SIGN = 'Drove through the stop sign without stopping:null';
const SPEEDING = 'Speeding: reached 72 km/h in a 50 km/h zone:4';
const COLLISION = 'Collision with another vehicle:null';

interface Golden {
  t: string;
  outcome: string;
  passed: boolean;
  points: number;
  z: string;
  x: string;
  events: string[];
}

const GOLDEN: Record<DriverMode, Record<number, Golden>> = {
  careful: {
    1: { t: '40', outcome: 'finished', passed: true, points: 0, z: '-135.7', x: '2.49', events: [] },
    2: { t: '52', outcome: 'finished', passed: true, points: 0, z: '-135.7', x: '2.49', events: [] },
    3: { t: '59', outcome: 'finished', passed: true, points: 0, z: '-135.7', x: '2.49', events: [] },
    4: { t: '62', outcome: 'finished', passed: true, points: 0, z: '-135.7', x: '2.49', events: [] },
    5: { t: '79', outcome: 'finished', passed: true, points: 0, z: '-135.7', x: '2.49', events: [] },
    6: { t: '39', outcome: 'finished', passed: true, points: 0, z: '-135.7', x: '2.49', events: [] },
  },
  rolling: {
    1: { t: '42', outcome: 'finished', passed: false, points: 10, z: '-125.1', x: '1.75', events: [...PULL_OUT, ROLLING, ...SLOPPY_PULL_OVER] },
    2: { t: '42', outcome: 'finished', passed: false, points: 15, z: '-125.1', x: '1.75', events: [...PULL_OUT, ROLLING, CUT_OFF, ...SLOPPY_PULL_OVER] },
    3: { t: '24', outcome: 'failed', passed: false, points: 12, z: '0.7', x: '1.75', events: [...PULL_OUT, ROLLING, CUT_OFF, COLLISION] },
    4: { t: '42', outcome: 'finished', passed: false, points: 15, z: '-125.1', x: '1.75', events: [...PULL_OUT, ROLLING, CUT_OFF, ...SLOPPY_PULL_OVER] },
    5: { t: '23', outcome: 'failed', passed: false, points: 12, z: '4.5', x: '1.75', events: [...PULL_OUT, ROLLING, CUT_OFF, COLLISION] },
    6: { t: '42', outcome: 'finished', passed: false, points: 15, z: '-125.1', x: '1.75', events: [...PULL_OUT, ROLLING, CUT_OFF, ...SLOPPY_PULL_OVER] },
  },
  flatOut: {
    1: { t: '10', outcome: 'failed', passed: false, points: 12, z: '5.4', x: '2.40', events: [...PULL_OUT, PED, RAN_SIGN, SPEEDING] },
    2: { t: '10', outcome: 'failed', passed: false, points: 7, z: '5.4', x: '2.40', events: [...PULL_OUT, RAN_SIGN, SPEEDING] },
    3: { t: '10', outcome: 'failed', passed: false, points: 12, z: '5.4', x: '2.40', events: [...PULL_OUT, PED, RAN_SIGN, SPEEDING] },
    4: { t: '10', outcome: 'failed', passed: false, points: 7, z: '5.4', x: '2.40', events: [...PULL_OUT, RAN_SIGN, SPEEDING] },
    5: { t: '10', outcome: 'failed', passed: false, points: 7, z: '5.4', x: '2.40', events: [...PULL_OUT, RAN_SIGN, SPEEDING] },
    6: { t: '10', outcome: 'failed', passed: false, points: 7, z: '5.4', x: '2.40', events: [...PULL_OUT, RAN_SIGN, SPEEDING] },
  },
};

describe('careful driver', () => {
  it.each(SEEDS)('seed %i: scores 0 and passes', (seed) => {
    const { sim } = runDrive(seed, 'careful');
    expect(sim.outcome).toBe('finished');
    expect(sim.points).toBe(0);
    expect(sim.events).toEqual([]);
    expect(sim.autoFail).toBeNull();
    expect(sim.passed).toBe(true);
  });
});

describe('rolling-stop driver', () => {
  it.each(SEEDS)('seed %i: never passes', (seed) => {
    const { sim } = runDrive(seed, 'rolling');
    expect(sim.passed).toBe(false);
    expect(sim.events.map((e) => e.ruleId)).toContain('stop.rolling');
    // Fails either on points or on an automatic fail (a collision in the intersection).
    expect(sim.autoFail !== null || sim.points > sim.rules.pack.passMax).toBe(true);
  });

  it('fails on points on seeds 1, 2, 4, 6 and by collision on seeds 3 and 5', () => {
    const results = SEEDS.map((seed) => {
      const { sim } = runDrive(seed, 'rolling');
      return sim.autoFail ?? sim.points;
    });
    expect(results).toEqual([10, 15, 'Collision with another vehicle', 15, 'Collision with another vehicle', 15]);
  });
});

describe('flat-out driver', () => {
  it.each(SEEDS)('seed %i: automatic fail at the stop sign', (seed) => {
    const { sim } = runDrive(seed, 'flatOut');
    expect(sim.outcome).toBe('failed');
    expect(sim.autoFail).toBe('Drove through the stop sign without stopping');
    expect(sim.passed).toBe(false);
  });
});

describe('parity with the Phase 0 prototype', () => {
  const cases = (Object.keys(GOLDEN) as DriverMode[]).flatMap((mode) => SEEDS.map((seed) => [mode, seed] as const));

  it.each(cases)('%s driver, seed %i matches the reference run', (mode, seed) => {
    const { sim } = runDrive(seed, mode);
    const actual: Golden = {
      t: sim.t.toFixed(0),
      outcome: String(sim.outcome),
      passed: sim.passed,
      points: sim.points,
      z: sim.car.z.toFixed(1),
      x: sim.car.x.toFixed(2),
      events: sim.events.map((e) => `${e.label}:${e.pts}`),
    };
    expect(actual).toEqual(GOLDEN[mode][seed]);
  });
});
