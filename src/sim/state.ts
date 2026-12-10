import { closeSpeedEpisode } from '../rules/detectors/speed';
import { newCurbState, type Ground } from './curb';
import { isPass, makeRuleBook } from '../rules/scoring';
import { defaultTuning, type Tuning } from '../config/tuning';
import type { RulePack } from '../rules/types';
import type { Grid } from '../world/types';
import { townParkedCars } from '../world/parking';
import { makeRng } from './rng';
import type { SolidIndex } from './solids';
import type { Boundary } from './boundary';
import { townSolids } from '../world/solids';
import { fillTraffic, trafficTarget } from './traffic';
import { trafficMapFor, type TrafficMap } from './trafficMap';
import { FRONT_OFFSET, newCar } from './vehicle';
import type { Outcome, SimState } from './types';

export interface SimOptions {
  seed: number;
  world: Grid;
  rules: RulePack;
  /** Defaults to the starting values in src/config/tuning.ts. */
  tuning?: Tuning;
  /** Cars the town keeps. Defaults to the count for the quality preset in `tuning` (Traffic AI section). */
  trafficCars?: number;
  /** A free drive from this pose: the car and its controls only. No traffic, no pedestrian, no rules, no end
      (R8 stage (c): driving the real map before its traffic and examiner exist). */
  free?: { x: number; z: number; heading: number; ground?: Ground;
    /** The street world's lanes (R8 stage (e)): with them the free drive has traffic around the player, and the
        player is marked for right of way and for hitting a car. */
    traffic?: TrafficMap;
    /** The street world's fixed solid things (buildings, poles, trees, parked cars): the car stops at them. */
    solids?: SolidIndex;
    /** The edge of the test area: the car cannot pass it. */
    boundary?: Boundary };
}

/** The traffic's random stream is the seed's own, mixed so it never runs in step with the main stream. */
const TRAFFIC_SEED_MIX = 0x9e3779b9;

/** A drive is fully determined by these options plus the input log. */
export function createSim({ seed, world, rules, tuning = defaultTuning(), trafficCars, free }: SimOptions): SimState {
  const rng = makeRng(seed);
  const parked = free ? [] : townParkedCars(world);
  const start = free ?? world.start;
  const s: SimState = {
    world,
    map: free?.traffic ?? trafficMapFor(world),
    streetTraffic: free?.traffic !== undefined,
    free: free !== undefined,
    parked,
    spacesTaken: new Set(parked.map((p) => p.space!)),
    rules: makeRuleBook(rules),
    tuning,
    seed,
    rng,
    t: 0,
    phase: 'ready',
    outcome: null,
    passed: false,
    autoFail: null,
    points: 0,
    events: [],
    limit: world.speedLimitKmh,
    // The test starts parked at the curb with the engine running.
    car: { ...newCar(start.x, start.z, start.heading), park: true },
    brake: 0,
    signal: 0,
    sigT: 0,
    lowBeam: false,
    sigHeading: 0,
    sigOdo: 0,
    odo: 0,
    headYaw: 0,
    headPitch: 0,
    look: 0,
    holdL: 0,
    holdR: 0,
    lastLookL: -99,
    lastLookR: -99,
    gaze: null,
    gazeHold: 0,
    lastMirror: { rear: -99, left: -99, right: -99 },
    checks: [],
    moved: false,
    prevFz: world.start.z - FRONT_OFFSET,
    stop: { state: 'approach', stopped: false, minV: Infinity },
    sp: { active: false, limit: world.speedLimitKmh, peak: 0, time: 0, where: '' },
    wrongT: 0,
    wrongDone: false,
    curbT: 0,
    curbDone: false,
    ground: free?.ground ?? null,
    curb: newCurbState(),
    ai: [],
    aiId: 0,
    aiRng: makeRng((seed ^ TRAFFIC_SEED_MIX) >>> 0),
    aiTarget: free && !free.traffic ? 0 : trafficCars ?? trafficTarget(tuning.traffic, tuning.quality.preset),
    aiSpawnT: 0,
    aiStats: { spawned: 0, arrived: 0, stuck: 0, parkedIn: 0, pulledOut: 0, retired: 0, laneChanges: 0, laneChangesDropped: 0 },
    aiPullOutT: 20,
    aiBunch: null,
    aiPlayerStop: null,
    aiPlayerBox: null,
    aiPlayerEntry: null,
    aiTouching: false,
    solids: free ? free.solids ?? null : townSolids(world),
    boundary: free?.boundary ?? null,
    edgeDistance: Infinity,
    contactT: 0,
    scrapeV: 0,
    hitN: 0,
    hitV: 0,
    aiPlayerStill: 0,
    ped: null,
    pedPlanned: false,
  };
  fillTraffic(s);
  return s;
}

export function startSim(s: SimState): void {
  if (s.phase === 'ready') s.phase = 'driving';
}

/** End the test. Closes any speeding episode in progress, then decides pass or fail. */
export function endSim(s: SimState, outcome: Outcome): void {
  if (s.phase === 'done') return;
  closeSpeedEpisode(s);
  s.phase = 'done';
  s.outcome = outcome;
  s.passed = isPass(s);
}

/** Toggle a turn signal: pressing the active side again cancels it. */
export function setSignal(s: SimState, dir: -1 | 1): void {
  if (s.phase !== 'driving') return;
  s.signal = s.signal === dir ? 0 : dir;
  s.sigHeading = s.car.h;
  s.sigOdo = s.odo;
  s.sigT = s.t;
}

/** The headlight switch: low beam on or off. */
export function toggleLowBeam(s: SimState): void {
  if (s.phase !== 'driving') return;
  s.lowBeam = !s.lowBeam;
}

const SELECTOR_MAX_SPEED = 0.3;   // m/s, the selector only moves when nearly stopped
const PARK_BRAKE_MIN = 0.1;       // brake pedal needed to leave Park

/** The gear key: Park to Drive (brake must be held), then back and forth between Drive and Reverse.
    Returns false if the selector did not move. */
export function toggleGear(s: SimState): boolean {
  if (s.phase !== 'driving') return false;
  const c = s.car;
  if (Math.abs(c.v) >= SELECTOR_MAX_SPEED) return false;
  if (c.park) {
    if (s.brake < PARK_BRAKE_MIN) return false;
    c.park = false;
    c.gear = 1;
  } else {
    c.gear = c.gear === 1 ? -1 : 1;
  }
  c.gearNum = 1;
  return true;
}
