import { describe, expect, it } from 'vitest';
import { runDrive, type DriverMode } from './drivers';

/* The three scripted drivers on seeds 1 to 6.

   The behaviours are the contract and must hold through any retuning:
     - the careful driver scores 0 and passes
     - the rolling-stop driver never passes
     - the flat-out driver gets an automatic fail

   The per-seed numbers under "recorded results" were re-recorded from the M1 vehicle model on
   2026-12-02 (default tuning), and again on 2026-12-03 for R5's wider road (11 m between curbs, stop line and
   crosswalk moved back, pedestrian crossing 4 m further): careful seed 2 now waits longer at the stop sign
   (51 s, was 39), seed 6 takes 39 s (was 38), and the rolling driver on seed 3 now also cuts off the pedestrian. Re-recorded on 2026-12-04 for R6 stage (c1),
   when the two scripted cross-traffic cars gave way to the town's traffic AI (which draws on its own random stream, so
   the pedestrian plan moved too): careful finishing times now depend on the traffic at the stop sign (42, 40, 75, 51,
   45, 46 s; all still clean), the rolling driver on seeds 1 and 6 now also cuts off the pedestrian, on seed 3 also
   pulls out in front of a car (yield.crossTraffic), and on seed 5 no longer does. They are a regression net: if a deliberate tuning change moves them,
   check the behaviours above still hold and record the new numbers. The M0 exact-parity table
   against reference/sim.js was retired when the vehicle model changed. */

const SEEDS = [1, 2, 3, 4, 5, 6] as const;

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
    // Fails either on points or on an automatic fail.
    expect(sim.autoFail !== null || sim.points > sim.rules.pack.passMax).toBe(true);
  });
});

describe('flat-out driver', () => {
  it.each(SEEDS)('seed %i: automatic fail', (seed) => {
    const { sim } = runDrive(seed, 'flatOut');
    expect(sim.outcome).toBe('failed');
    expect(sim.autoFail).not.toBeNull();
    expect(sim.passed).toBe(false);
  });
});

describe('recorded results (M1 vehicle model, default tuning)', () => {
  const PULL_OUT = ['pullOut.noSignal', 'pullOut.noShoulderCheck'];
  const SLOPPY_PULL_OVER = ['pullOver.noSignal', 'pullOver.noShoulderCheck', 'pullOver.farFromCurb'];

  interface Recorded { seconds: number; outcome: string; points: number; autoFail: string | null; rules: string[] }
  const result = (seconds: number, outcome: string, points: number, autoFail: string | null, rules: string[]): Recorded =>
    ({ seconds, outcome, points, autoFail, rules });

  const TOO_FAST = 'Excessive speed: 80 km/h in a 50 km/h zone';
  const flatOut = result(7, 'failed', 7, TOO_FAST, [...PULL_OUT, 'speed.excessive', 'speed.major']);
  const rollingClean = result(35, 'finished', 10, null, [...PULL_OUT, 'stop.rolling', ...SLOPPY_PULL_OVER]);
  const rollingPed = result(35, 'finished', 15, null, [...PULL_OUT, 'yield.pedestrian', 'stop.rolling', ...SLOPPY_PULL_OVER]);

  const rollingPedCross = result(35, 'finished', 20, null, [...PULL_OUT, 'yield.pedestrian', 'yield.crossTraffic', 'stop.rolling', ...SLOPPY_PULL_OVER]);

  /* Re-recorded deliberately on 2026-12-07 for R6 stage (c2): denser traffic with queues at the stop line, and the
     right-of-way rules shared by the AI and the examiner. The careful driver now waits behind cars queued at the line
     (different times, still 0 points). The rolling driver on seeds 4 and 5 comes up behind a queue and rolls the
     stop later; on seeds 1 and 6 it now also cuts off cross traffic (seed 1 two cars). The flat-out driver gets the
     same speed fail on every seed (an AI car no longer brakes for a player closing on it from behind). */
  /* Re-recorded deliberately on 2026-12-08 for the fix pack after R8 stage (e) (steering 70 deg/s and a 0.35 s key
     ramp; solid cars and scenery). Every result is the same except: the rolling driver's times on seeds 2 and 5
     move by 0.02 and 0.1 s (below the whole seconds recorded here), and the flat-out driver on seed 5 runs into the
     back of a traffic car on the very tick it would have been failed for speed. Cars are solid now and the contact is
     found as the car moves, before the speed check, so the fail is the collision. */
  const flatOutIntoCar = result(7, 'failed', 7, 'Collision with another vehicle', [...PULL_OUT, 'collision.vehicle', 'speed.major']);
  const RECORDED: Record<DriverMode, Record<number, Recorded>> = {
    careful: {
      1: result(50, 'finished', 0, null, []),
      2: result(43, 'finished', 0, null, []),
      3: result(42, 'finished', 0, null, []),
      4: result(53, 'finished', 0, null, []),
      5: result(80, 'finished', 0, null, []),
      6: result(44, 'finished', 0, null, []),
    },
    rolling: {
      1: result(35, 'finished', 25, null, [...PULL_OUT, 'yield.pedestrian', 'yield.crossTraffic', 'yield.crossTraffic', 'stop.rolling', ...SLOPPY_PULL_OVER]),
      2: rollingPed,
      3: rollingPedCross,
      4: { ...rollingClean, seconds: 50 },
      5: { ...rollingClean, seconds: 54 },
      6: rollingPedCross,
    },
    // The new car reaches 80 km/h before the stop sign, so the fail is now for speed, not for running the sign.
    flatOut: {
      1: flatOut, 2: flatOut, 3: flatOut, 4: flatOut, 5: flatOutIntoCar, 6: flatOut,
    },
  };

  const cases = (Object.keys(RECORDED) as DriverMode[]).flatMap((mode) => SEEDS.map((seed) => [mode, seed] as const));

  it.each(cases)('%s driver, seed %i', (mode, seed) => {
    const { sim } = runDrive(seed, mode);
    const actual: Recorded = {
      seconds: Math.round(sim.t),
      outcome: String(sim.outcome),
      points: sim.points,
      autoFail: sim.autoFail,
      rules: sim.events.map((e) => e.ruleId),
    };
    expect(actual).toEqual(RECORDED[mode][seed]);
  });
});
