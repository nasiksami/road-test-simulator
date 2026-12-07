import type { TrafficTuning } from '../config/tuning';
import type { LaneEdge } from '../world/laneGraph';
import {
  aiAheadOfPlayer, aiMover, approachOf, edgeOf as edge, pastLine, playerBoxId, playerEntryAhead, playerInBox, playerMover, whoFirst,
  type Approach,
} from './rightOfWay';
import { pointOn, trafficMapFor, type TrafficMap } from './trafficMap';
import type { AiCar, AiMistake, AiState, SimState, Tick } from './types';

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
   small habit (the difficulty's mistake rate), none of which can cause a crash. */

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
    stopNode: -1, stopT: 0, arrivedT: 0, committed: -1, goT: 0, stillT: 0, penalized: false,
  };
  place(trafficMapFor(s.world), c);
  return c;
}

function place(map: TrafficMap, c: AiCar): void {
  const p = pointOn(map, c.route[c.leg]!, c.s);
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
  const map = trafficMapFor(s.world);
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
  const gap = gapFor(c, turn, t, ready);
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
  const map = trafficMapFor(s.world);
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
  const onEdge = new Map<number, AiCar[]>();
  for (const o of s.ai) {
    if (o.mode !== 'drive') continue;
    const id = o.route[o.leg]!;
    const list = onEdge.get(id);
    if (list) list.push(o); else onEdge.set(id, [o]);
  }
  const approaches = new Map<AiCar, Approach | null>();
  for (const o of s.ai) approaches.set(o, approachOf(map, o));
  watchPlayer(s, map);
  // The player driving into a box: did they go ahead of a car with the right of way, or into one already crossing it?
  // Judged with the boldest gap any driver accepts (gapMin): the same judgement the AI drives by.
  const box = playerBoxId(s, map);
  if (box !== null && box !== s.aiPlayerBox && Math.abs(s.car.v) > 0.3) {
    report.failedToYield.push(...aiAheadOfPlayer(s, map, box, t.gapMin, approaches));
  }
  s.aiPlayerBox = box;
  const player = playerObb(s);
  const ped = s.ped;

  // Decided in order: a car that takes the box this tick is already in the box for the cars after it.
  const commands: Command[] = s.ai.map((c) => (c.mode === 'drive' ? decide(s, map, t, dt, c, onEdge, approaches, player, ped) : standing(s, map, dt, c)));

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
    const outOfSight = Math.hypot(c.x - s.car.x, c.z - s.car.z) > t.spawnDistance * 0.6;
    if (c.stillT > t.stuckDespawn && outOfSight) {
      if (c.space >= 0) s.spacesTaken.delete(c.space);
      s.ai.splice(k, 1);
      s.aiStats.stuck++;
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

function decide(s: SimState, map: TrafficMap, t: TrafficTuning, dt: number, c: AiCar, onEdge: Map<number, AiCar[]>,
  approaches: Map<AiCar, Approach | null>, player: Obb, ped: SimState['ped']): Command {
  const v = c.v;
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
    for (const o of onEdge.get(id) ?? []) {
      if (o === c) continue;
      const along = d + o.s;
      if (along <= 0) continue;
      leaders.add(o);
      consider(along - front - o.length / 2, o.v, 'following');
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

  // Past its line a car clears the intersection: it does not slow or yield for the player there, and brakes only at the
  // last moment if the player physically blocks it (rule 3). Anywhere else the player in its path is braked for as for
  // anything else, up to the grip limit (rule 2). Contact is always avoided (rule 1).
  const inBox = pastLine(c, approaches.get(c) ?? null);
  const lastMoment = (v * v) / (2 * t.maxBrake) + 1.0;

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
    const seen = new Set<AiCar>();
    let playerHit = false, pedHit = false;
    let leg = c.leg, sOn = c.s + front + 0.5;
    for (let dist = front + 0.5; dist < range; dist += SAMPLE_STEP, sOn += SAMPLE_STEP) {
      while (leg < c.route.length && sOn > edge(map, c.route[leg]!).length) { sOn -= edge(map, c.route[leg]!).length; leg++; }
      if (leg >= c.route.length) break;
      const p = pointOn(map, c.route[leg]!, sOn);
      for (const o of near) {
        if (seen.has(o) || pointObbDistance(p.x, p.z, aiObb(o)) > reach) continue;
        seen.add(o);
        consider(dist - front, Math.max(0, o.v * Math.cos(o.h - p.h)), 'following');
      }
      if (playerNear && !playerHit && (!inBox || dist - front < lastMoment) && playerThere(p, dist)) {
        playerHit = true;
        consider(dist - front, Math.max(0, s.car.v * Math.cos(s.car.h - p.h)), 'following', true);
      }
      if (pedNear && !pedHit && ped) {
        const walk = Math.max(ped.v, 1.3) * 3 * ped.dir;
        // Distance from the sample to the pedestrian's next 3 s along the crosswalk (x).
        const px = Math.max(Math.min(p.x, Math.max(ped.x, ped.x + walk)), Math.min(ped.x, ped.x + walk));
        if (Math.hypot(p.x - px, p.z - ped.z) < reach + 0.5) { pedHit = true; consider(Math.max(0.1, dist - front - 1.5), 0, 'holding', false, dist - front - 1.5); }
      }
    }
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
  }

  // A standing car moves off only after its reaction time.
  if (v <= STILL && a > 0) {
    c.goT += dt;
    if (c.goT < c.reaction) a = 0;
  } else if (v > STILL) c.goT = 0;
  return { a: Math.max(-t.maxBrake, a), state, byPlayer, room };
}
