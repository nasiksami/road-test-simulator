import type { TrafficTuning } from '../config/tuning';
import type { LaneEdge } from '../world/laneGraph';
import {
  aiAheadOfPlayer, aiMover, approachOf, edgeOf as edge, pastLine, playerBoxId, playerEntryAhead, playerInBox, playerMover, whoFirst,
  type Approach,
} from './rightOfWay';
import { BLIND_ROOM, cellKey, hiddenFrom, type SpawnPoint } from './streetTraffic';
import { pointOn, type PathPoint, type TrafficMap } from './trafficMap';
import type { AiCar, AiMistake, AiState, LaneShift, SimState, Tick } from './types';

/* Traffic AI (R6 stages (c1) and (c2)): cars drive the lane graph's street lanes, turning paths and parking stubs, in
   the simulation, at the fixed 60 Hz step, from their own seeded random stream. Nothing here reads the clock or the
   screen, so a drive replays from seed plus input log, traffic included.

   Each tick, every car first decides its acceleration from the same snapshot of the town, then all of them move:
     - Desired speed: the edge's speed (the limit, the school zone, a turn's curve speed, a parking stub's crawl) times
       the driver's own share of it, eased down ahead of a slower edge.
     - Following (IDM, the Intelligent Driver Model): a smooth acceleration that keeps `headway` seconds plus `minGap`
       metres to whatever is ahead: the car ahead on its route, anything else in its swept path (another car, a parked
       or leaving car, the player, the pedestrian), a line it must stop at, or the end of a parking space. The hardest
       wins. Acceleration changes at most `jerk` per second unless a hard stop is needed.
     - Stop signs: a full stop with the front bumper behind the line for at least the driver's `stopWait`, then it
       goes when it may.
     - Into an intersection only when it may (`mayEnter`), by the right-of-way judgement in rightOfWay.ts, which the
       examiner shares: it gives way to whoever goes first and is really there (a through car due within this driver's
       own gap, 4 to 6 s; a car or the player stopped at their line first), never takes a path a car in the box holds,
       and needs room on the far side.
     - The player breaking the right of way (the user's rules, 2026-12-07): the AI never causes a collision; a car still
       behind its line gives up its turn and brakes, up to the grip limit; a car over its line clears the box and
       brakes only at the last moment, if the player physically blocks it. The player gets the yield fault.
     - Turn signals on `signalLead` metres before a turn (or while waiting at its line), off once round; right before
       pulling into a space, left while waiting to pull out.
   Cars come in at the town's edges out of the player's sight (more of them near the player, often in bunches of 2 to
   4, so queues form), and leave at the far edge or park. Parked cars now and then pull out. Some drivers have one
   small habit (the difficulty's mistake rate), none of which can cause a crash.

   On a street world (R8 stage (e)) the same drivers also:
     - Come and go around the player: in on a plain stretch of lane between `spawnDistance` and `spawnFar` metres
       away where a building hides all of the car from the player, and out again once far off and hidden (or very
       far). Routes are made a few junctions ahead at a time and never end until the car leaves the area.
     - Change lanes on a road with several: a route may need the lane beside it for its next turn. The car signals
       for `laneChangeSignal` seconds, then moves over once the lane beside it has room ahead and nobody behind who
       would have to brake (`laneGap`), across `laneChangeTime` seconds of travel, and counts as in both lanes
       meanwhile. With no gap before the solid line it gives the turn up and carries on in its own lane.
     - Yield to the vehicle on the right where there is no sign or signal, and to everyone at a yield sign. Cars
       standing in a ring, each with one on its right, are let go lowest id first after their patience.
     - Treat a signal as an all-way stop until the lights exist (the entry's `stops` says so). */

const WHEELBASE = 2.6;
/** Swept-path check: sample spacing (m) and the clearance either side of the car's own half width (m). */
const SAMPLE_STEP = 1;
const SWEEP_MARGIN = 0.3;
/** How far ahead (s) a car looks at where the player is going, for its path. */
const PLAYER_LOOKAHEAD = 2;
/** Spawning: kept clear of other cars by this much (m); a bunch's next car comes in once the last is this far on. */
const SPAWN_CLEAR = 30;
const BUNCH_CLEAR = 13;
/** Speed under which a car counts as standing (m/s). */
const STILL = 0.05;
/** How the routes turn at an intersection (normalised over the turns the lane allows). */
const TURN_WEIGHTS = { straight: 0.4, right: 0.3, left: 0.3 } as const;
/** The renderer draws at most 32 cars; parked AI cars count. */
const POOL_MAX = 30;
/** Street worlds: routes are kept this many legs ahead of the car; a route that needs the lane beside it is this
    much less likely than one that does not; and a lane change is planned only where the dashed line runs at least
    this far (m, for each lane crossed). */
const ROUTE_AHEAD = 6;
const CHANGE_SHARE = 0.7;
const CHANGE_ROOM = 60;
/** A turn into a lane that leads only to a barrier is taken this much less often than its like. */
const BARRIER_SHARE = 0.35;
/** The same while the player is within BARRIER_NEAR metres of that barrier: never, if there is another way. */
const BARRIER_SHARE_NEAR = 0, BARRIER_NEAR = 240;
/** A car that does reach a stub stops with its centre this far into it (m): its nose short of the barrier, which
    stands 6 m or more past the intersection. */
const BARRIER_STOP = 2.5;

/** Is the player near the barrier that lane e (one with no way on) leads to? */
function barrierNear(s: SimState, map: TrafficMap, e: LaneEdge): boolean {
  const b = map.local!.barrier;
  return Math.hypot(b[e.id * 2]! - s.car.x, b[e.id * 2 + 1]! - s.car.z) < BARRIER_NEAR;
}
/** Far cars are looked at for retiring once in this many ticks each (the sight test is not free). */
const RETIRE_EVERY = 30;
/** Two cars whose paths run together: this near to level (m) at the meeting point, the lower id goes first. */
const MERGE_TIE = 0.5;
const MERGE_LEAD = 8;
/** Paths closer than this (m) are the same piece of road. */
const MERGE_NEAR = 2.2;
/** A car waiting to pull round the parked player stops this much further back (m). */
const PASS_STANDOFF = 9;
/** The player standing this long (s) in a lane, away from any stop line, is taken to have stopped for good. */
const STALLED_AFTER = 10;
/** How long (s) an AI car ready to go waits for a player who stopped first but does not move (they are waving it on). */
const PLAYER_FIRST_PATIENCE = 4;
/** A leaving car signals this long (s, plus up to 1.5 by driver) before it looks for its gap. */
const LEAVE_SIGNAL = 2.5;
/** Parking moves happen this far from the player (m): near enough to see, not under their wheels. */
const PULL_OUT_NEAR = 35, PULL_OUT_FAR = 160;
/** Kinds of small habit, drawn evenly for a driver who has one. */
const MISTAKES: readonly AiMistake[] = ['lateSignal', 'noSignal', 'speeding', 'rollingStop', 'pastLine', 'hesitant'];

export interface TrafficReport {
  /** AI cars that braked this tick because the player was in their path, with the deceleration needed. */
  brakedForPlayer: { car: AiCar; decel: number }[];
  /** AI cars the player drove into the box ahead of, which had the right of way (or the box) this tick. */
  failedToYield: AiCar[];
  /** True if an AI car moving (or stopped in traffic) and the player collided. */
  collided: boolean;
  /** True if the player drove into an AI car parked (or about to pull out) at the curb. */
  collidedParked: boolean;
}

// --- Oriented boxes --------------------------------------------------------------------------------------------------

export interface Obb { x: number; z: number; h: number; hl: number; hw: number }

export const aiObb = (c: AiCar): Obb => ({ x: c.x, z: c.z, h: c.h, hl: c.length / 2, hw: c.width / 2 });

/** Do two oriented boxes overlap? (Separating axes: each box's two axes.) */
export function obbOverlap(a: Obb, b: Obb): boolean {
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const o of [a, b]) {
    for (const ax of [[Math.sin(o.h), -Math.cos(o.h)], [Math.cos(o.h), Math.sin(o.h)]] as const) {
      const proj = (q: Obb): number => {
        const f = Math.abs(ax[0] * Math.sin(q.h) - ax[1] * Math.cos(q.h));
        const r = Math.abs(ax[0] * Math.cos(q.h) + ax[1] * Math.sin(q.h));
        return q.hl * f + q.hw * r;
      };
      if (Math.abs(dx * ax[0] + dz * ax[1]) > proj(a) + proj(b)) return false;
    }
  }
  return true;
}

/** Distance from a point to an oriented box (0 inside). */
function pointObbDistance(px: number, pz: number, o: Obb): number {
  const fx = Math.sin(o.h), fz = -Math.cos(o.h);
  const dx = px - o.x, dz = pz - o.z;
  const along = Math.max(0, Math.abs(dx * fx + dz * fz) - o.hl);
  const side = Math.max(0, Math.abs(dx * -fz + dz * fx) - o.hw);
  return Math.hypot(along, side);
}

const playerObb = (s: SimState): Obb => ({ x: s.car.x, z: s.car.z, h: s.car.h, hl: s.world.vehicle.length / 2, hw: s.world.vehicle.width / 2 });

// --- Routes and placement ------------------------------------------------------------------------------------------

/** A route from a node to where it leaves the town, choosing turns at random by TURN_WEIGHTS. */
export function planRoute(map: TrafficMap, from: number, rng: () => number): number[] {
  const route: number[] = [];
  let node = from;
  for (let guard = 0; guard < 1000; guard++) {
    const out = map.out[node]!;
    if (out.length === 0 || map.graph.nodes[node]!.end === 'sink') break;
    let pick = out[0]!;
    if (out.length > 1) {
      const w = out.map((e) => (e.turn ? TURN_WEIGHTS[e.turn] : 1));
      let r = rng() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < out.length; i++) { r -= w[i]!; if (r < 0 || i === out.length - 1) { pick = out[i]!; break; } }
    }
    route.push(pick.id);
    node = pick.to;
  }
  return route;
}

/** The traffic model for a car of the parking plan's model `index` (the same car, by id), if there is one. */
function trafficModelOf(s: SimState, index: number): number | undefined {
  const id = s.world.parkingPlan.models[index]?.id;
  const k = s.world.trafficPlan.cars.findIndex((m) => m.id === id);
  return k >= 0 ? k : undefined;
}

interface NewCarOptions { model?: number; paint?: string | null }

function newCar(s: SimState, route: number[], leg: number, at: number, opt: NewCarOptions = {}): AiCar {
  const rng = s.aiRng, t = s.tuning.traffic;
  const id = ++s.aiId;
  const cars = s.world.trafficPlan.cars;
  const model = opt.model ?? id % cars.length;   // as the renderer's modelFor(id, models) would
  const spec = cars[model]!;
  const rate = difficultyValue(t, 'mistakes');
  const mistake: AiMistake = rng() < rate ? MISTAKES[Math.floor(rng() * MISTAKES.length)]! : 'none';
  const spread = rng();
  const c: AiCar = {
    id,
    hue: Math.floor(rng() * 8),
    paint: opt.paint ?? null,
    model,
    length: spec.length,
    width: spec.width,
    mode: 'drive',
    modeT: 0,
    space: -1,
    route, leg, s: at,
    x: 0, z: 0, h: 0, v: 0, a: 0, steer: 0, ay: 0,
    // A speeding driver keeps 5 to 8 km/h over a 50 km/h limit (the same share over any other).
    vFactor: mistake === 'speeding' ? 1 + (5 + spread * 3) / 50 : 1 - spread * t.speedSpread,
    headway: t.headway + (rng() - 0.5) * 0.5,
    reaction: t.reactionMin + rng() * Math.max(0, t.reactionMax - t.reactionMin),
    stopWait: t.stopWait + rng() * 0.8 + (mistake === 'hesitant' ? 1.5 + rng() : 0),
    gap: t.gapMin + rng() * Math.max(0, t.gapMax - t.gapMin),
    patience: t.deadlockWait + rng() * 2,
    mistake,
    state: 'cruising', braking: false, signal: 0,
    changeAt: new Map(), shift: null, heldT: 0,
    stopNode: -1, stopT: 0, arrivedT: 0, committed: -1, goT: 0, stillT: 0, penalized: false, leaving: false,
  };
  place(s.map, c);
  return c;
}

function place(map: TrafficMap, c: AiCar): void {
  const p = c.shift ? shiftedPoint(map, c, c.s, c.shift.moving ? c.shift.done / c.shift.len : 0) : pointOn(map, c.route[c.leg]!, c.s);
  c.x = p.x; c.z = p.z; c.h = p.h;
  c.steer = Math.atan(WHEELBASE * p.k);
  c.ay = c.v * c.v * p.k;
}

const fits = (s: SimState, c: AiCar, clear: number): boolean =>
  s.ai.every((o) => Math.hypot(o.x - c.x, o.z - c.z) > clear) && Math.hypot(s.car.x - c.x, s.car.z - c.z) > clear;

/** A value of the difficulty in force: its share of the car count, its bunch chance or its mistake rate. */
function difficultyValue(t: TrafficTuning, what: 'density' | 'bunch' | 'mistakes'): number {
  const level = (['Easy', 'Normal', 'Busy'] as const)[Math.round(t.difficulty)] ?? 'Normal';
  return t[`${what}${level}`];
}

/** The number of cars the town keeps, from the preset in force when the test begins and the difficulty's share. */
export function trafficTarget(t: TrafficTuning, preset: number): number {
  const count = preset === 0 ? t.carsLow : preset === 1 ? t.carsMedium : t.carsHigh;
  return Math.min(POOL_MAX, Math.round(count * difficultyValue(t, 'density')));
}

/** Cars driving (or leaving a space): the ones the town's count is about. Parked AI cars do not count. */
export function activeCars(s: SimState): number {
  let n = 0;
  for (const c of s.ai) if (c.mode !== 'parked') n++;
  return n;
}

/** A source node, more likely the nearer it is to the player (so traffic is where they drive). */
function pickSource(s: SimState, list: readonly { x: number; z: number; id: number }[]): number {
  const w = list.map((n) => 1 / (1 + (Math.hypot(n.x - s.car.x, n.z - s.car.z) / 300) ** 2));
  let r = s.aiRng() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) { r -= w[i]!; if (r < 0) return list[i]!.id; }
  return list[list.length - 1]!.id;
}

/** Fill the town at the start of a test: cars already part-way along their routes, on plain lanes away from the
    intersections and the player, spaced out. Nothing pops in: the first frame already shows them. */
export function fillTraffic(s: SimState): void {
  const map = s.map;
  if (map.local) return fillLocal(s, map);
  const rng = s.aiRng;
  for (let tries = 0; tries < s.aiTarget * 30 && s.ai.length < s.aiTarget; tries++) {
    const route = planRoute(map, pickSource(s, map.sources), rng);
    const total = route.reduce((a, e) => a + edge(map, e).length, 0);
    let d = 20 + rng() * Math.max(0, total - 60);
    let leg = 0;
    while (leg < route.length - 1 && d > edge(map, route[leg]!).length) d -= edge(map, route[leg++]!).length;
    // On a plain lane, at least 45 m from the next intersection's entry (beyond where a turn signal comes on).
    if (edge(map, route[leg]!).kind !== 'lane') continue;
    let ahead = edge(map, route[leg]!).length - d;
    for (let k = leg + 1; k < route.length && ahead < 45; k++) {
      if (edge(map, route[k]!).kind === 'turn') break;
      ahead += edge(map, route[k]!).length;
    }
    if (ahead < 45 && route.slice(leg + 1).some((e) => edge(map, e).kind === 'turn')) continue;
    const c = newCar(s, route, leg, d);
    if (!fits(s, c, 20) || Math.hypot(s.car.x - c.x, s.car.z - c.z) < 50) { s.aiId--; continue; }
    c.v = Math.min(edge(map, route[leg]!).speed, edge(map, route[leg]!).schoolZone ? map.graph.schoolSpeed : Infinity) * c.vFactor;
    s.ai.push(c);
    s.aiStats.spawned++;
  }
}

/** Cut a route short at the first free parking space along it (at least 60 m in, on a plain lane) that the car fits,
    and end it there. The space is taken for it at once. Null if there is none. */
function planParking(s: SimState, map: TrafficMap, route: number[], length: number): { route: number[]; space: number } | null {
  let d = 0;
  for (let k = 1; k < route.length; k++) {
    d += edge(map, route[k - 1]!).length;
    if (d < 60) continue;
    if (edge(map, route[k - 1]!).kind !== 'lane') continue;
    for (const into of map.inFrom.get(edge(map, route[k - 1]!).to) ?? []) {
      const space = into.space!;
      // Parallel parking forwards swings across the space behind; the way out, across the one ahead. Both clear.
      if (!spaceUsable(s, map, space, length)) continue;
      s.spacesTaken.add(space);
      return { route: [...route.slice(0, k), into.id], space };
    }
  }
  return null;
}

/** Is the way into or out of parking space `own` clear of the other taken spaces? A car's outline, swept along it. */
function stubClear(s: SimState, map: TrafficMap, e: LaneEdge, own: number): boolean {
  for (const sp of map.spaces) if (sp.index !== own && s.spacesTaken.has(sp.index) && stubHits(map, e, sp)) return false;
  return true;
}

/** Does the way `e` into or out of a space pass over parking space `sp`? Judged as a driving car judges its path: a car's
    outline along it, and the path's centre line within half a car's width plus the sweep margin. Cached: the map is
    fixed. */
function stubHits(map: TrafficMap, e: LaneEdge, sp: TrafficMap['spaces'][number]): boolean {
  let cache = stubCache.get(map);
  if (!cache) { cache = new Map(); stubCache.set(map, cache); }
  const key = e.id * 4096 + sp.index;
  const known = cache.get(key);
  if (known !== undefined) return known;
  let hit = false;
  const mid = pointOn(map, e.id, e.length / 2);
  if (Math.hypot(sp.x - mid.x, sp.z - mid.z) < e.length / 2 + 8) {
    const box: Obb = { x: sp.x, z: sp.z, h: sp.heading, hl: sp.length / 2, hw: sp.width / 2 };
    for (let d = 0; d <= e.length && !hit; d += 0.5) {
      const p = pointOn(map, e.id, Math.min(d, e.length));
      hit = obbOverlap({ x: p.x, z: p.z, h: p.h, hl: 2.35, hw: 0.95 }, box) || pointObbDistance(p.x, p.z, box) < 0.95 + SWEEP_MARGIN + 0.2;
    }
  }
  cache.set(key, hit);
  return hit;
}
const stubCache = new WeakMap<TrafficMap, Map<number, boolean>>();

/** May a car take parking space `space`? Free, long enough, its own ways in and out clear of the taken spaces, and no
    taken space's way in or out passing over it (a car on its way into that space, or one parked there that will leave). */
function spaceUsable(s: SimState, map: TrafficMap, space: number, length: number): boolean {
  const sp = map.spaces[space]!;
  if (s.spacesTaken.has(space) || sp.length + 0.8 < length) return false;
  const into = map.spaceIn.get(space), out = map.spaceOut.get(space);
  if ((into && !stubClear(s, map, into, space)) || (out && !stubClear(s, map, out, space))) return false;
  for (const other of map.spaces) {
    if (other.index === space || !s.spacesTaken.has(other.index) || Math.hypot(other.x - sp.x, other.z - sp.z) > 30) continue;
    for (const e of [map.spaceIn.get(other.index), map.spaceOut.get(other.index)]) if (e && stubHits(map, e, sp)) return false;
  }
  return true;
}

/** Bring one car in at a town edge the player cannot see from where they are (or the next of a bunch). */
function trySpawn(s: SimState, map: TrafficMap): void {
  const rng = s.aiRng, t = s.tuning.traffic;
  if (map.local) return spawnLocal(s, map);
  let src: number;
  const bunch = s.aiBunch;
  if (bunch) {
    const n = map.graph.nodes[bunch.source]!;
    if (Math.hypot(n.x - s.car.x, n.z - s.car.z) < t.spawnDistance * 0.8) { s.aiBunch = null; return; }
    if (!s.ai.every((o) => Math.hypot(o.x - n.x, o.z - n.z) > BUNCH_CLEAR)) return;
    src = bunch.source;
    bunch.count--;
    if (bunch.count <= 0) s.aiBunch = null;
  } else {
    const ok = map.sources.filter((n) => Math.hypot(n.x - s.car.x, n.z - s.car.z) > t.spawnDistance
      && s.ai.every((o) => Math.hypot(o.x - n.x, o.z - n.z) > SPAWN_CLEAR));
    if (ok.length === 0) return;
    src = pickSource(s, ok);
  }
  let route = planRoute(map, src, rng);
  if (route.length === 0) return;
  const c = newCar(s, route, 0, 0);
  if (s.ai.length < POOL_MAX - 2 && rng() < t.parkChance) {
    const plan = planParking(s, map, route, c.length);
    if (plan) { route = plan.route; c.route = route; c.space = plan.space; }
  }
  const first = edge(map, route[0]!);
  c.v = Math.min(first.speed, first.schoolZone ? map.graph.schoolSpeed : Infinity) * c.vFactor * 0.9;
  s.ai.push(c);
  s.aiStats.spawned++;
  if (!bunch && rng() < difficultyValue(t, 'bunch')) s.aiBunch = { source: src, count: 1 + Math.floor(rng() * 3) };
}

/** Now and then a parked car (one of the town's, or an AI car that parked) signals and pulls out. */
function tryPullOut(s: SimState, map: TrafficMap): void {
  if (s.ai.length >= POOL_MAX) return;
  const inRange = (x: number, z: number): boolean => {
    const d = Math.hypot(x - s.car.x, z - s.car.z);
    return d > PULL_OUT_NEAR && d < PULL_OUT_FAR;
  };
  const canLeave = (space: number): boolean => map.spaceOut.has(space) && stubClear(s, map, map.spaceOut.get(space)!, space);
  const statics = s.parked.filter((p) => p.space !== undefined && inRange(p.x, p.z) && canLeave(p.space));
  const ais = s.ai.filter((c) => c.mode === 'parked' && c.modeT > 20 && inRange(c.x, c.z) && canLeave(c.space));
  const n = statics.length + ais.length;
  if (n === 0) return;
  const k = Math.floor(s.aiRng() * n);
  if (k < statics.length) {
    const p = statics[k]!;
    const out = map.spaceOut.get(p.space!)!;
    const c = newCar(s, [out.id, ...planRoute(map, out.to, s.aiRng)], 0, 0, { model: trafficModelOf(s, p.model), paint: s.world.parkingPlan.colours[p.colour] ?? null });
    c.space = p.space!;
    c.mode = 'leaving';
    s.parked = s.parked.filter((q) => q !== p);
    s.ai.push(c);
    s.aiStats.spawned++;
  } else {
    const c = ais[k - statics.length]!;
    const out = map.spaceOut.get(c.space)!;
    c.route = [out.id, ...planRoute(map, out.to, s.aiRng)];
    c.leg = 0;
    c.s = 0;
    c.mode = 'leaving';
    c.modeT = 0;
    place(map, c);
  }
  s.aiStats.pulledOut++;
}

// --- Looking ahead -------------------------------------------------------------------------------------------------

/** Desired speed here: the edge's speed for this driver, eased down ahead of any slower edge within range. */
function desiredSpeed(map: TrafficMap, c: AiCar, t: TrafficTuning, range: number): number {
  const speedOf = (e: LaneEdge): number => Math.min(e.speed, e.schoolZone ? map.graph.schoolSpeed : Infinity) * c.vFactor;
  let v0 = speedOf(edge(map, c.route[c.leg]!));
  let d = edge(map, c.route[c.leg]!).length - c.s - c.length / 2;
  for (let k = c.leg + 1; k < c.route.length && d < range; k++) {
    const e = edge(map, c.route[k]!);
    v0 = Math.min(v0, Math.sqrt(speedOf(e) ** 2 + 2 * t.comfortBrake * 0.8 * Math.max(0, d)));
    d += e.length;
  }
  return Math.max(0.5, v0);
}

/** IDM acceleration for speed v toward desired v0, with something `gap` metres ahead of the front bumper moving at vl
    along the path (gap Infinity: free road). */
function idm(v: number, v0: number, gap: number, vl: number, A: number, B: number, headway: number, s0: number): number {
  const free = A * (1 - (v / v0) ** 4);
  if (!Number.isFinite(gap)) return free;
  const sStar = s0 + Math.max(0, v * headway + (v * (v - vl)) / (2 * Math.sqrt(A * B)));
  return free - A * (sStar / Math.max(gap, 0.05)) ** 2;
}

// --- Right of way --------------------------------------------------------------------------------------------------

/** The gap (s) this driver needs for a turning path: its own, plus a little for a left across oncoming traffic. */
/** The gap (s) driver c needs to cross or turn: their own, shrinking after gapPatience seconds of waiting by
    gapShrink a second, never below gapMin (what the examiner holds the player to). Left turns need gapLeftExtra more. */
function gapFor(c: AiCar, turn: LaneEdge, t: TrafficTuning, waited = 0): number {
  const own = Math.max(t.gapMin, c.gap - t.gapShrink * Math.max(0, waited - t.gapPatience));
  return own + (turn.turn === 'left' ? t.gapLeftExtra : 0);
}

/** The player moving off from, or through, an entry of intersection `id` (or already in its box). */
function playerMovingIn(s: SimState, map: TrafficMap, id: string): boolean {
  if (Math.abs(s.car.v) < 0.3) return false;
  if (playerInBox(s, map, id, 0)) return true;
  const ahead = playerEntryAhead(s, map);
  return !!ahead && ahead.entry.intersection === id && ahead.front > -1.5 && ahead.front < 6;
}

/** Track the stop line the player stands at, and since when (s.aiPlayerStop), and the entry they last came up to. */
function watchPlayer(s: SimState, map: TrafficMap): void {
  const ahead = playerEntryAhead(s, map);
  if (ahead && ahead.front > -1) s.aiPlayerEntry = ahead.entry.node.id;
  const at = ahead && ahead.entry.stops && ahead.front > -1.5 && ahead.front < 5 ? ahead.entry.node.id : null;
  if (at === null) {
    // Moving off from a stop keeps it until the player has left that intersection: crossing the line and the box after
    // a full stop is still going from the stop.
    const st = s.aiPlayerStop;
    const e = st ? map.entries.get(st.node) : undefined;
    const still = e !== undefined && (ahead?.entry.node.id === st!.node || playerInBox(s, map, e.intersection, 1));
    if (!still) s.aiPlayerStop = null;
    return;
  }
  if (Math.abs(s.car.v) < 0.3 && s.aiPlayerStop?.node !== at) s.aiPlayerStop = { node: at, t: s.t };
}

/** May car c take turning path `turn` now? By the shared right-of-way judgement (rightOfWay.ts): it lets go first
    whoever has the right of way over it and is really there, never shares the box with a path a car in it holds, and
    needs room on the far side. */
function mayEnter(s: SimState, map: TrafficMap, c: AiCar, ap: Approach, approaches: Map<AiCar, Approach | null>): boolean {
  return enterBlock(s, map, c, ap, approaches) === null;
}

/** Why car c may not take its turning path now (for mayEnter, and for tests and the overlay), or null if it may. */
export function enterBlock(s: SimState, map: TrafficMap, c: AiCar, ap: Approach, approaches: Map<AiCar, Approach | null>): string | null {
  const t = s.tuning.traffic;
  const turn = edge(map, ap.turn);
  const conf = map.conflicts.get(ap.turn)!;
  const me = aiMover(map, c, ap)!;
  // Ready this long at a stop: past its patience it breaks a stand-off (first stopped, then lowest id).
  const ready = me.stoppedAt !== null ? s.t - (me.stoppedAt + c.stopWait) : 0;
  // Held at a line with no stop sign (street worlds: a yield, or yielding to the right), the wait counts the same
  // way: the longer it has stood, the shorter the gap it takes, so a steady stream cannot hold it for ever.
  const waited = map.local && !ap.entry.stops ? c.heldT : 0;
  const gap = gapFor(c, turn, t, Math.max(ready, waited));
  const fifo = ready > c.patience;
  for (const o of s.ai) {
    if (o === c || o.mode !== 'drive') continue;
    if (o.committed >= 0) {
      if (conf.has(o.committed)) return `car ${o.id} is in the box on a crossing path`;
      continue;
    }
    const oa = approaches.get(o);
    if (!oa || oa.entry.intersection !== ap.entry.intersection) continue;
    const om = aiMover(map, o, oa)!;
    const w = whoFirst(map, me, om, fifo);
    if (w === null || w === 'a' || (w === 'tie' && c.id < o.id)) continue;
    // A car standing at its line with no room past the box cannot go: it does not hold up the others (gridlock).
    if (o.v < 0.1 && om.stoppedAt !== null && noRoomBeyond(s, map, o, oa)) continue;
    if (map.local && !me.entry.stops && !om.entry.stops && o.v < 0.3) {
      // No stop sign on either side (street worlds), and they are standing at their line too. With no room past the
      // box they cannot go. Otherwise it is a stand-off (each waits for the one on its right): held past its
      // patience, the lowest id goes.
      if (noRoomBeyond(s, map, o, oa)) continue;
      if (c.heldT > c.patience && o.heldT > 0.5 && c.id < o.id) continue;
    }
    // They go first, if they are really there: a through car due within my gap, or a car stopped at its line.
    if (!om.entry.stops ? om.eta < gap : om.stoppedAt !== null) return `car ${o.id} goes first (${w})`;
  }
  // The player: never into a box they are in or are moving into (avoiding contact always wins).
  if (playerInBox(s, map, ap.entry.intersection, 1)) return 'the player is in the box';
  if (playerMovingIn(s, map, ap.entry.intersection)) return 'the player is moving in';
  const pm = playerMover(s, map, ap.entry.intersection);
  if (pm && !pm.inBox) {
    const w = whoFirst(map, me, pm);
    if (w === 'b' || w === 'tie') {
      if (!pm.entry.stops) {
        if (pm.eta < gap) return 'the player is coming (through)';
      } else if (pm.stoppedAt !== null) {
        // The player stopped first: they go first, unless they then sit still past the patience (waving it on).
        if (!(Math.abs(s.car.v) < 0.3 && ready > PLAYER_FIRST_PATIENCE)) return 'the player stopped first';
      } else if (pm.eta < 3) return 'the player is about to arrive';
    }
  }
  // Room on the far side: never stop in the box behind a queue.
  const full = noRoomBeyond(s, map, c, ap);
  return full ? `no room on the far side (car ${full.id})` : null;
}

/** The car standing (or crawling) just past the box on c's way out, leaving no room for c there, or null. */
function noRoomBeyond(s: SimState, map: TrafficMap, c: AiCar, ap: Approach): AiCar | null {
  let base = 0;   // from the end of the turning path to the start of edge k
  for (let k = ap.leg + 1; k < c.route.length && base < c.length + 4; k++) {
    const id = c.route[k]!;
    for (const o of s.ai) {
      if (o === c || o.mode === 'parked' || o.route[o.leg] !== id) continue;
      if (base + o.s - o.length / 2 < c.length + 3 && o.v < 2) return o;
    }
    base += edge(map, id).length;
  }
  return null;
}

/** May a car waiting in its space pull out now? A gap in the lane it joins (no car due at the join within its gap,
    none at the join) and the player not near it or coming along that lane within the gap. */
function mayLeave(s: SimState, map: TrafficMap, c: AiCar): boolean {
  const out = edge(map, c.route[0]!);
  const j = map.graph.nodes[out.to]!;
  const next = c.route[1] !== undefined ? edge(map, c.route[1]) : out;
  const a = next.points[0]!, b = next.points[1] ?? next.points[0]!;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
  const coming = (x: number, z: number, h: number, v: number, half: number, slack: number): boolean => {
    if (Math.sin(h) * dx - Math.cos(h) * dz < 0.7) return false;
    const rx = j.x - x, rz = j.z - z;
    const along = rx * dx + rz * dz, side = Math.abs(rx * -dz + rz * dx);
    return along > 0 && side < 3 && (along - half) / Math.max(v, 1) < c.gap + slack;
  };
  for (const o of s.ai) {
    if (o === c || o.mode === 'parked') continue;
    if (Math.hypot(o.x - j.x, o.z - j.z) < 10) return false;
    if (o.mode === 'drive' && coming(o.x, o.z, o.h, o.v, o.length / 2, 0)) return false;
  }
  const p = s.car;
  if (Math.hypot(p.x - j.x, p.z - j.z) < 12 || Math.hypot(p.x - c.x, p.z - c.z) < 8) return false;
  return !coming(p.x, p.z, p.h, Math.abs(p.v), s.world.vehicle.length / 2, 1);
}

// --- The step ------------------------------------------------------------------------------------------------------

/** A car's decision for the tick: acceleration, what it is doing, the deceleration the player forced (0 if not), and
    the most its front may move this tick (m): never past a line it is held at, never within 0.3 m of what is ahead.
    The IDM brings it there smoothly; the limit only catches the last centimetres of its settling creep. */
interface Command { a: number; state: AiState; byPlayer: number; room: number }

export function stepTraffic(s: SimState, tick: Tick): TrafficReport {
  const { dt } = tick;
  const map = s.map;
  const t = s.tuning.traffic;
  const report: TrafficReport = { brakedForPlayer: [], failedToYield: [], collided: false, collidedParked: false };

  s.aiSpawnT -= dt;
  if (s.aiSpawnT <= 0) {
    const short = activeCars(s) < s.aiTarget && s.ai.length < POOL_MAX;
    if (short) trySpawn(s, map);
    // Short of cars: try again soon (sooner for the rest of a bunch); otherwise check now and then.
    s.aiSpawnT = s.aiBunch ? 0.6 + s.aiRng() * 0.5 : short ? 0.5 + s.aiRng() * 1.0 : 2 + s.aiRng() * 2;
  }
  s.aiPullOutT -= dt;
  if (s.aiPullOutT <= 0) {
    tryPullOut(s, map);
    s.aiPullOutT = t.pullOutEvery * (0.5 + s.aiRng());
  }

  // Who is on which edge, and where everyone is heading, from this tick's snapshot.
  if (map.local) for (const o of s.ai) if (o.mode === 'drive') extendRoute(s, map, o);
  // A car in a lane change is in the lane it is leaving, and in the one it is joining too once it moves over.
  const onEdge: OnEdge = new Map();
  for (const o of s.ai) {
    if (o.mode !== 'drive') continue;
    const id = o.route[o.leg]!;
    if (!o.shift) { occupy(onEdge, id, o, o.s); continue; }
    const len = edge(map, id).length;
    occupy(onEdge, o.shift.from, o, (o.s * edge(map, o.shift.from).length) / len);
    if (o.shift.moving) occupy(onEdge, o.shift.to, o, (o.s * edge(map, o.shift.to).length) / len);
  }
  const approaches = new Map<AiCar, Approach | null>();
  for (const o of s.ai) approaches.set(o, approachOf(map, o));
  watchPlayer(s, map);
  // The player driving into a box: did they go ahead of a car with the right of way, or into one already crossing it?
  // Judged with the boldest gap any driver accepts (gapMin): the same judgement the AI drives by.
  const box = playerBoxId(s, map);
  if (box !== null && box !== s.aiPlayerBox && Math.abs(s.car.v) > 0.3 && boxScored(map, box)) {
    report.failedToYield.push(...aiAheadOfPlayer(s, map, box, t.gapMin, approaches));
  }
  s.aiPlayerBox = box;
  const player = playerObb(s);
  const ped = s.ped;

  // Decided in order: a car that takes the box this tick is already in the box for the cars after it.
  const merging: Merging = { futures: new Map(), orders: new Map() };
  s.aiPlayerStill = Math.abs(s.car.v) < 0.3 ? s.aiPlayerStill + dt : 0;
  const commands: Command[] = s.ai.map((c) => (c.mode === 'drive' ? decide(s, map, t, dt, c, onEdge, approaches, player, ped, merging) : standing(s, map, dt, c)));

  for (let k = s.ai.length - 1; k >= 0; k--) {
    const c = s.ai[k]!;
    const cmd = commands[k]!;
    c.modeT += dt;
    if (c.mode !== 'drive') {
      c.v = 0; c.a = 0;
      c.state = cmd.state;
      c.braking = c.mode === 'leaving';
      c.signal = c.mode === 'leaving' && c.mistake !== 'noSignal' ? -1 : 0;
      c.stillT = 0;
      // A parked AI car far out of sight goes away, and its space is free again.
      if (c.mode === 'parked' && c.modeT > 30 && Math.hypot(c.x - s.car.x, c.z - s.car.z) > t.spawnDistance * 1.3) {
        s.spacesTaken.delete(c.space);
        s.ai.splice(k, 1);
        s.aiStats.arrived++;
      }
      continue;
    }
    // Smooth: acceleration changes at most `jerk` per second, except toward a harder stop than comfortable.
    let a = cmd.a;
    if (a > c.a) a = Math.min(a, c.a + t.jerk * dt);
    else if (a > -t.comfortBrake * 1.2) a = Math.max(a, c.a - 2 * t.jerk * dt);
    if (c.v <= STILL && a < 0) a = 0;
    c.a = a;
    c.v = Math.max(0, c.v + a * dt);
    let travel = c.v * dt;
    if (travel > cmd.room) {
      travel = Math.max(0, cmd.room);
      c.v = Math.min(c.v, travel / dt);
      if (c.v <= STILL) c.a = 0;
    }
    c.s += travel;
    if (c.shift?.moving) {
      c.shift.done += travel;
      if (c.shift.done >= c.shift.len) endShift(s, map, c);
    }
    c.stillT = c.v <= STILL ? c.stillT + dt : 0;
    c.state = cmd.state;
    c.braking = cmd.a < -0.4 || c.v <= STILL;
    if (cmd.byPlayer > 0) report.brakedForPlayer.push({ car: c, decel: cmd.byPlayer });

    let gone = false, parked = false;
    while (c.s > edge(map, c.route[c.leg]!).length) {
      const e = edge(map, c.route[c.leg]!);
      if (c.leg === c.route.length - 1 && e.kind === 'parking' && c.space >= 0) { c.s = e.length; parked = true; break; }
      c.s -= e.length;
      if (e.id === c.committed) c.committed = -1;
      // Off the way out of its space: the space is free.
      if (e.kind === 'parking' && c.space >= 0) { s.spacesTaken.delete(c.space); c.space = -1; }
      c.leg++;
      if (c.leg >= c.route.length) { gone = true; break; }
      // (A lane change always ends, or is given up, before the solid line: this only tidies up.)
      c.shift = null;
      if (c.changeAt.has(c.leg)) beginShift(s, map, c);
    }
    if (gone) {
      s.ai.splice(k, 1);
      s.aiStats.arrived++;
      continue;
    }
    // Stopped (or all but) at the end of the way into its space: parked.
    if (!parked && c.space >= 0 && c.leg === c.route.length - 1 && c.v < 0.3) {
      const e = edge(map, c.route[c.leg]!);
      if (e.kind === 'parking' && e.length - c.s < 0.8) parked = true;
    }
    if (parked) {
      c.mode = 'parked'; c.modeT = 0; c.v = 0; c.a = 0; c.state = 'parked'; c.braking = false;
      s.aiStats.parkedIn++;
    }
    const away = Math.hypot(c.x - s.car.x, c.z - s.car.z);
    // Street worlds: far from the player and hidden from them (or very far), a car is taken away; another comes in
    // nearer. Never one in the middle of an intersection.
    // A car with nowhere to go but out of the map (on a stub, or in a lane whose every way on is closed, having
    // found no way to move over) goes the way cars come in: out of the player's sight, at the distance cars appear
    // (or, in the open, from as far off as the furthest place a car comes in).
    const here = c.route[c.leg]!;
    const leaving = !!map.local && (map.local.closed[here] === 1 || (c.leaving === true && map.local.last[here] === 1));
    if (map.local && away > (leaving ? t.spawnDistance * 0.8 : t.retireDistance) && c.committed < 0 && (leaving || (Math.round(s.t / dt) + c.id) % RETIRE_EVERY === 0)
      && (away > (leaving ? t.spawnFar : t.retireFar) || hiddenFrom(map.local, s.car.x, s.car.z, c.x, c.z, c.h, c.length / 2, t.sightTrust))) {
      s.ai.splice(k, 1);
      s.aiStats.retired++;
      continue;
    }
    const outOfSight = away > t.spawnDistance * 0.6;
    if (c.stillT > t.stuckDespawn && outOfSight) {
      if (c.space >= 0) s.spacesTaken.delete(c.space);
      s.ai.splice(k, 1);
      // (One waiting at a barrier is not stuck: it has nowhere to go.)
      let bound = leaving;
      for (let j = c.leg + 1; map.local && !bound && j < c.route.length && j <= c.leg + 3; j++) bound = map.local.closed[c.route[j]!] === 1;
      if (bound) s.aiStats.retired++; else s.aiStats.stuck++;
      continue;
    }
    place(map, c);
    c.signal = c.mode === 'parked' ? 0 : signalFor(map, c, t);
  }

  // Collisions with the player (the AI never drives into them; the player can drive into it).
  for (const c of s.ai) {
    if (!obbOverlap(aiObb(c), player)) continue;
    if (c.mode !== 'drive') report.collidedParked = true; else report.collided = true;
    break;
  }
  return report;
}

/** Turn signal: on before a left or right turn (or while waiting at its line), until round it; right on the way into a
    parking space. A driver with a late signal puts it on only in the last few metres; one with none, never. */
function signalFor(map: TrafficMap, c: AiCar, t: TrafficTuning): -1 | 0 | 1 {
  if (c.mistake === 'noSignal') return 0;
  // A lane change: toward the lane it is moving to (lanes count from the left), until it is in it.
  if (c.shift) return (edge(map, c.shift.to).lane ?? 0) > (edge(map, c.shift.from).lane ?? 0) ? 1 : -1;
  const lead = c.mistake === 'lateSignal' ? 6 : t.signalLead;
  let d = -c.s;
  for (let k = c.leg; k < c.route.length && d < lead; k++) {
    const e = edge(map, c.route[k]!);
    if (e.kind === 'turn') return e.turn === 'left' ? -1 : e.turn === 'right' ? 1 : 0;
    if (e.kind === 'parking') return k === 0 && c.leg === 0 && map.graph.nodes[e.from]!.end === 'parking' ? -1 : 1;
    d += e.length;
  }
  return 0;
}

/** A parked car stands; a leaving one signals, then pulls out when it may. */
function standing(s: SimState, map: TrafficMap, _dt: number, c: AiCar): Command {
  if (c.mode === 'leaving' && c.modeT > LEAVE_SIGNAL + (c.id % 4) * 0.5 && mayLeave(s, map, c)) {
    c.mode = 'drive';
    c.modeT = 0;
    c.goT = Math.max(c.goT, c.reaction - 0.3);
  }
  return { a: 0, state: c.mode === 'parked' ? 'parked' : 'holding', byPlayer: 0, room: 0 };
}

function decide(s: SimState, map: TrafficMap, t: TrafficTuning, dt: number, c: AiCar, onEdge: OnEdge,
  approaches: Map<AiCar, Approach | null>, player: Obb, ped: SimState['ped'], merging: Merging): Command {
  const v = c.v;
  // A lane change in hand: signal, then move over when the lane beside has room; give it up at the solid line.
  if (c.shift && !c.shift.moving) {
    const sh = c.shift;
    const link = map.changes.get(sh.from)?.find((x) => x.to === sh.to);
    const scale = edge(map, sh.from).length / edge(map, c.route[c.leg]!).length;
    const len = Math.max(t.laneChangeMin, Math.min(t.laneChangeMax, v * t.laneChangeTime));
    sh.sigT += dt;
    if (!link || c.s * scale + len > link.s1) {
      dropShift(s, map, c, sh.from);
      approaches.set(c, approachOf(map, c));
    } else if (c.s * scale >= link.s0 && sh.sigT >= t.laneChangeSignal && laneGap(s, map, t, c, sh, onEdge, player)) {
      sh.moving = true; sh.len = len; sh.done = 0;
      occupy(onEdge, sh.to, c, (c.s * edge(map, sh.to).length) / edge(map, c.route[c.leg]!).length);
      s.aiStats.laneChanges++;
    }
  }
  const sh = c.shift;
  const range = Math.max(25, Math.min(90, 15 + v * 3 + (v * v) / (2 * t.comfortBrake)));
  const v0 = desiredSpeed(map, c, t, range);
  const A = v < 4 ? t.startAccel : t.accel, B = t.comfortBrake;
  const front = c.length / 2;
  let a = idm(v, v0, Infinity, 0, A, B, c.headway, t.minGap);
  const here = edge(map, c.route[c.leg]!);
  let state: AiState = here.turn && here.turn !== 'straight' ? 'turning' : 'cruising';
  let byPlayer = 0;
  let room = Infinity;
  const consider = (gap: number, vl: number, why: AiState, isPlayer = false, limit = gap - 0.3): void => {
    room = Math.min(room, limit);
    const ai = idm(v, v0, gap, vl, A, B, c.headway, t.minGap);
    if (ai < a) {
      a = ai;
      if (state !== 'turning' || why === 'holding') state = why;
      byPlayer = isPlayer && ai < 0 ? -ai : 0;
    }
  };

  // 1. The car ahead on the route.
  const leaders = new Set<AiCar>();
  let d = -c.s;
  for (let k = c.leg; k < c.route.length && d < range; k++) {
    const id = c.route[k]!;
    // In a lane change the car ahead is the one in the lane it stands in, and in the lane it is moving into.
    const lanes = k === c.leg && sh ? (sh.moving ? [sh.from, sh.to] : [sh.from]) : [id];
    for (const lane of lanes) {
      const scale = lane === id ? 1 : here.length / edge(map, lane).length;
      for (const { o, s: os } of onEdge.get(lane) ?? []) {
        if (o === c) continue;
        const along = d + os * scale;
        if (along <= 0) continue;
        leaders.add(o);
        consider(along - front - o.length / 2, o.v, 'following');
      }
    }
    d += edge(map, id).length;
  }
  // The end of a parking space it is pulling into: stop with its centre there.
  if (c.space >= 0 && edge(map, c.route[c.route.length - 1]!).kind === 'parking') {
    let toEnd = -c.s;
    for (let k = c.leg; k < c.route.length && toEnd < range; k++) toEnd += edge(map, c.route[k]!).length;
    // The centre stops at the end: an obstacle minGap beyond where the front bumper will be then.
    if (toEnd < range) consider(toEnd + t.minGap + 0.5, 0, 'stopping', false, toEnd + 0.5);
  }

  // A stub that leads out of the map: it stops short of the barrier there (and is taken away once out of sight).
  if (map.local) {
    let toStub = -c.s;
    for (let k = c.leg; k < c.route.length && toStub < range; k++) {
      const e = edge(map, c.route[k]!);
      if (e.kind === 'lane' && map.local.closed[e.id]) {
        const stop = toStub + Math.min(BARRIER_STOP, e.length / 2);
        if (stop < range) consider(stop + t.minGap, 0, 'stopping', false, Math.max(0, stop));
        break;
      }
      toStub += e.length;
    }
  }

  // Past its line a car clears the intersection: it does not slow or yield for the player there, and brakes only at the
  // last moment if the player physically blocks it (rule 3). Anywhere else the player in its path is braked for as for
  // anything else, up to the grip limit (rule 2). Contact is always avoided (rule 1).
  const inBox = pastLine(c, approaches.get(c) ?? null);
  const lastMoment = (v * v) / (2 * t.maxBrake) + 1.0;

  const seen = new Set<AiCar>();
  let playerAhead = false;
  // 2. Anything else in the swept path: another car (moving, parked or leaving), the player, the pedestrian (and its
  //    next 3 s of walking).
  const near = s.ai.filter((o) => o !== c && !leaders.has(o) && Math.hypot(o.x - c.x, o.z - c.z) < range + 8);
  const playerNear = Math.hypot(player.x - c.x, player.z - c.z) < range + 8;
  const pedNear = ped && Math.hypot(ped.x - c.x, ped.z - c.z) < range + 8 && (ped.moving || ped.wait < 1.5);
  if (near.length || playerNear || pedNear) {
    const reach = c.width / 2 + SWEEP_MARGIN;
    // The player where they will be when this car gets there (their velocity, up to PLAYER_LOOKAHEAD s on): avoiding
    // contact always wins, so a player moving into the path counts before they are in it.
    const pvx = Math.sin(s.car.h) * s.car.v, pvz = -Math.cos(s.car.h) * s.car.v;
    // A player coming up behind, going its way, is not predicted into its path: that would brake it in front of a car
    // closing on it. Keeping clear of the car ahead is the follower's job.
    const behind = (player.x - c.x) * Math.sin(c.h) - (player.z - c.z) * Math.cos(c.h) < 0 && Math.cos(s.car.h - c.h) > 0.5;
    const playerThere = (p: { x: number; z: number }, dist: number): boolean => {
      if (pointObbDistance(p.x, p.z, player) < reach) return true;
      if (behind) return false;
      const ahead = Math.min(PLAYER_LOOKAHEAD, Math.max(0, dist - front) / Math.max(v, 1));
      for (const f of [0.5, 1]) {
        if (pointObbDistance(p.x, p.z, { ...player, x: player.x + pvx * ahead * f, z: player.z + pvz * ahead * f }) < reach) return true;
      }
      return false;
    };
    let playerHit = false, pedHit = false;
    let leg = c.leg, sOn = c.s + front + 0.5;
    // The sweep starts half a metre ahead of the bumper, so a thing found by its first sample may be nearer than the
    // sample says, right up to touching: the car may then not move forward at all. (Without this the hard limit never
    // fell below 0.2 m for anything the sweep finds, and a car settling at a few cm/s crept on into it.)
    const hardLimit = (dist: number): number => (dist <= front + 0.5 ? 0 : dist - front - 0.3);
    for (let dist = front + 0.5; dist < range; dist += SAMPLE_STEP, sOn += SAMPLE_STEP) {
      while (leg < c.route.length && sOn > edge(map, c.route[leg]!).length) { sOn -= edge(map, c.route[leg]!).length; leg++; }
      if (leg >= c.route.length) break;
      // (Mid lane change: the path it will really take, sideways move included.)
      const p = sh && leg === c.leg ? shiftedPoint(map, c, sOn, sh.moving ? Math.min(1, (sh.done + dist) / sh.len) : 0) : pointOn(map, c.route[leg]!, sOn);
      for (const o of near) {
        if (seen.has(o) || pointObbDistance(p.x, p.z, aiObb(o)) > reach) continue;
        seen.add(o);
        consider(dist - front, Math.max(0, o.v * Math.cos(o.h - p.h)), 'following', false, hardLimit(dist));
      }
      if (playerNear && !playerHit && (!inBox || dist - front < lastMoment) && playerThere(p, dist)) {
        playerHit = true;
        // Waiting to pull round a parked player, it stops well back, with room to steer out.
        consider(dist - front - (sh?.pass && !sh.moving ? PASS_STANDOFF : 0), Math.max(0, s.car.v * Math.cos(s.car.h - p.h)), 'following', true, Math.min(hardLimit(dist), dist - front - (sh?.pass && !sh.moving ? PASS_STANDOFF : 0) - 0.3));
      }
      playerAhead ||= playerHit;
      if (pedNear && !pedHit && ped) {
        const walk = Math.max(ped.v, 1.3) * 3 * ped.dir;
        // Distance from the sample to the pedestrian's next 3 s along the crosswalk (x).
        const px = Math.max(Math.min(p.x, Math.max(ped.x, ped.x + walk)), Math.min(ped.x, ped.x + walk));
        if (Math.hypot(p.x - px, p.z - ped.z) < reach + 0.5) { pedHit = true; consider(Math.max(0.1, dist - front - 1.5), 0, 'holding', false, dist - front - 1.5); }
      }
    }
  }

  if (map.local) {
    // 2b. A car beside it whose path runs into its own (two lanes that merge, a lane change): whoever reaches the
    //     meeting point first goes first, the other falls in behind.
    for (const o of near) {
      if (o.mode !== 'drive' || leaders.has(o) || seen.has(o) || Math.cos(o.h - c.h) < 0.5) continue;
      const first = mergeFirst(map, c, o, approaches, merging);
      if (!first) continue;
      // One that must give way at the intersection ahead goes first only if well ahead already.
      const lead = first.give ? MERGE_LEAD : first.take ? -MERGE_LEAD : 0;
      if (first.mine < first.theirs - lead - MERGE_TIE || (first.mine <= first.theirs - lead + MERGE_TIE && c.id < o.id)) continue;
      const gap = first.mine - first.theirs - front - o.length / 2;
      if (gap > 0.5) consider(gap, Math.max(0, o.v * Math.cos(o.h - c.h)), 'following', false, Infinity);
      else consider(Math.max(0.3, first.mine - front - 1), 0, 'stopping', false, Infinity);
    }
    // 2c. The player's car standing in its lane, parked or stopped a good while away from any stop line: with a
    //     lane beside it, it pulls round (a lane change like any other: signal, gap, move over).
    if (sh?.pass && !sh.moving && !playerAhead) { dropShift(s, map, c, sh.from, false); approaches.set(c, approachOf(map, c)); }
    else if (!sh && playerAhead && here.kind === 'lane' && playerStalled(s, map)) passPlayer(s, map, c);
  }

  // 3. The intersection ahead: the stop line, and whether it may go in.
  const ap = approaches.get(c);
  // Took the box but still behind its line, and the player moves off at this intersection: give up its turn, if it can
  // still stop before the line braking up to the grip limit (rule 2). Over the line, it goes on and clears (rule 3).
  if (ap && c.committed === ap.turn && !inBox && playerMovingIn(s, map, ap.entry.intersection)) {
    const toLine = ap.dist - front - 0.3;
    if (toLine > (v * v) / (2 * t.maxBrake) - 0.2) c.committed = -1;
  }
  if (ap && c.committed !== ap.turn && ap.dist > 0) {
    // Front bumper this far from where it stops: 0.3 m behind the line (0.7 m past it for a driver who overshoots).
    const toLine = ap.dist - front + (c.mistake === 'pastLine' && ap.entry.stops ? 0.7 : -0.3);
    const atLine = toLine < 1.2 && v < 0.1;
    let hold = false;
    if (ap.entry.stops) {
      if (c.stopNode !== ap.entry.node.id) {
        hold = true;
        // A slow rolling stop: through the line at walking pace, only when it may go anyway.
        if (c.mistake === 'rollingStop' && toLine < 2.5 && v < 3.5 && mayEnter(s, map, c, ap, approaches)) {
          c.stopNode = ap.entry.node.id; c.stopT = c.stopWait; c.arrivedT = s.t;
          c.committed = ap.turn;
          hold = false;
        } else if (atLine) { c.stopNode = ap.entry.node.id; c.stopT = 0; c.arrivedT = s.t; }
      } else {
        if (atLine) c.stopT += dt;
        if (c.stopT < c.stopWait || !mayEnter(s, map, c, ap, approaches)) hold = true;
        else {
          c.committed = ap.turn;
          // Already watching at the line: it moves off promptly (a hesitant driver takes its time).
          if (v <= STILL && c.mistake !== 'hesitant') c.goT = Math.max(c.goT, c.reaction - 0.25);
        }
      }
    } else if (mayEnter(s, map, c, ap, approaches)) {
      if (toLine < (v * v) / (2 * t.comfortBrake) + 4) c.committed = ap.turn;
    } else hold = true;
    if (hold) consider(toLine + t.minGap, 0, v < 0.3 && toLine < 2 ? 'holding' : 'stopping', false, toLine);
    c.heldT = hold && v < 0.3 && toLine < 3 ? c.heldT + dt : 0;
  } else c.heldT = 0;

  // A standing car moves off only after its reaction time.
  if (v <= STILL && a > 0) {
    c.goT += dt;
    if (c.goT < c.reaction) a = 0;
  } else if (v > STILL) c.goT = 0;
  return { a: Math.max(-t.maxBrake, a), state, byPlayer, room };
}

// --- Street worlds: lanes side by side, routes made as the car goes, cars around the player ------------------------------

type OnEdge = Map<number, { o: AiCar; s: number }[]>;

function occupy(onEdge: OnEdge, id: number, o: AiCar, at: number): void {
  const list = onEdge.get(id);
  if (list) list.push({ o, s: at }); else onEdge.set(id, [{ o, s: at }]);
}

/** Is the player marked at this intersection? Not where a way in is under a stand-in control. */
function boxScored(map: TrafficMap, id: string): boolean {
  for (const e of map.entries.values()) if (e.intersection === id && !e.scored) return false;
  return true;
}

const smooth = (w: number): number => w * w * (3 - 2 * w);
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Where a car in a lane change is, `at` metres along its route's lane edge and a share `w` (0 to 1) of the way
    over: between the same place in the lane it is leaving and in the one it is joining, eased at both ends, and
    turned the way it is drifting. */
function shiftedPoint(map: TrafficMap, c: AiCar, at: number, w: number): PathPoint {
  const sh = c.shift!, len = edge(map, c.route[c.leg]!).length;
  const a = pointOn(map, sh.from, (at * edge(map, sh.from).length) / len), b = pointOn(map, sh.to, (at * edge(map, sh.to).length) / len);
  const u = smooth(w);
  const h = a.h + wrap(b.h - a.h) * u;
  // How far the lanes are apart here, to the right of travel, and how fast the car crosses that per metre driven.
  const side = (b.x - a.x) * Math.cos(h) + (b.z - a.z) * Math.sin(h);
  const drift = sh.moving ? (side * 6 * w * (1 - w)) / sh.len : 0;
  return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, h: wrap(h + Math.atan(drift)), k: a.k + (b.k - a.k) * u };
}

/** The lane edge beside `from`, one lane nearer to lane edge `target` (of the same street and stretch), if the
    line between them may be crossed there. */
function towards(map: TrafficMap, from: number, target: number): number | null {
  const a = edge(map, from).lane ?? 0, b = edge(map, target).lane ?? 0;
  if (a === b) return null;
  const want = a + Math.sign(b - a);
  return map.changes.get(from)?.find((x) => edge(map, x.to).lane === want)?.to ?? null;
}

/** On reaching a leg with a lane change planned: stand in the old lane and start signalling. */
function beginShift(s: SimState, map: TrafficMap, c: AiCar): boolean {
  const from = c.changeAt.get(c.leg)!;
  c.changeAt.delete(c.leg);
  const to = towards(map, from, c.route[c.leg]!);
  c.shift = { from, to: to ?? from, moving: false, sigT: 0, len: 1, done: 0 };
  if (to === null) dropShift(s, map, c, from);
  return to !== null;
}

/** One lane crossed: done, or on to the next lane over. */
function endShift(s: SimState, map: TrafficMap, c: AiCar): void {
  const sh = c.shift!;
  if (sh.to === c.route[c.leg]) { c.shift = null; return; }
  const next = towards(map, sh.to, c.route[c.leg]!);
  if (next === null) { dropShift(s, map, c, sh.to); return; }
  // Already signalling: it only needs its gap.
  c.shift = { from: sh.to, to: next, moving: false, sigT: sh.sigT, len: 1, done: 0 };
}

/** Give a lane change up: the car stays in lane edge `lane`, where it stands, and takes a way on from there. */
function dropShift(s: SimState, map: TrafficMap, c: AiCar, lane: number, counted = true): void {
  c.s = (c.s * edge(map, lane).length) / edge(map, c.route[c.leg]!).length;
  c.route = [...c.route.slice(0, c.leg), lane];
  for (const k of [...c.changeAt.keys()]) if (k >= c.leg) c.changeAt.delete(k);
  c.shift = null;
  // Whatever it had taken or stopped for was on the way it has given up.
  c.committed = -1;
  c.stopNode = -1;
  if (counted) s.aiStats.laneChangesDropped++;
  extendRoute(s, map, c, false);
}

/** Has the lane beside room for car c to move over now? Never cutting in: room ahead to follow at its speed, and
    nobody behind (car or player) who would be left less than `laneChangeGap` seconds or have to brake harder than
    `laneChangeBrake`. Nobody alongside. */
function laneGap(s: SimState, map: TrafficMap, t: TrafficTuning, c: AiCar, sh: LaneShift, onEdge: OnEdge, player: Obb): boolean {
  const len = edge(map, c.route[c.leg]!).length, toLen = edge(map, sh.to).length;
  const at = (c.s * toLen) / len, v = c.v, half = c.length / 2;
  /** Someone `along` metres ahead (negative: behind) in that lane, `h` long by half, at speed vo, needing `slack` s more. */
  const fine = (along: number, h: number, vo: number, slack: number): boolean => {
    if (along >= 0) return along - half - h >= t.minGap + Math.max(0, v * 0.8 + (v * v - vo * vo) / (2 * t.comfortBrake));
    return -along - half - h >= t.minGap + vo * (t.laneChangeGap + slack) + Math.max(0, (vo * vo - v * v) / (2 * t.laneChangeBrake));
  };
  const listed = new Set<AiCar>();
  for (const { o, s: os } of onEdge.get(sh.to) ?? []) {
    if (o === c) continue;
    listed.add(o);
    if (!fine(os - at, o.length / 2, o.v, 0)) return false;
  }
  // Anyone else in that lane near here (coming off the edge before it, say): judged where they stand.
  const p = pointOn(map, sh.to, at);
  const fx = Math.sin(p.h), fz = -Math.cos(p.h);
  for (const o of s.ai) {
    if (o === c || listed.has(o) || o.mode !== 'drive') continue;
    const rx = o.x - p.x, rz = o.z - p.z;
    if (Math.abs(rx) > 45 || Math.abs(rz) > 45 || Math.abs(rx * -fz + rz * fx) > 2) continue;
    if (!fine(rx * fx + rz * fz, o.length / 2, Math.max(0, o.v * Math.cos(o.h - p.h)), 0)) return false;
  }
  // The player, found along the lane itself (it may curve): within 2.4 m of it, up to 60 m either way.
  const pv = s.car.v * Math.cos(s.car.h - p.h);
  for (let d = -60; d <= 60; d += 3) {
    const q = pointOn(map, sh.to, Math.max(0, Math.min(toLen, at + d)));
    if (Math.hypot(player.x - q.x, player.z - q.z) > 2.4) continue;
    if (pv < -1 || !fine(d, player.hl + 1.5, Math.max(0, pv), 0.5)) return false;
  }
  return true;
}

/** Which way a turning path goes and onto which street: two lanes offering the same are the same choice. */
function moveKey(map: TrafficMap, e: LaneEdge): string {
  return `${e.turn}:${map.out[e.to]![0]?.street ?? e.to}`;
}

/** Keep car c's route ROUTE_AHEAD legs ahead of it (street worlds). At the end of a street it picks a turning path:
    one from its own lane, or (less often, and only where the dashed line is long enough) one from a lane beside it,
    which plans a lane change on the way there. `mayChange` false: not on the stretch it is on now. */
export function extendRoute(s: SimState, map: TrafficMap, c: AiCar, mayChange = true): void {
  const rng = s.aiRng;
  for (let guard = 0; guard < 40 && c.route.length - c.leg <= ROUTE_AHEAD; guard++) {
    const last = edge(map, c.route[c.route.length - 1]!);
    if (map.graph.nodes[last.to]!.end === 'sink') return;
    const outs = map.out[last.to]!;
    if (outs.length === 0) return;
    const turns = outs.filter((e) => e.kind === 'turn');
    // The stubs that lead out of the map are closed: no route goes down one while there is another way.
    const shut = map.local?.closed;
    const open = <T extends LaneEdge>(list: T[]): T[] => (shut ? list.filter((e) => !shut[e.id]) : list);
    // On a stub already (it could not turn off or move over): it runs on out of the map, and is taken away as soon
    // as the player cannot see it.
    if (shut?.[last.id]) { c.route.push(outs[Math.floor(rng() * outs.length)]!.id); continue; }
    if (last.kind !== 'lane' || turns.length === 0) {
      const next = open(outs).length ? open(outs) : outs;
      c.route.push(next.length === 1 ? next[0]!.id : next[Math.floor(rng() * next.length)]!.id);
      continue;
    }
    // A driver is likelier to take the bigger road: the weight of a turn is its own times that of the street it
    // leads onto.
    const t = s.tuning.traffic, pull = [1, t.routeCollector, t.routeArterial];
    // And is less likely to turn into a lane that leads only to a barrier.
    const blind = (e: LaneEdge): boolean => { const on = map.out[e.to]![0]; return !!on && map.local?.blind[on.id] === 1; };
    // Not at all while the player is near that barrier: there a car could not be taken away unseen.
    const toBarrier = (e: LaneEdge): number => (barrierNear(s, map, map.out[e.to]![0]!) ? BARRIER_SHARE_NEAR : BARRIER_SHARE);
    const weigh = (e: LaneEdge): number => TURN_WEIGHTS[e.turn ?? 'straight'] * (map.local ? pull[map.local.group[e.id]!]! : 1) * (blind(e) ? toBarrier(e) : 1);
    // From a lane with no way on, the only choices are the ones a move over gives (a late, short one will do).
    const stuck = map.local?.last[last.id] === 1;
    const options: { e: LaneEdge; w: number; plan: { at: number; lane: number } | null }[] = open(turns).filter((e) => !stuck || !blind(e)).map((e) => ({ e, w: weigh(e), plan: null }));
    if (map.changes.size > 0 && (mayChange || guard > 0)) {
      const have = new Set(options.map((o) => moveKey(map, o.e)));
      const run = map.runOf.get(last.id);
      for (let lane = 0; run !== undefined; lane++) {
        const beside = map.laneRuns.get(`${last.street}:${last.dir}:${lane}`);
        if (!beside) break;
        if (lane === last.lane) continue;
        const plan = changePlan(map, c, lane, stuck ? BLIND_ROOM : CHANGE_ROOM);
        if (!plan) continue;
        for (const e of map.out[edge(map, beside[run]!).to]!) {
          if (e.kind !== 'turn' || have.has(moveKey(map, e)) || shut?.[e.id] || (stuck && blind(e))) continue;
          have.add(moveKey(map, e));
          options.push({ e, w: weigh(e) * CHANGE_SHARE, plan });
        }
      }
    }
    // No way on from its own lane, and none by moving over: it takes the closed way, and is taken away out of sight.
    if (options.length === 0) {
      c.leaving = true;
      const on = open(turns).length ? open(turns) : turns;
      c.route.push(on[Math.floor(rng() * on.length)]!.id);
      continue;
    }
    let pick = options[0]!;
    if (options.length > 1) {
      let r = rng() * options.reduce((a, o) => a + o.w, 0);
      for (const o of options) { pick = o; r -= o.w; if (r < 0) break; }
    }
    if (pick.plan) {
      // From where the change is made, the route runs in the other lane.
      const { at, lane } = pick.plan;
      const was = c.route[at]!;
      for (let i = at; i < c.route.length; i++) {
        const e = edge(map, c.route[i]!);
        c.route[i] = map.laneRuns.get(`${e.street}:${e.dir}:${lane}`)![map.runOf.get(e.id)!]!;
      }
      c.changeAt.set(at, was);
      if (at === c.leg) {
        c.s = (c.s * edge(map, c.route[at]!).length) / edge(map, was).length;
        // (Given up at once, the route has already been made again from the lane it is in.)
        if (!beginShift(s, map, c)) return;
      }
    }
    c.route.push(pick.e.id);
  }
}

/** Where along the last stretch of car c's route it could move to `lane`: the first leg whose dashed line is long
    enough, or null (none, or a change is already planned or in hand there). */
function changePlan(map: TrafficMap, c: AiCar, lane: number, room = CHANGE_ROOM): { at: number; lane: number } | null {
  const end = c.route.length - 1, last = edge(map, c.route[end]!);
  let first = end;
  while (first - 1 >= c.leg) {
    const e = edge(map, c.route[first - 1]!);
    if (e.kind !== 'lane' || e.street !== last.street || e.dir !== last.dir) break;
    first--;
  }
  if (c.shift && first === c.leg) return null;
  for (let i = first; i <= end; i++) if (c.changeAt.has(i)) return null;
  const steps = Math.abs(lane - (last.lane ?? 0)), way = Math.sign(lane - (last.lane ?? 0));
  for (let i = first; i <= end; i++) {
    const id = c.route[i]!;
    const link = map.changes.get(id)?.find((x) => edge(map, x.to).lane === (edge(map, id).lane ?? 0) + way);
    if (!link) continue;
    const from = i === c.leg ? Math.max(link.s0, c.s + 5) : link.s0;
    if (link.s1 - from >= steps * room) return { at: i, lane };
  }
  return null;
}

/** A place for a car to come in, between `min` and `max` metres from the player, `clear` metres from every other
    car and, with `hidden`, where the player cannot see it. A few seeded tries; null if none of them will do. */
function spawnSpot(s: SimState, map: TrafficMap, min: number, max: number, hidden: boolean, clear: number): number | null {
  const local = map.local!, t = s.tuning.traffic, px = s.car.x, pz = s.car.z;
  // The places in reach, by direction from the player (eight of them), each counting for as much as its kind of
  // street does: an arterial lane takes more of the new cars than a residential one.
  const worth = [1, t.spawnCollector, t.spawnArterial];
  // A lane that runs away from the player counts for less: a car put on it is gone again in seconds, and the
  // same few places would send a stream of cars through the same junction.
  const value = (p: SpawnPoint): number => {
    const d = Math.hypot(p.x - px, p.z - pz) || 1;
    return worth[p.group]! * (p.starved ? t.spawnStarved : 1) * ((p.hx * (px - p.x) + p.hz * (pz - p.z)) / d > -0.3 ? 1 : t.spawnLeaving);
  };
  const places: number[][] = Array.from({ length: SPAWN_SECTORS }, () => []);
  const room = new Float64Array(SPAWN_SECTORS), have = new Float64Array(SPAWN_SECTORS);
  for (let cx = Math.floor((px - max) / local.cell); cx <= Math.floor((px + max) / local.cell); cx++) {
    for (let cz = Math.floor((pz - max) / local.cell); cz <= Math.floor((pz + max) / local.cell); cz++) {
      for (const i of local.cells.get(cellKey(cx, cz)) ?? []) {
        const p = local.spawns[i]!, d = Math.hypot(p.x - px, p.z - pz);
        if (d < min || d > max) continue;
        // Not on a lane that leads only to a barrier the player is near; nor, where there is room to move over,
        // too near its end to do it.
        if (local.last[p.edge] && (local.blind[p.edge] || edge(map, p.edge).length - p.s < BLIND_ROOM + 30) && barrierNear(s, map, edge(map, p.edge))) continue;
        const k = spawnSector(p.x - px, p.z - pz);
        places[k]!.push(i);
        room[k]! += value(p);
      }
    }
  }
  const total = room.reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  let cars = 1;
  for (const o of s.ai) {
    if (o.mode !== 'drive' || Math.hypot(o.x - px, o.z - pz) > max) continue;
    have[spawnSector(o.x - px, o.z - pz)]!++;
    cars++;
  }
  // The direction shortest of its share of the cars first. A few seeded tries in each of the neediest four.
  const order = [...places.keys()].filter((k) => places[k]!.length > 0).sort((a, b) => (room[b]! / total) * cars - have[b]! - ((room[a]! / total) * cars - have[a]!) || a - b);
  for (const k of order.slice(0, 4)) {
    for (let tries = 0; tries < 6; tries++) {
      let r = s.aiRng() * room[k]!, pick = places[k]![0]!;
      for (const i of places[k]!) { pick = i; r -= value(local.spawns[i]!); if (r < 0) break; }
      if (spotFree(s, map, local.spawns[pick]!, hidden, clear)) return pick;
    }
  }
  return null;
}

const SPAWN_SECTORS = 8;
/** Which of eight directions (0 = north, clockwise) a step of (dx, dz) lies in. */
function spawnSector(dx: number, dz: number): number {
  return ((Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) % SPAWN_SECTORS) + SPAWN_SECTORS) % SPAWN_SECTORS;
}

function spotFree(s: SimState, map: TrafficMap, p: SpawnPoint, hidden: boolean, clear: number): boolean {
  if (!s.ai.every((o) => Math.hypot(o.x - p.x, o.z - p.z) > clear)) return false;
  return !hidden || hiddenFrom(map.local!, s.car.x, s.car.z, p.x, p.z, pointOn(map, p.edge, p.s).h, 2.6, s.tuning.traffic.sightTrust);
}

function carAt(s: SimState, map: TrafficMap, p: SpawnPoint, speedShare: number): AiCar {
  const c = newCar(s, [p.edge], 0, p.s);
  extendRoute(s, map, c);
  const e = edge(map, c.route[0]!);
  c.v = Math.min(e.speed, e.schoolZone ? map.graph.schoolSpeed : Infinity) * c.vFactor * speedShare;
  place(map, c);
  s.ai.push(c);
  s.aiStats.spawned++;
  return c;
}

/** Street worlds at the start of a drive: cars already on the streets around the player, none within 50 m. */
function fillLocal(s: SimState, map: TrafficMap): void {
  const t = s.tuning.traffic;
  for (let tries = 0; tries < s.aiTarget * 6 && s.ai.length < s.aiTarget; tries++) {
    const i = spawnSpot(s, map, 50, t.spawnFar, false, 20);
    if (i !== null) carAt(s, map, map.local!.spawns[i]!, 1);
  }
}

/** Street worlds: bring one car in near the player, out of their sight (or the next of a bunch, behind the last). */
function spawnLocal(s: SimState, map: TrafficMap): void {
  const t = s.tuning.traffic, spawns = map.local!.spawns;
  const bunch = s.aiBunch;
  let at: number;
  if (bunch) {
    const p = spawns[bunch.source]!;
    if (Math.hypot(p.x - s.car.x, p.z - s.car.z) < t.spawnDistance * 0.8 || !spotFree(s, map, p, true, 0)) { s.aiBunch = null; return; }
    if (!spotFree(s, map, p, false, BUNCH_CLEAR)) return;
    at = bunch.source;
    bunch.count--;
    if (bunch.count <= 0) s.aiBunch = null;
  } else {
    const found = spawnSpot(s, map, t.spawnDistance, t.spawnFar, true, SPAWN_CLEAR);
    if (found === null) return;
    at = found;
  }
  carAt(s, map, spawns[at]!, 0.9);
  if (!bunch && s.aiRng() < difficultyValue(t, 'bunch')) s.aiBunch = { source: at, count: 1 + Math.floor(s.aiRng() * 3) };
}

// --- Street worlds: paths that run together, and the parked player --------------------------------------------------------

interface Merging {
  /** Each car's path ahead this tick: points 2 m apart with their distance from the car's middle. */
  futures: Map<AiCar, { x: number; z: number; d: number }[]>;
  /** For a pair of cars (lower id first): how far each is from where their paths first run together, or null. */
  orders: Map<number, { lo: number; hi: number } | null>;
}

/** Car c's path over the next 3 s (14 m at least). It ends at the line of an intersection the car has not taken:
    until then it is not going in. */
function futureOf(map: TrafficMap, c: AiCar, merging: Merging): { x: number; z: number; d: number }[] {
  let f = merging.futures.get(c);
  if (f) return f;
  f = [];
  const reach = Math.max(14, c.v * 3);
  let leg = c.leg, at = c.s;
  for (let d = 0; d <= reach; d += 2, at += 2) {
    while (leg < c.route.length && at > edge(map, c.route[leg]!).length) {
      at -= edge(map, c.route[leg]!).length;
      leg++;
      if (leg < c.route.length && edge(map, c.route[leg]!).kind === 'turn' && c.route[leg] !== c.committed) leg = c.route.length;
    }
    if (leg >= c.route.length) break;
    const sh = c.shift;
    const p = sh && leg === c.leg ? shiftedPoint(map, c, at, sh.moving ? Math.min(1, (sh.done + d) / sh.len) : 0) : pointOn(map, c.route[leg]!, at);
    f.push({ x: p.x, z: p.z, d });
  }
  merging.futures.set(c, f);
  return f;
}

/** Where the paths of cars c and o first run together, if they do: how far each is from there, and whether one of
    them must give way to the other at the intersection they are both coming to (a yield or stop sign against
    none): `give` c gives way, `take` o does. The same answer whichever of the two asks. */
function mergeFirst(map: TrafficMap, c: AiCar, o: AiCar, approaches: Map<AiCar, Approach | null>, merging: Merging): { mine: number; theirs: number; give: boolean; take: boolean } | null {
  const lo = c.id < o.id ? c : o, hi = lo === c ? o : c;
  const key = lo.id * 1048576 + hi.id;
  let order = merging.orders.get(key);
  if (order === undefined) {
    order = null;
    const a = futureOf(map, lo, merging), b = futureOf(map, hi, merging);
    let best = Infinity;
    for (const p of a) {
      for (const q of b) {
        if (p.d + q.d >= best || Math.abs(p.x - q.x) > MERGE_NEAR || Math.abs(p.z - q.z) > MERGE_NEAR || Math.hypot(p.x - q.x, p.z - q.z) > MERGE_NEAR) continue;
        best = p.d + q.d;
        order = { lo: p.d, hi: q.d };
      }
    }
    merging.orders.set(key, order);
  }
  if (!order) return null;
  const mine = c === lo ? order.lo : order.hi, theirs = c === lo ? order.hi : order.lo;
  const ac = approaches.get(c), ao = approaches.get(o);
  const rank = (ap: Approach): number => (ap.entry.stops ? 2 : ap.entry.gives ? 1 : 0);
  const same = !!ac && !!ao && ac.entry.intersection === ao.entry.intersection;
  return { mine, theirs, give: same && rank(ac!) > rank(ao!), take: same && rank(ac!) < rank(ao!) };
}

/** Has the player stopped in the road for good? In Park, or standing a good while away from any line they could be
    waiting at. */
function playerStalled(s: SimState, map: TrafficMap): boolean {
  if (s.car.park) return true;
  if (s.aiPlayerStill < STALLED_AFTER) return false;
  const ahead = playerEntryAhead(s, map);
  return !ahead || ahead.front > 20;
}

/** Start pulling round the player: if there is a lane beside this one that may be moved into here, the car's route
    now runs in it, and the lane change is in hand. */
function passPlayer(s: SimState, map: TrafficMap, c: AiCar): void {
  const from = c.route[c.leg]!;
  const link = map.changes.get(from)?.find((x) => c.s >= x.s0 - 2 && c.s + s.tuning.traffic.laneChangeMin < x.s1);
  if (!link) return;
  c.s = (c.s * edge(map, link.to).length) / edge(map, from).length;
  c.route = [...c.route.slice(0, c.leg), link.to];
  for (const k of [...c.changeAt.keys()]) if (k >= c.leg) c.changeAt.delete(k);
  c.committed = -1;
  c.stopNode = -1;
  c.shift = { from, to: link.to, moving: false, sigT: 0, len: 1, done: 0, pass: true };
  extendRoute(s, map, c, false);
}
