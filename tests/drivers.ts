import { pedRelevant } from '../src/rules/detectors/pedestrian';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, setSignal, startSim, step, toggleGear, FIXED_DT, type Input, type SimState } from '../src/sim';
import { phase0World } from '../src/world';

/* The three scripted drivers from reference/sim.test-drives.js.
   They read sim state the way a player reads the screen and return one tick of input.
   Pedals and steering are applied directly, without the keyboard easing in src/ui. */

export type DriverMode = 'careful' | 'rolling' | 'flatOut';

const MAX_TICKS = 60 * 400;
const clampSteer = (v: number): number => Math.max(-1, Math.min(1, v));

/** Records every input so a drive can be replayed. */
export interface DriveResult {
  sim: SimState;
  inputs: Input[];
  /** Tick numbers at which the gear key was pressed (before that tick's step). */
  gearPresses: number[];
}

/** Leave Park the way a player does: hold the brake for a tick, then press the gear key. */
export function selectDrive(s: SimState): void {
  step(s, { throttle: 0, brake: 1, steer: 0, lookL: false, lookR: false }, FIXED_DT);
  if (!toggleGear(s)) throw new Error('could not leave Park');
}

export function runDrive(seed: number, mode: DriverMode): DriveResult {
  const s = createSim({ seed, world: phase0World, rules: saskatchewan });
  const W = s.world;
  startSim(s);
  const inputs: Input[] = [];
  const gearPresses: number[] = [];
  let waited = 0;
  let go = false;

  for (let i = 0; i < MAX_TICKS && s.phase === 'driving'; i++) {
    const c = s.car;
    const kmh = Math.abs(c.v) * 3.6;
    const fz = c.z - 2.2 * Math.cos(c.h);
    const inp: Input = { throttle: 0, brake: 0, steer: 0, lookL: false, lookR: false };

    // Every driver starts in Park: hold the brake, then press the gear key once the pedal is down.
    if (c.park && s.brake > 0 && toggleGear(s)) gearPresses.push(i);

    if (c.park) {
      inp.brake = 1;
      if (mode === 'careful') {
        if (s.signal !== -1) setSignal(s, -1);
        inp.lookL = true;
      }
    } else if (mode === 'flatOut') {
      inp.throttle = 1;
    } else if (mode === 'rolling') {
      // Slows to about 6 km/h at the line, never stops, never signals or checks.
      let target = (fz > W.stopLineZ && fz < W.stopLineZ + 25)
        ? 6
        : (c.z < W.schoolZone.startZ + 25 && c.z > W.schoolZone.endZ ? 28 : 45);
      if (c.z < -118) target = 0;
      // An automatic creeps, so stopping means holding the brake, not just lifting off.
      if (target === 0) inp.brake = 0.6;
      else if (kmh < target - 1) inp.throttle = 0.6;
      else if (kmh > target + 1) inp.brake = 0.6;
      inp.steer = clampSteer((1.75 - c.x) * 0.25 - c.h * 2);
    } else if (s.t < 1.0) {
      // Careful driver: signal left and shoulder check for a second before moving.
      if (s.signal !== -1) setSignal(s, -1);
      inp.lookL = true;
      inp.brake = 1;
    } else {
      let target = 45;
      let laneX = 1.75;
      if (c.z < W.schoolZone.startZ + 30 && c.z > W.schoolZone.endZ) target = 27;
      if (s.stop.state !== 'done') {
        const d = fz - (W.stopLineZ + 0.8);
        if (d < 35) target = Math.max(0, Math.min(45, Math.sqrt(2 * 2.5 * Math.max(d, 0)) * 3.6));
        if (d < 0.6) {
          target = 0;
          if (kmh < 0.1) {
            waited += FIXED_DT;
            const pedClear = !pedRelevant(s.ped, W);
            const aiClear = s.ai.every((o) => {
              const ahead = (0 - o.x) * o.dir;
              return ahead < -8 || ahead > 95;
            });
            if (waited > 1 && pedClear && aiClear) go = true;
          }
        }
        if (go) target = 30;
      } else if (Math.abs(c.z) < 8) {
        target = 30;
      }
      if (c.z < W.schoolZone.endZ - 2) {
        if (s.signal !== 1) setSignal(s, 1);
        inp.lookR = c.z > -120;
        laneX = 2.45;
        const d = c.z - (-136);
        target = Math.max(0, Math.min(30, Math.sqrt(2 * 2 * Math.max(d, 0)) * 3.6));
        if (d < 0.5) target = 0;
      }
      if (target === 0) inp.brake = 1;
      else if (kmh < target - 1) inp.throttle = 0.7;
      else if (kmh > target + 1.5) inp.brake = 0.5;
      inp.steer = clampSteer((laneX - c.x) * 0.25 - c.h * 2);
    }

    inputs.push(inp);
    step(s, inp, FIXED_DT);
  }
  return { sim: s, inputs, gearPresses };
}
