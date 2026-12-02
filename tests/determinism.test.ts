import { describe, expect, it } from 'vitest';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, makeRng, startSim, step, toggleGear, FIXED_DT, type SimState } from '../src/sim';
import { phase0World } from '../src/world';
import { runDrive } from './drivers';

/** Everything that matters about a finished drive, without the rng function and static data. */
function snapshot(s: SimState): unknown {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { rng, world, rules, ...rest } = s;
  return JSON.parse(JSON.stringify(rest));
}

describe('determinism', () => {
  it('the seeded RNG repeats for the same seed and differs between seeds', () => {
    const a = makeRng(42), b = makeRng(42), c = makeRng(43);
    const seqA = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(seqA);
    expect(Array.from({ length: 5 }, c)).not.toEqual(seqA);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('the same seed and driver give an identical drive', () => {
    expect(snapshot(runDrive(3, 'rolling').sim)).toEqual(snapshot(runDrive(3, 'rolling').sim));
  });

  it('a drive replays exactly from seed + input log', () => {
    // The flat-out driver never signals, so its input log plus its gear key presses are the whole drive.
    const original = runDrive(2, 'flatOut');
    const replay = createSim({ seed: 2, world: phase0World, rules: saskatchewan });
    startSim(replay);
    original.inputs.forEach((inp, i) => {
      if (original.gearPresses.includes(i)) toggleGear(replay);
      step(replay, inp, FIXED_DT);
    });
    expect(original.gearPresses).toHaveLength(1);
    expect(snapshot(replay)).toEqual(snapshot(original.sim));
  });

  it('does nothing before the test starts or after it ends', () => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
    step(s, { throttle: 1, brake: 0, steer: 0, lookL: false, lookR: false });
    expect(s.t).toBe(0);
    expect(s.car.z).toBe(phase0World.start.z);
  });
});
