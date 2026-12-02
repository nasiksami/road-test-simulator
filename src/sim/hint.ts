import { FRONT_OFFSET } from './vehicle';
import type { SimState } from './types';

/** What the examiner would be saying right now. The UI owns the wording. */
export type HintId = 'selectDrive' | 'pullOut' | 'stopAhead' | 'driveNorth' | 'schoolAhead' | 'schoolZone' | 'pullOver';

const STOP_HINT_DISTANCE = 62.5;   // m before the stop line
const SCHOOL_HINT_LEAD = 8;        // m past the zone start before the wording changes

export function currentHint(s: SimState): HintId {
  const w = s.world;
  const c = s.car;
  const fz = c.z - FRONT_OFFSET;
  if (c.park) return 'selectDrive';
  if (!s.moved) return 'pullOut';
  if (s.stop.state !== 'done' && fz > w.stopLineZ && fz < w.stopLineZ + STOP_HINT_DISTANCE) return 'stopAhead';
  if (s.stop.state !== 'done') return 'driveNorth';
  if (c.z > w.schoolZone.startZ + SCHOOL_HINT_LEAD) return 'schoolAhead';
  if (c.z > w.schoolZone.endZ) return 'schoolZone';
  return 'pullOver';
}
