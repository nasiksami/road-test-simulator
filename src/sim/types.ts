import type { Tuning } from '../config/tuning';
import type { RuleDef, RuleDetail, RuleId, RulePack } from '../rules/types';
import type { World } from '../world/types';
import type { Rng } from './rng';

/** Player controls for one tick. Analogue values are clamped by the vehicle model. */
export interface Input {
  /** 0 to 1 */
  throttle: number;
  /** 0 to 1 */
  brake: number;
  /** -1 (full left) to 1 (full right) */
  steer: number;
  lookL: boolean;
  lookR: boolean;
}

export const NO_INPUT: Readonly<Input> = { throttle: 0, brake: 0, steer: 0, lookL: false, lookR: false };

export type Direction = 1 | -1;

export interface Car {
  x: number;
  z: number;
  /** Heading in radians: 0 = north, positive = clockwise. */
  h: number;
  /** Signed forward speed in m/s (negative in reverse). */
  v: number;
  /** Sideways speed in m/s, positive to the car's right. */
  vy: number;
  /** Yaw rate in rad/s, positive clockwise (turning right). */
  r: number;
  /** Steering position as a fraction of full lock, -1 to 1. */
  steer: number;
  /** Road-wheel angle in radians, positive right. */
  steerAngle: number;
  /** 1 = drive, -1 = reverse */
  gear: Direction;
  /** True while the selector is in Park: the engine runs but the car is held and does not creep. */
  park: boolean;
  /** Current forward gear, 1 to 4. */
  gearNum: number;
  rpm: number;
  /** Throttle after engine response lag, 0 to 1. */
  throttle: number;
  /** Slow-moving throttle the gearbox uses to pick shift points. */
  shiftThrottle: number;
  /** Seconds of torque cut left in the current gear change. */
  shiftCut: number;
  /** Seconds until the gearbox may change gear again. */
  shiftLock: number;
  /** Longitudinal and lateral acceleration in m/s^2 (for body motion, sound and the debug panel). */
  ax: number;
  ay: number;
}

export interface AiCar {
  id: number;
  x: number;
  z: number;
  /** 1 = eastbound, -1 = westbound */
  dir: Direction;
  v: number;
  cruise: number;
  /** Colour index for the renderer. */
  hue: number;
  braking: boolean;
  /** True once the player has been marked for making this car brake hard. */
  penalized: boolean;
}

export interface Pedestrian {
  x: number;
  z: number;
  /** 1 = walking east, -1 = walking west */
  dir: Direction;
  v: number;
  /** Seconds left before stepping off the curb. */
  wait: number;
  moving: boolean;
}

export interface SimEvent {
  ruleId: RuleId;
  label: string;
  /** Demerit points, or null for an automatic fail. */
  pts: number | null;
  where: string;
  /** Sim time in seconds. */
  t: number;
  auto: boolean;
  detail?: RuleDetail;
}

export type Phase = 'ready' | 'driving' | 'done';
export type Outcome = 'finished' | 'failed' | 'offroute' | 'ended';
export type StopState = 'approach' | 'past' | 'done';

export interface RuleBook {
  pack: RulePack;
  byId: Readonly<Record<RuleId, RuleDef>>;
}

export interface SimState {
  readonly world: World;
  readonly rules: RuleBook;
  /** Live tuning values. The debug panel may change them between ticks. */
  readonly tuning: Tuning;
  readonly seed: number;
  rng: Rng;
  /** Sim time in seconds. */
  t: number;
  phase: Phase;
  outcome: Outcome | null;
  passed: boolean;
  /** The reason text of the automatic fail, if any. */
  autoFail: string | null;
  points: number;
  events: SimEvent[];
  /** Current speed limit in km/h (display and speed detector). */
  limit: number;
  car: Car;
  /** Brake pedal position on the last tick, 0 to 1. Leaving Park needs the brake held. */
  brake: number;
  /** -1 left, 0 off, 1 right */
  signal: -1 | 0 | 1;
  /** Sim time the indicator was last switched on: its flash counts from here. */
  sigT: number;
  /** Low-beam headlights on. */
  lowBeam: boolean;
  sigHeading: number;
  sigOdo: number;
  odo: number;
  /** -1 looking left, 0 ahead, 1 looking right */
  look: -1 | 0 | 1;
  holdL: number;
  holdR: number;
  lastLookL: number;
  lastLookR: number;
  moved: boolean;
  /** z of the front bumper on the previous tick. */
  prevFz: number;
  stop: { state: StopState; stopped: boolean; minV: number };
  /** The speeding episode in progress, if any. */
  sp: { active: boolean; limit: number; peak: number; time: number; where: string };
  wrongT: number;
  wrongDone: boolean;
  curbT: number;
  curbDone: boolean;
  ai: AiCar[];
  aiId: number;
  spawnE: number;
  spawnW: number;
  ped: Pedestrian | null;
  pedPlanned: boolean;
}

/** Values derived once per tick after the vehicle has moved, shared by the detectors. */
export interface Tick {
  dt: number;
  /** Absolute speed, m/s. */
  speed: number;
  /** Unit forward vector. */
  fX: number;
  fZ: number;
  /** z of the front bumper now and on the previous tick. */
  fz: number;
  prevFz: number;
  /** Heading roughly north and on the north-south road. */
  northbound: boolean;
}
