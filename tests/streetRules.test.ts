import { describe, expect, it } from 'vitest';
import { planPedestrian } from '../src/sim/pedestrian';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim } from '../src/sim';
import type { Tick } from '../src/sim/types';
import { phase0World as W } from '../src/world';
import { runDrive } from './drivers';

/* R5 stage (a): the road is 11 m between curbs, with a parking lane each side of the driving lanes. The rules read
   the curb from the same data the road mesh is built from. */

const H = W.road.halfWidth;

describe('pulling over to the new curb', () => {
  it('passes when the careful driver stops beside the curb', () => {
    const { sim } = runDrive(1, 'careful');
    expect(sim.outcome).toBe('finished');
    expect(sim.events).toEqual([]);
    const gap = H - (sim.car.x + W.vehicle.width / 2);
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(0.8);
  });

  it('marks "too far from the curb" when the driver stops in the driving lane', () => {
    const { sim } = runDrive(1, 'careful', { pullOverX: W.road.laneOffset + 0.7 });
    expect(sim.outcome).toBe('finished');
    expect(sim.events.map((e) => e.ruleId)).toEqual(['pullOver.farFromCurb']);
  });
});

describe('curb strikes against the new curb', () => {
  it('marks a curb strike when the driver hugs the curb', () => {
    const { sim } = runDrive(1, 'careful', { laneX: H - 0.5 });
    expect(sim.events.map((e) => e.ruleId)).toContain('lane.curb');
  });

  it('does not mark driving in the parking lane clear of the curb', () => {
    const { sim } = runDrive(1, 'careful', { laneX: H - 1.3 });
    expect(sim.events.map((e) => e.ruleId)).not.toContain('lane.curb');
  });
});

describe('the pedestrian', () => {
  it('waits on the corner beyond the curb, not in the parking lane', () => {
    let seen = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const s = createSim({ seed, world: W, rules: saskatchewan });
      const tick: Tick = { dt: 1 / 60, speed: 5, fX: 0, fZ: -1, fz: W.stopLineZ + 20, prevFz: W.stopLineZ + 20.1, northbound: true };
      planPedestrian(s, tick);
      if (!s.ped) continue;
      seen++;
      expect(Math.abs(s.ped.x)).toBeGreaterThan(H + 0.5);
      expect(s.ped.z).toBeCloseTo((W.crosswalk.nearZ + W.crosswalk.farZ) / 2, 6);
    }
    expect(seen).toBeGreaterThan(3);
  });
});
