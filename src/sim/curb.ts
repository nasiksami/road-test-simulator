import { record } from '../rules/scoring';
import type { SimState } from './types';

/* Curbs you can feel (R8, before stage (d)). Pure. Each tick the four wheels are asked whether they stand on
   something a car drives on (asphalt, a back lane, a driveway). A wheel that crosses a curb, either way, jolts the
   car and takes some speed; wheels off the road drag; mounting the curb is marked once under the rule pack's curb
   rule. Curb cuts are drivable ground, so entering a back lane or a driveway does none of this.

   For sound (R4): `curb.hits` counts wheel strikes, `curb.scrape` is true while the car slides along with a wheel up. */

/** The ground under a free drive: where a wheel may be without having mounted a curb. */
export interface Ground {
  drivable(p: [number, number]): boolean;
  /** Height of the curb top above the road (m). */
  curbHeight: number;
}

export interface CurbState {
  /** Front left, front right, rear left, rear right: is the wheel up off the road? */
  off: [boolean, boolean, boolean, boolean];
  /** Wheel strikes so far (the sound hook counts from this). */
  hits: number;
  /** A wheel is up and the car is moving: the scrape sound hook. */
  scrape: boolean;
  /** Body jolt left over from the last strikes: nose up positive, lean right positive (radians), and lift (m). */
  pitch: number;
  roll: number;
  lift: number;
  /** Seconds since all four wheels were back on the road; the mount is marked once until then. */
  clearT: number;
  marked: boolean;
}

export const newCurbState = (): CurbState => ({ off: [false, false, false, false], hits: 0, scrape: false, pitch: 0, roll: 0, lift: 0, clearT: 99, marked: false });

/** Seconds all wheels must be back on the road before another mount is marked. */
const CLEAR_TIME = 1;
const DEG = Math.PI / 180;

export function stepCurb(s: SimState, ground: Ground, dt: number): void {
  const c = s.car, k = s.curb, t = s.tuning.vehicle;
  const fx = Math.sin(c.h), fz = -Math.cos(c.h), rx = Math.cos(c.h), rz = Math.sin(c.h);
  const half = s.world.vehicle.width / 2 - 0.12;
  const wheels: [number, number][] = [[t.cgToFront, -half], [t.cgToFront, half], [-t.cgToRear, -half], [-t.cgToRear, half]];
  let up = 0;
  wheels.forEach(([ahead, side], i) => {
    const off = !ground.drivable([c.x + fx * ahead + rx * side, c.z + fz * ahead + rz * side]);
    if (off !== k.off[i]) {
      // The wheel met the curb face (going up) or dropped off it (coming down).
      k.off[i] = off;
      k.hits++;
      const speed = Math.min(1, Math.abs(c.v) / 3);
      c.v *= 1 - t.curbHitLoss * speed;
      k.pitch += (ahead > 0 ? 1 : -1) * (off ? 1 : -0.6) * t.curbJoltDeg * DEG * (0.4 + 0.6 * speed);
      k.roll += (side > 0 ? -1 : 1) * (off ? 1 : -0.6) * t.curbJoltDeg * DEG * (0.4 + 0.6 * speed);
    }
    if (off) up++;
  });
  if (up > 0) {
    // Tyres on grass and a curb under the sill: steady drag while any wheel is up.
    const drag = t.curbDrag * (up / 4) * dt;
    c.v = Math.abs(c.v) <= drag ? 0 : c.v - Math.sign(c.v) * drag;
    k.clearT = 0;
    if (!k.marked) { k.marked = true; record(s, 'lane.curb', 'Curb'); }
  } else {
    k.clearT += dt;
    if (k.clearT > CLEAR_TIME) k.marked = false;
  }
  k.scrape = up > 0 && Math.abs(c.v) > 0.3;
  // The jolt dies away; the body sits higher by its share of the wheels that are up.
  const decay = Math.exp(-dt * t.curbJoltDecay);
  k.pitch *= decay;
  k.roll *= decay;
  k.lift += ((up / 4) * ground.curbHeight - k.lift) * Math.min(1, dt * 12);
}
