import type { Car, Direction, Pedestrian, SimState, Tick } from './types';

const PLAN_DISTANCE = 50;     // m before the stop line at which the pedestrian is decided
const APPEAR_CHANCE = 0.8;
const EASTBOUND_CHANCE = 0.6;
const START_BEYOND_CURB = 1.2; // m past the curb face: waiting at the corner ramp
const WALK_SPEED = 1.35;      // m/s
const MAX_WAIT = 2.2;         // s
const GONE_BEYOND_CURB = 1.5;  // m past the far curb: off the road and removed

/** True if the point is inside a box around the car: mf metres fore/aft, ms metres to each side. */
export function nearCar(c: Car, tick: Tick, px: number, pz: number, mf: number, ms: number): boolean {
  const rX = Math.cos(c.h), rZ = Math.sin(c.h);
  const dx = px - c.x, dz = pz - c.z;
  return Math.abs(dx * tick.fX + dz * tick.fZ) < mf && Math.abs(dx * rX + dz * rZ) < ms;
}

/** Decide once, as the player approaches, whether a pedestrian will cross and from which side. */
export function planPedestrian(s: SimState, tick: Tick): void {
  if (s.pedPlanned || !tick.northbound || tick.fz >= s.world.stopLineZ + PLAN_DISTANCE) return;
  s.pedPlanned = true;
  const rng = s.rng;
  if (rng() < APPEAR_CHANCE) {
    const dir: Direction = rng() < EASTBOUND_CHANCE ? 1 : -1;
    const cw = s.world.crosswalk;
    s.ped = { x: -(s.world.road.halfWidth + START_BEYOND_CURB) * dir, z: (cw.nearZ + cw.farZ) / 2, dir, v: WALK_SPEED, wait: rng() * MAX_WAIT, moving: false };
  }
}

/** Walk the pedestrian across. They wait rather than step into the side of the car. */
export function stepPedestrian(s: SimState, p: Pedestrian, tick: Tick): void {
  p.moving = false;
  if (p.wait > 0) p.wait -= tick.dt;
  else if (!nearCar(s.car, tick, p.x + p.dir * 0.9, p.z, 2.6, 1.3)) {
    p.x += p.dir * p.v * tick.dt;
    p.moving = true;
  }
}

/** Remove the pedestrian once they are well clear on the far side. */
export function retirePedestrian(s: SimState): void {
  const p = s.ped;
  if (p && Math.abs(p.x) > s.world.road.halfWidth + GONE_BEYOND_CURB && p.x * p.dir > 0) s.ped = null;
}
