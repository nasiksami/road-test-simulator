/* A rule pack is data. Detectors emit rule ids; the pack decides what each one costs.
   Adding a province means adding a pack file, not new control flow. */

export const RULE_IDS = [
  'pullOut.noSignal',
  'pullOut.noShoulderCheck',
  'stop.rolling',
  'stop.pastLine',
  'stop.ranSign',
  'yield.pedestrian',
  'yield.crossTraffic',
  'speed.minor',
  'speed.major',
  'speed.schoolMinor',
  'speed.schoolMajor',
  'speed.excessive',
  'lane.wrongSide',
  'lane.curb',
  'lane.leftRoadway',
  'collision.pedestrian',
  'collision.vehicle',
  'collision.parked',
  'collision.object',
  'pullOver.noSignal',
  'pullOver.noShoulderCheck',
  'pullOver.farFromCurb',
  'pullOver.angle',
  'pullOver.missed',
] as const;

export type RuleId = (typeof RULE_IDS)[number];

export interface RuleDef {
  id: RuleId;
  /** Score sheet text. `{name}` placeholders are filled from the detail a detector supplies. */
  label: string;
  /** Demerit points. Ignored when autoFail is true. */
  points: number;
  autoFail: boolean;
  province: string;
}

export interface RulePack {
  province: string;
  name: string;
  /** The test is passed with this many points or fewer. */
  passMax: number;
  /** True while the point values have not been checked against the real score sheet. */
  placeholder: boolean;
  rules: RuleDef[];
}

/** Numbers a detector attaches to an event, used to fill label placeholders. */
export type RuleDetail = Record<string, number>;
