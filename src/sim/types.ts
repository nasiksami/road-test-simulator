import type { Tuning } from '../config/tuning';
import type { RuleDef, RuleDetail, RuleId, RulePack } from '../rules/types';
import type { Grid } from '../world/types';
import type { ParkedCar } from '../world/parking';
import type { Rng } from './rng';

/** Player controls for one tick. Analogue values are clamped by the vehicle model. */
export interface Input {
  /** 0 to 1 */
  throttle: number;
  /** 0 to 1 */
  brake: number;
  /** -1 (full left) to 1 (full right) */
  steer: number;
  /** Driver's head turn from straight ahead, radians, positive = right. Checks are read from this. */
  headYaw: number;
  /** Driver's head tip from the normal gaze, radians, positive = up. */
  headPitch: number;
}

export const NO_INPUT: Readonly<Input> = { throttle: 0, brake: 0, steer: 0, headYaw: 0, headPitch: 0 };

export type MirrorId = 'rear' | 'left' | 'right';
export type CheckKind = 'shoulderLeft' | 'shoulderRight' | 'mirrorRear' | 'mirrorLeft' | 'mirrorRight';
/** One completed check: recorded once, when it has been held long enough. Mirror checks are not scored yet. */
export interface Check {
  kind: CheckKind;
  /** Sim time in seconds. */
  t: number;
}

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

/** What an AI car is doing, for the F1 overlay: free on the road, following a car (or the player), slowing for a stop
    line, crosswalk or a gap it is waiting for, standing at one, or going round a corner. */
export type AiState = 'cruising' | 'following' | 'stopping' | 'holding' | 'turning';

/** An AI car driving the lane graph (R6 stage (c1), src/sim/traffic.ts). */
export interface AiCar {
  id: number;
  /** Colour index for the renderer. */
  hue: number;
  /** Size of its model (the renderer picks the model from the id the same way). */
  length: number;
  width: number;
  /** Lane-graph edge ids from where it came in to where it leaves, the leg it is on and how far along it (m). */
  route: number[];
  leg: number;
  s: number;
  x: number;
  z: number;
  /** Heading, radians: 0 = north, clockwise. */
  h: number;
  /** Speed along the path, m/s (never negative), and its acceleration, m/s². */
  v: number;
  a: number;
  /** Front-wheel angle (radians, positive right) and sideways acceleration (m/s², positive right), from the path. */
  steer: number;
  ay: number;
  /** This driver's own habits, seeded: share of the limit it drives at, following gap (s), reaction (s), shortest
      full stop (s). */
  vFactor: number;
  headway: number;
  reaction: number;
  stopWait: number;
  state: AiState;
  braking: boolean;
  signal: -1 | 0 | 1;
  /** The stop line this car has made its full stop at (entry node id, -1 none), seconds stood at it, and the sim time
      it came to rest there (first stopped goes first). */
  stopNode: number;
  stopT: number;
  arrivedT: number;
  /** The turning path through an intersection this car has taken (edge id, -1 none): from then on it has the box. */
  committed: number;
  /** Seconds it has wanted to move off from a standstill (its reaction runs out first). */
  goT: number;
  /** Seconds standing still (stuck watchdog). */
  stillT: number;
  /** True once the player has been marked for making this car brake hard. */
  penalized: boolean;
}

/** Running totals of the traffic, for the tests and the F1 panel. */
export interface AiStats {
  spawned: number;
  /** Reached the end of their route and left the town. */
  arrived: number;
  /** Taken away by the stuck watchdog. */
  stuck: number;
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
  readonly world: Grid;
  /** Cars parked at the curb (from the world's parking plan). Solid: driving into one is an automatic fail. */
  readonly parked: readonly ParkedCar[];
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
  /** The driver's head on the last tick (radians, as in Input). The cockpit camera points this way. */
  headYaw: number;
  headPitch: number;
  /** -1 head turned far enough left for a shoulder check, 1 right, 0 neither */
  look: -1 | 0 | 1;
  holdL: number;
  holdR: number;
  /** Sim time of the last tick a shoulder check was being held long enough. */
  lastLookL: number;
  lastLookR: number;
  /** The mirror the driver is looking at, if any, and for how long. */
  gaze: MirrorId | null;
  gazeHold: number;
  /** Sim time each mirror was last checked. */
  lastMirror: Record<MirrorId, number>;
  /** Every completed check, in order. */
  checks: Check[];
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
  /** The traffic's own random stream, so traffic and the pedestrian do not shift each other's draws. */
  aiRng: Rng;
  /** How many cars the town keeps (fixed for the test, from the preset when it began). */
  aiTarget: number;
  /** Seconds until the next try at bringing a car in. */
  aiSpawnT: number;
  aiStats: AiStats;
  /** The stop line the player is standing at (entry node id) and since when, so an AI car that stopped later lets
      them go first. Null when the player is not at one. */
  aiPlayerStop: { node: number; t: number } | null;
  /** The intersection box the player's car was in last tick (id), or null: entering one is checked against the AI
      cars already in it. */
  aiPlayerBox: string | null;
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
