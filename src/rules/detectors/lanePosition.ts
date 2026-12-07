import type { SimState, Tick } from '../../sim/types';
import { townCurbClearance } from '../../world/grid';
import { record } from '../scoring';

const OFF_ROAD_MARGIN = -3;     // m past the curb face: automatic fail
const CURB_MARGIN = 0.65;       // m from the curb face to the car's centre: wheels are on the curb
const CURB_TIME = 0.25;         // s
const BOX_MARGIN = 2;           // m beyond the cross street's curbs: inside this box there is no "wrong side"
const WRONG_SIDE_OFFSET = 0.35; // m past the centre line
const WRONG_SIDE_TIME = 0.8;    // s

/** Curb strikes, driving on the wrong side of the centre line, and leaving the roadway. */
export function detectLanePosition(s: SimState, tick: Tick): void {
  const c = s.car;
  const half = s.world.road.halfWidth;
  const mNS = half - Math.abs(c.x);   // which road the car is on, for the wrong-side check
  const mEW = half - Math.abs(c.z);
  // Distance to the curb itself, corners included: the same curb line the road mesh is built along.
  const margin = townCurbClearance(s.world, c.x, c.z);

  if (margin < OFF_ROAD_MARGIN) {
    record(s, 'lane.leftRoadway');
    return;
  }

  if (margin < CURB_MARGIN) {
    s.curbT += tick.dt;
    if (s.curbT > CURB_TIME && !s.curbDone) {
      s.curbDone = true;
      record(s, 'lane.curb');
    }
  } else {
    s.curbT = 0;
    s.curbDone = false;
  }

  const box = half + BOX_MARGIN;
  const inBox = Math.abs(c.x) < box && Math.abs(c.z) < box;
  let wrongNow = false;
  if (!inBox) {
    const cosH = Math.cos(c.h), sinH = Math.sin(c.h);
    if (mNS >= mEW) {
      if (Math.abs(cosH) > 0.7) wrongNow = c.x * (cosH > 0 ? 1 : -1) < -WRONG_SIDE_OFFSET;
    } else {
      if (Math.abs(sinH) > 0.7) wrongNow = c.z * (sinH > 0 ? 1 : -1) < -WRONG_SIDE_OFFSET;
    }
  }
  if (wrongNow) {
    s.wrongT += tick.dt;
    if (s.wrongT > WRONG_SIDE_TIME && !s.wrongDone) {
      s.wrongDone = true;
      record(s, 'lane.wrongSide');
    }
  } else {
    s.wrongT = 0;
    s.wrongDone = false;
  }
}
