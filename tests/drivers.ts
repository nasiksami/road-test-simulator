import { pedRelevant } from '../src/rules/detectors/pedestrian';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, setSignal, startSim, step, toggleGear, FIXED_DT, NO_INPUT, type Input, type SimState } from '../src/sim';
import { phase0World } from '../src/world';
import { playerMayGo } from '../src/sim/rightOfWay';
import { trafficMapFor } from '../src/sim/trafficMap';

/* The three scripted drivers from reference/sim.test-drives.js.
   They read sim state the way a player reads the screen and return one tick of input.
   Pedals and steering are applied directly, without the keyboard easing in src/ui. */

export type DriverMode = 'careful' | 'rolling' | 'flatOut';

const MAX_TICKS = 60 * 400;
/** How far the careful driver turns their head for a shoulder check: 105°, as the Q and E keys do. */
const SHOULDER_TURN = (105 * Math.PI) / 180;
const clampSteer = (v: number): number => Math.max(-1, Math.min(1, v));

/** Records every input so a drive can be replayed. */
export interface DriveResult {
  sim: SimState;
  inputs: Input[];
  /** Tick numbers at which the gear key was pressed (before that tick's step). */
  gearPresses: number[];
  /** Signal key presses by tick number (before that tick's step). */
  signals: Record<number, -1 | 1>;
}

export interface DriveOptions {
  /** False: the careful driver does everything else right but never turns their head. Default true. */
  turnsHead?: boolean;
  /** Where the careful driver keeps the car across the road (x, m). Default: the lane centre. */
  laneX?: number;
  /** Where the careful driver stops to pull over (x, m). Default: 0.35 m from the curb. */
  pullOverX?: number;
}

/** Leave Park the way a player does: hold the brake for a tick, then press the gear key. */
export function selectDrive(s: SimState): void {
  step(s, { ...NO_INPUT, brake: 1 }, FIXED_DT);
  if (!toggleGear(s)) throw new Error('could not leave Park');
}

/** Speed limit (km/h) that stops the car about 3 m behind a traffic car ahead in its own lane going the same way. */
function behindLead(s: SimState): number {
  const c = s.car;
  let limit = Infinity;
  for (const o of s.ai) {
    if (Math.cos(o.h - c.h) < 0.7) continue;
    const ahead = -(o.x - c.x) * -Math.sin(c.h) + -(o.z - c.z) * Math.cos(c.h);
    const side = (o.x - c.x) * Math.cos(c.h) + (o.z - c.z) * Math.sin(c.h);
    if (ahead <= 0 || Math.abs(side) > 1.6) continue;
    const gap = ahead - 2.3 - o.length / 2 - 3;
    limit = Math.min(limit, Math.sqrt(2 * 2.5 * Math.max(gap, 0)) * 3.6);
  }
  return limit;
}

export function runDrive(seed: number, mode: DriverMode, options: DriveOptions = {}): DriveResult {
  const s = createSim({ seed, world: phase0World, rules: saskatchewan });
  const W = s.world;
  const { turnsHead = true, laneX: cruiseX = W.road.laneOffset } = options;
  const pullOverX = options.pullOverX ?? W.road.halfWidth - W.vehicle.width / 2 - 0.35;
  startSim(s);
  const inputs: Input[] = [];
  const gearPresses: number[] = [];
  const signals: Record<number, -1 | 1> = {};
  const turn = turnsHead ? SHOULDER_TURN : 0;
  let waited = 0;
  let go = false;

  for (let i = 0; i < MAX_TICKS && s.phase === 'driving'; i++) {
    const c = s.car;
    const kmh = Math.abs(c.v) * 3.6;
    const fz = c.z - 2.2 * Math.cos(c.h);
    const inp: Input = { ...NO_INPUT };
    const signal = (dir: -1 | 1): void => {
      if (s.signal === dir) return;
      setSignal(s, dir);
      signals[i] = dir;
    };

    // Every driver starts in Park: hold the brake, then press the gear key once the pedal is down.
    if (c.park && s.brake > 0 && toggleGear(s)) gearPresses.push(i);

    if (c.park) {
      inp.brake = 1;
      if (mode === 'careful') {
        signal(-1);
        inp.headYaw = -turn;
      }
    } else if (mode === 'flatOut') {
      inp.throttle = 1;
      // Pulls straight out into the lane (the parked cars ahead are solid) and keeps it; nothing else.
      inp.steer = clampSteer((W.road.laneOffset - c.x) * 0.25 - c.h * 2);
    } else if (mode === 'rolling') {
      // Slows to about 6 km/h at the line, never stops, never signals or checks.
      let target = (fz > W.stopLineZ && fz < W.stopLineZ + 25)
        ? 6
        : (c.z < W.schoolZone.startZ + 25 && c.z > W.schoolZone.endZ ? 28 : 45);
      if (c.z < -118) target = 0;
      target = Math.min(target, behindLead(s));
      // An automatic creeps, so stopping means holding the brake, not just lifting off.
      if (target === 0) inp.brake = 0.6;
      else if (kmh < target - 1) inp.throttle = 0.6;
      else if (kmh > target + 1) inp.brake = 0.6;
      inp.steer = clampSteer((W.road.laneOffset - c.x) * 0.25 - c.h * 2);
    } else if (s.t < 1.0) {
      // Careful driver: signal left and shoulder check for a second before moving.
      signal(-1);
      inp.headYaw = -turn;
      inp.brake = 1;
    } else {
      let target = 45;
      let laneX = cruiseX;
      if (c.z < W.schoolZone.startZ + 30 && c.z > W.schoolZone.endZ) target = 27;
      if (s.stop.state !== 'done') {
        const d = fz - (W.stopLineZ + 0.8);
        if (d < 35) target = Math.max(0, Math.min(45, Math.sqrt(2 * 2.5 * Math.max(d, 0)) * 3.6));
        if (d < 0.6) {
          target = 0;
          if (kmh < 0.1) {
            waited += FIXED_DT;
            const pedClear = !pedRelevant(s.ped, W);
            // Clear: nobody in the intersection, and nobody who has the right of way over this car by the examiner's own
            // judgement, with a careful 8 s margin to through traffic (the examiner's minimum is the gap tunable).
            const aiClear = !s.ai.some((o) => Math.abs(o.x) < 14 && Math.abs(o.z) < 14) && playerMayGo(s, trafficMapFor(W), 8);
            if (waited > 1 && pedClear && aiClear) go = true;
          }
        }
        // Going, but not into a car that has the intersection now: wait while one is in it and this car is not yet over
        // its own line.
        if (go) target = d > -1 && s.ai.some((o) => Math.abs(o.x) < 12 && Math.abs(o.z) < 12) ? 0 : 30;
      } else if (Math.abs(c.z) < 8) {
        target = 30;
      }
      target = Math.min(target, behindLead(s));
      if (c.z < W.schoolZone.endZ - 2) {
        signal(1);
        inp.headYaw = c.z > -120 ? turn : 0;
        laneX = pullOverX;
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
  return { sim: s, inputs, gearPresses, signals };
}
