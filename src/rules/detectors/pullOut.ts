import type { SimState, Tick } from '../../sim/types';
import { record } from '../scoring';

const MOVING_SPEED = 0.5;          // m/s, the car counts as having pulled out
const SHOULDER_CHECK_WINDOW = 4;   // s, a left check must be this recent

/** Leaving the curb at the start: left signal on and a recent left shoulder check. */
export function detectPullOut(s: SimState, tick: Tick): void {
  if (s.moved || tick.speed <= MOVING_SPEED) return;
  s.moved = true;
  if (s.signal !== -1) record(s, 'pullOut.noSignal', 'Start');
  if (s.t - s.lastLookL > SHOULDER_CHECK_WINDOW) record(s, 'pullOut.noShoulderCheck', 'Start');
}
