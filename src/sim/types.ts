import type { Tuning } from '../config/tuning';
import type { CurbState, Ground } from './curb';
import type { RuleDef, RuleDetail, RuleId, RulePack } from '../rules/types';
import type { Grid } from '../world/types';
import type { ParkedCar } from '../world/parking';
import type { Rng } from './rng';
import type { TrafficMap } from './trafficMap';
import type { SolidIndex } from './solids';
import type { Boundary } from './boundary';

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
    line, crosswalk or a gap it is waiting for, standing at one, going round a corner, or parked at the curb. */
export type AiState = 'cruising' | 'following' | 'stopping' | 'holding' | 'turning' | 'parked';

/** A driver's one small habit (R6 stage (c2)), from the difficulty's mistake rate. None of them may cause a crash. */
export type AiMistake = 'none' | 'lateSignal' | 'noSignal' | 'speeding' | 'rollingStop' | 'pastLine' | 'hesitant';

/** Driving the lanes; parked at the curb (standing still, solid, not counted in the town's car count); or about to
    pull out of a space (signalling, waiting for a gap in the lane). */
export type AiMode = 'drive' | 'parked' | 'leaving';

/** A lane change in hand (R8 stage (e)): the car is on its route's lane edge in name, but still stands in lane `from`
    and is moving (or about to move) into the lane beside it, `to`. It signals for `sigT` seconds, then looks for
    its gap; once `moving` it crosses over `len` metres of travel, `done` of them so far. */
export interface LaneShift { from: number; to: number; moving: boolean; sigT: number; len: number; done: number;
  /** Made to pull round the player's car standing in the lane (not for the route). */
  pass?: boolean }

/** An AI car driving the lane graph (R6 stage (c1), src/sim/traffic.ts). */
export interface AiCar {
  id: number;
  /** Colour index for the renderer, or the exact paint of a car that was parked before it pulled out. */
  hue: number;
  paint: string | null;
  /** Its model (index into the world's `trafficPlan.cars`) and that model's size. */
  model: number;
  length: number;
  width: number;
  mode: AiMode;
  /** Seconds in this mode (a leaving car signals a while before it looks for a gap). */
  modeT: number;
  /** The parking space it stands in or is heading for (`townParkingSpaces` index), or -1. */
  space: number;
  /** Lane-graph edge ids from where it came in to where it leaves, the leg it is on and how far along it (m). */
  route: number[];
  leg: number;
  s: number;
  /** Lane changes planned along the route: on reaching leg k the car is in lane edge `changeAt.get(k)` and must move
      over to `route[k]`. And the one in hand. */
  changeAt: Map<number, number>;
  shift: LaneShift | null;
  /** Seconds held, standing, at the line of an intersection with no stop sign (it breaks a stand-off by this). */
  heldT: number;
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
  /** Gap (s) this driver accepts to cross or turn in front of traffic, and how long it waits at an all-way stand-off
      before it breaks it. */
  gap: number;
  patience: number;
  mistake: AiMistake;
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
  /** True once the player has been marked for not yielding to this car. */
  penalized: boolean;
  /** Street worlds: it found no way on but out of the map, and is taken away once out of sight. */
  leaving?: boolean;
}

/** Running totals of the traffic, for the tests and the F1 panel. */
export interface AiStats {
  spawned: number;
  /** Reached the end of their route and left the town. */
  arrived: number;
  /** Taken away by the stuck watchdog. */
  stuck: number;
  /** Parking moves: cars that parked at a free space, and parked cars that pulled out. */
  parkedIn: number;
  pulledOut: number;
  /** Street worlds: taken away far from the player and out of sight; lane changes made, and given up for want of a gap. */
  retired: number;
  laneChanges: number;
  laneChangesDropped: number;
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
  /** The lanes the traffic drives: the practice town's, or a street world's (R8 stage (e)). */
  readonly map: TrafficMap;
  /** True on a street world with traffic: cars come and go around the player (streetTraffic.ts). */
  readonly streetTraffic: boolean;
  /** A free drive: only the car moves; traffic, the pedestrian, the rules and the end of the test are all off. */
  readonly free: boolean;
  /** Cars parked at the curb from the start (the world's parking plan), less any that have pulled out since (R6 stage
      (c2): such a car becomes an AI car). Solid: driving into one is an automatic fail. */
  parked: ParkedCar[];
  /** Parking spaces taken now (`townParkingSpaces` indices): by a parked car, an AI car parked or parking there. */
  spacesTaken: Set<number>;
  /** Seconds until a parked car next tries to pull out. */
  aiPullOutT: number;
  /** Cars still to come in behind the last one at a town edge (a bunch): the source node (on a street world, the
      spawn point) and how many. */
  aiBunch: { source: number; count: number } | null;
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
  /** The real map's ground under a free drive (null on the practice town), and what the curbs are doing to the car. */
  readonly ground: Ground | null;
  curb: CurbState;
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
  /** The entry the player last drove up to (node id), so their way through a box is known while they are in it. */
  aiPlayerEntry: number | null;
  /** The player's car is touching a traffic car (a free drive goes on after a collision: it is marked once). */
  aiTouching: boolean;
  /** The edge of the test area (src/sim/boundary.ts), or null where the world has none. */
  boundary: Boundary | null;
  /** Metres from the car to that edge; `Infinity` when it is far off or there is none. */
  edgeDistance: number;
  /** The fixed solid things the car stops at (src/sim/solids.ts), or null for none. */
  solids: SolidIndex | null;
  /** Seconds left of the current contact with something solid: a new collision is marked only after it runs out. */
  contactT: number;
  /** Speed (m/s) the car is scraping along something solid at this tick; 0 when it is not. For sound. */
  scrapeV: number;
  /** Hits so far (each new contact, scrape or stop), and the speed (m/s) of the last. For sound. */
  hitN: number;
  hitV: number;
  /** Seconds the player's car has stood still (a car in the lane behind it pulls round one that has stopped for good). */
  aiPlayerStill: number;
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
