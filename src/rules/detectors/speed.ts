import { MS_TO_KMH } from '../../sim/math';
import type { SimState, Tick } from '../../sim/types';
import { record, sectionAt } from '../scoring';
import type { RuleId } from '../types';

const TOLERANCE_KMH = 3;        // an episode starts above limit + this
const CLEAR_KMH = 1;            // and ends at or below limit + this
const MIN_EPISODE_S = 0.8;      // shorter blips are not marked
const MAJOR_OVER_KMH = 10;
const EXCESSIVE_OVER_KMH = 30;  // automatic fail

/** Close the speeding episode in progress and mark it if it lasted long enough. */
export function closeSpeedEpisode(s: SimState): void {
  const sp = s.sp;
  if (!sp.active) return;
  sp.active = false;
  if (sp.time > MIN_EPISODE_S) {
    const school = sp.limit === s.world.schoolZone.limitKmh;
    const big = sp.peak > MAJOR_OVER_KMH;
    const ruleId: RuleId = school
      ? (big ? 'speed.schoolMajor' : 'speed.schoolMinor')
      : (big ? 'speed.major' : 'speed.minor');
    record(s, ruleId, sp.where, { kmh: Math.round(sp.limit + sp.peak), limit: sp.limit });
  }
}

export function currentLimitKmh(s: SimState): number {
  const zone = s.world.schoolZone;
  const c = s.car;
  const inSchoolZone = Math.abs(c.x) < zone.halfWidth && c.z < zone.startZ && c.z > zone.endZ;
  return inSchoolZone ? zone.limitKmh : s.world.speedLimitKmh;
}

export function detectSpeed(s: SimState, tick: Tick): void {
  const limit = currentLimitKmh(s);
  s.limit = limit;
  const kmh = tick.speed * MS_TO_KMH;
  const over = kmh - limit;
  const sp = s.sp;
  if (sp.active && sp.limit !== limit) closeSpeedEpisode(s);
  if (over > TOLERANCE_KMH) {
    if (!sp.active) {
      sp.active = true;
      sp.limit = limit;
      sp.peak = 0;
      sp.time = 0;
      sp.where = sectionAt(s);
    }
    sp.peak = Math.max(sp.peak, over);
    sp.time += tick.dt;
    if (over >= EXCESSIVE_OVER_KMH) record(s, 'speed.excessive', undefined, { kmh: Math.round(kmh), limit });
  } else if (sp.active && over <= CLEAR_KMH) {
    closeSpeedEpisode(s);
  }
}
