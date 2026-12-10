import { detectLanePosition } from '../rules/detectors/lanePosition';
import { stepCurb } from './curb';
import { detectPedestrianStrike, detectPedestrianYield } from '../rules/detectors/pedestrian';
import { detectMissedPullOver, detectPullOver, hasMissedPullOver, hasPulledOver } from '../rules/detectors/pullOver';
import { detectPullOut } from '../rules/detectors/pullOut';
import { detectSpeed } from '../rules/detectors/speed';
import { detectStopSign } from '../rules/detectors/stopSign';
import { detectTrafficConflicts } from '../rules/detectors/traffic';
import { detectParkedCollision } from '../rules/detectors/parked';
import { wrapAngle } from './math';
import { updateHeadChecks } from './checks';
import { planPedestrian, retirePedestrian, stepPedestrian } from './pedestrian';
import { endSim } from './state';
import { stopAtSolids } from './solids';
import { boundaryDistance } from './boundary';
import { stepTraffic } from './traffic';
import { FRONT_OFFSET, stepVehicle } from './vehicle';
import type { Input, SimState, Tick } from './types';

/** The simulation always advances in steps of this size. */
export const FIXED_DT = 1 / 60;

const TIME_LIMIT_S = 420;
const OFF_ROUTE_X = 45;            // turned onto the cross street and kept going
const OFF_ROUTE_BACK_MARGIN = 3;   // reversed to the south end of the road

/** Cancel the signal after a completed turn, or once clear of the curb after pulling out. */
function selfCancelSignal(s: SimState): void {
  if (s.signal === 0) return;
  const c = s.car;
  const turned = Math.abs(wrapAngle(c.h - s.sigHeading)) > 0.9 && Math.abs(c.steer) < 0.15;
  const pulledOut = s.signal === -1 && c.z > s.world.start.pullOutZoneMinZ && s.odo - s.sigOdo > 22;
  if (turned || pulledOut) s.signal = 0;
}

/** Advance the test by one tick. The order of the stages is part of the replay contract:
    an automatic fail ends the tick at once, exactly as the Phase 0 prototype did. */
export function step(s: SimState, inp: Input, dt: number = FIXED_DT): void {
  if (s.phase !== 'driving') return;
  s.t += dt;
  const c = s.car;

  updateHeadChecks(s, inp, dt);
  s.brake = Math.max(0, Math.min(1, inp.brake || 0));
  const before = { x: c.x, z: c.z, h: c.h };
  s.odo += stepVehicle(c, inp, s.tuning.vehicle, dt);
  // Buildings, poles, signs, trees, fences, parked cars and traffic are solid: the car stops at them.
  stopAtSolids(s, before, dt);
  if (s.autoFail && !s.free) return endSim(s, 'failed');
  if (s.free) {
    // The signal cancels after a turn and the curbs are felt and marked; nothing else happens on a free drive.
    if (s.signal !== 0 && Math.abs(wrapAngle(c.h - s.sigHeading)) > 0.9 && Math.abs(c.steer) < 0.15) s.signal = 0;
    if (s.ground) stepCurb(s, s.ground, dt);
    if (s.boundary) s.edgeDistance = boundaryDistance(s.boundary, c.x, c.z);
    // A street world with traffic (R8 stage (e)): the cars drive, and the player is marked for right of way and for
    // hitting one. The drive goes on whatever happens: the examiner and the end of the test come in stage (g).
    if (s.streetTraffic) detectTrafficConflicts(s, stepTraffic(s, { dt, speed: Math.abs(c.v), fX: Math.sin(c.h), fZ: -Math.cos(c.h), fz: 0, prevFz: 0, northbound: false }));
    return;
  }

  const fX = Math.sin(c.h), fZ = -Math.cos(c.h);
  const fz = c.z + FRONT_OFFSET * fZ;
  const tick: Tick = {
    dt,
    speed: Math.abs(c.v),
    fX,
    fZ,
    fz,
    prevFz: s.prevFz,
    northbound: Math.cos(c.h) > 0.5 && Math.abs(c.x) < s.world.road.halfWidth,
  };
  s.prevFz = fz;

  selfCancelSignal(s);
  detectPullOut(s, tick);

  detectSpeed(s, tick);
  if (s.autoFail) return endSim(s, 'failed');

  detectStopSign(s, tick);
  if (s.autoFail) return endSim(s, 'failed');

  planPedestrian(s, tick);
  if (s.ped) {
    stepPedestrian(s, s.ped, tick);
    detectPedestrianStrike(s, tick);
    if (s.autoFail) return endSim(s, 'failed');
    retirePedestrian(s);
  }
  detectPedestrianYield(s, tick);

  detectTrafficConflicts(s, stepTraffic(s, tick));
  if (s.autoFail) return endSim(s, 'failed');

  detectParkedCollision(s);
  if (s.autoFail) return endSim(s, 'failed');

  detectLanePosition(s, tick);
  if (s.autoFail) return endSim(s, 'failed');

  if (Math.abs(c.x) > OFF_ROUTE_X || c.z > s.world.road.legLength - OFF_ROUTE_BACK_MARGIN) return endSim(s, 'offroute');
  if (hasMissedPullOver(s)) {
    detectMissedPullOver(s);
    return endSim(s, 'finished');
  }
  if (hasPulledOver(s, tick)) {
    detectPullOver(s);
    return endSim(s, 'finished');
  }
  if (s.t > TIME_LIMIT_S) return endSim(s, 'ended');
}
