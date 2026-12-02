import { closeSpeedEpisode } from '../rules/detectors/speed';
import { isPass, makeRuleBook } from '../rules/scoring';
import { defaultTuning, type Tuning } from '../config/tuning';
import type { RulePack } from '../rules/types';
import type { World } from '../world/types';
import { makeRng } from './rng';
import { FRONT_OFFSET, newCar } from './vehicle';
import type { Outcome, SimState } from './types';

export interface SimOptions {
  seed: number;
  world: World;
  rules: RulePack;
  /** Defaults to the starting values in src/config/tuning.ts. */
  tuning?: Tuning;
}

/** A drive is fully determined by these options plus the input log. */
export function createSim({ seed, world, rules, tuning = defaultTuning() }: SimOptions): SimState {
  const rng = makeRng(seed);
  // Keep the order of these two draws: it is part of what makes a seed replay identically.
  const spawnE = 1 + rng() * 4;
  const spawnW = 3 + rng() * 5;
  return {
    world,
    rules: makeRuleBook(rules),
    tuning,
    seed,
    rng,
    t: 0,
    phase: 'ready',
    outcome: null,
    passed: false,
    autoFail: null,
    points: 0,
    events: [],
    limit: world.speedLimitKmh,
    car: newCar(world.start.x, world.start.z, world.start.heading),
    signal: 0,
    sigHeading: 0,
    sigOdo: 0,
    odo: 0,
    look: 0,
    holdL: 0,
    holdR: 0,
    lastLookL: -99,
    lastLookR: -99,
    moved: false,
    prevFz: world.start.z - FRONT_OFFSET,
    stop: { state: 'approach', stopped: false, minV: Infinity },
    sp: { active: false, limit: world.speedLimitKmh, peak: 0, time: 0, where: '' },
    wrongT: 0,
    wrongDone: false,
    curbT: 0,
    curbDone: false,
    ai: [],
    aiId: 0,
    spawnE,
    spawnW,
    ped: null,
    pedPlanned: false,
  };
}

export function startSim(s: SimState): void {
  if (s.phase === 'ready') s.phase = 'driving';
}

/** End the test. Closes any speeding episode in progress, then decides pass or fail. */
export function endSim(s: SimState, outcome: Outcome): void {
  if (s.phase === 'done') return;
  closeSpeedEpisode(s);
  s.phase = 'done';
  s.outcome = outcome;
  s.passed = isPass(s);
}

/** Toggle a turn signal: pressing the active side again cancels it. */
export function setSignal(s: SimState, dir: -1 | 1): void {
  if (s.phase !== 'driving') return;
  s.signal = s.signal === dir ? 0 : dir;
  s.sigHeading = s.car.h;
  s.sigOdo = s.odo;
}

/** Switch between drive and reverse. Only works when nearly stopped. */
export function toggleGear(s: SimState): void {
  if (s.phase !== 'driving') return;
  if (Math.abs(s.car.v) < 0.3) {
    s.car.gear = s.car.gear === 1 ? -1 : 1;
    s.car.gearNum = 1;
  }
}
