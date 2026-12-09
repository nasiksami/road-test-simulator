import type { RuleDef, RuleId, RulePack } from '../types';

/* Saskatchewan rule pack.
   EVERY POINT VALUE AND THE PASS THRESHOLD HERE ARE PLACEHOLDERS carried over from the Phase 0
   prototype. They stay placeholders until docs/STATUS.md says the SGI score sheet is confirmed.
   Labels are our own wording, not text from any handbook. */

const PROVINCE = 'SK';
const SPEEDING = 'Speeding: reached {kmh} km/h in a {limit} km/h zone';

const points = (id: RuleId, pts: number, label: string): RuleDef =>
  ({ id, label, points: pts, autoFail: false, province: PROVINCE });
const autoFail = (id: RuleId, label: string): RuleDef =>
  ({ id, label, points: 0, autoFail: true, province: PROVINCE });

export const saskatchewan: RulePack = {
  province: PROVINCE,
  name: 'Saskatchewan (placeholder values)',
  passMax: 9,
  placeholder: true,
  rules: [
    points('pullOut.noSignal', 1, 'No left signal before pulling out'),
    points('pullOut.noShoulderCheck', 2, 'No left shoulder check before pulling out'),
    points('stop.rolling', 4, 'Rolling stop at the stop sign'),
    points('stop.pastLine', 2, 'Stopped past the stop line'),
    autoFail('stop.ranSign', 'Drove through the stop sign without stopping'),
    points('yield.pedestrian', 5, 'Did not yield to a pedestrian in the crosswalk'),
    points('yield.crossTraffic', 5, 'Did not yield the right of way to another driver'),
    points('speed.minor', 2, SPEEDING),
    points('speed.major', 4, SPEEDING),
    points('speed.schoolMinor', 3, SPEEDING),
    points('speed.schoolMajor', 5, SPEEDING),
    autoFail('speed.excessive', 'Excessive speed: {kmh} km/h in a {limit} km/h zone'),
    points('lane.wrongSide', 4, 'Drove on the wrong side of the road'),
    points('lane.curb', 3, 'Wheels over the curb'),
    autoFail('lane.leftRoadway', 'Left the roadway'),
    autoFail('collision.pedestrian', 'Struck a pedestrian in the crosswalk'),
    autoFail('collision.vehicle', 'Collision with another vehicle'),
    autoFail('collision.parked', 'Struck a parked vehicle'),
    // Placeholder, like every value here: hitting a building, pole, sign, tree or fence.
    autoFail('collision.object', 'Struck a fixed object'),
    points('pullOver.noSignal', 1, 'No right signal before pulling over'),
    points('pullOver.noShoulderCheck', 1, 'No right shoulder check before pulling over'),
    points('pullOver.farFromCurb', 1, 'Parked too far from the curb'),
    points('pullOver.angle', 1, 'Parked at an angle to the curb'),
    points('pullOver.missed', 3, 'Did not pull over where instructed'),
  ],
};
