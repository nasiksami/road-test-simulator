import type { SimState, Tick } from '../../sim/types';
import { record } from '../scoring';

const STOP_BOX_LENGTH = 6;      // m before the line in which a stop counts
const STOPPED_SPEED = 0.1;      // m/s
const ROLLING_MAX_SPEED = 2.5;  // m/s: slower than this is a rolling stop, faster is running the sign

/** Full stop before the line; otherwise stopped past it, rolling stop, or ran the sign. */
export function detectStopSign(s: SimState, tick: Tick): void {
  const ss = s.stop;
  const line = s.world.stopLineZ;
  const roadEdge = s.world.road.halfWidth;
  const { fz, speed } = tick;

  if (ss.state === 'approach' && tick.northbound) {
    if (fz > line && fz <= line + STOP_BOX_LENGTH) {
      ss.minV = Math.min(ss.minV, speed);
      if (speed < STOPPED_SPEED) ss.stopped = true;
    }
    if (fz <= line) ss.state = ss.stopped ? 'done' : 'past';
  }
  if (ss.state === 'past') {
    ss.minV = Math.min(ss.minV, speed);
    if (speed < STOPPED_SPEED && fz > roadEdge) {
      record(s, 'stop.pastLine', 'Stop sign');
      ss.state = 'done';
    } else if (fz <= roadEdge) {
      if (ss.minV <= ROLLING_MAX_SPEED) {
        record(s, 'stop.rolling', 'Stop sign');
        ss.state = 'done';
      } else {
        record(s, 'stop.ranSign');
      }
    }
  }
}
