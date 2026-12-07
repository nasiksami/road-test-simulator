import type { TrafficTuning } from '../config/tuning';
import type { LaneEdge } from '../world/laneGraph';
import { pointOn, trafficMapFor, type EntryInfo, type TrafficMap } from './trafficMap';
import type { AiCar, AiState, SimState, Tick } from './types';

/* Traffic AI (R6 stage (c1)): cars drive the lane graph's street lanes and turning paths, in the simulation, at the
   fixed 60 Hz step, from their own seeded random stream. Nothing here reads the clock or the screen, so a drive
   replays from seed plus input log, traffic included.

   Each tick, every car first decides its acceleration from the same snapshot of the town, then all of them move:
     - Desired speed: the edge's speed (the limit, the school zone, a turn's curve speed) times the driver's own share
       of it, eased down ahead of a slower edge.
     - Following (IDM, the Intelligent Driver Model): a smooth acceleration that keeps `headway` seconds plus `minGap`
       metres to whatever is ahead: the car ahead on its route, anything else in its swept path (another car, the
       player, the pedestrian), or a line it must stop at. The hardest of these wins. Acceleration changes at most
       `jerk` per second unless a hard stop is needed, so starts and stops are smooth.
     - Stop signs: a full stop with the front bumper behind the line for at least the driver's `stopWait`, then it
       goes when it may.
     - Into an intersection only when it may (`mayEnter`): no car holds a turning path that conflicts with its own, the
       player is not in the box, no car with the right of way is due within the gap it needs, and there is room on
       the far side. Who has the right of way, in this stage: a through street over a stop street, straight on or
       right over a left turn across it, and between stop streets the first to have stopped. Stage (c2) adds the full
       all-way etiquette and yielding to the player; until then, when in doubt it waits.
     - Turn signals on `signalLead` metres before a turn (or while waiting at its line), off once round.
   Cars come in at the town's edges out of the player's sight and leave at the far edge. */

const WHEELBASE = 2.6;
/** How far ahead (m) a car looks for the intersection it is coming to. */
const APPROACH_RANGE = 120;
/** Swept-path check: sample spacing (m) and the clearance either side of the car's own half width (m). */
const SAMPLE_STEP = 1;
const SWEEP_MARGIN = 0.3;
/** In the box, the player in the swept path is braked for only this close (m): contact, not yielding. */
const CONTACT_GAP = 2.5;
/** Spawning: kept clear of other cars by this much (m); tries again every 1.5 to 4 s. */
const SPAWN_CLEAR = 30;
/** Speed under which a car counts as standing (m/s). */
const STILL = 0.05;
/** How the routes turn at an intersection (normalised over the turns the lane allows). */
const TURN_WEIGHTS = { straight: 0.55, right: 0.225, left: 0.225 } as const;

export interface TrafficReport {
  /** AI cars that braked this tick because the player was in their path, with the deceleration needed. */
  brakedForPlayer: { car: AiCar; decel: number }[];
  /** AI cars already past their line in the intersection the player drove into this tick: the player did not yield. */
  enteredOnAi: AiCar[];
  /** True if an AI car and the player collided. The tick stops there. */
  collided: boolean;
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

function edge(map: TrafficMap, id: number): LaneEdge {
  return map.graph.edges[id]!;
}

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

function newCar(s: SimState, route: number[], leg: number, at: number): AiCar {
  const rng = s.aiRng, t = s.tuning.traffic;
  const id = ++s.aiId;
  const cars = s.world.trafficPlan.cars;
  const model = cars[id % cars.length]!;   // the renderer's modelFor(id, models)
  const c: AiCar = {
    id,
    hue: Math.floor(rng() * 8),
    length: model.length,
    width: model.width,
    route, leg, s: at,
    x: 0, z: 0, h: 0, v: 0, a: 0, steer: 0, ay: 0,
    vFactor: 1 - rng() * t.speedSpread,
    headway: t.headway + (rng() - 0.5) * 0.5,
    reaction: t.reactionMin + rng() * Math.max(0, t.reactionMax - t.reactionMin),
    stopWait: t.stopWait + rng() * 0.8,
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

/** The number of cars the town keeps, from the preset in force when the test begins. */
export function trafficTarget(t: TrafficTuning, preset: number): number {
  return Math.round(preset === 0 ? t.carsLow : preset === 1 ? t.carsMedium : t.carsHigh);
}

/** Fill the town at the start of a test: cars already part-way along their routes, on plain lanes away from the
    intersections and the player, spaced out. Nothing pops in: the first frame already shows them. */
export function fillTraffic(s: SimState): void {
  const map = trafficMapFor(s.world);
  const rng = s.aiRng;
  for (let tries = 0; tries < s.aiTarget * 30 && s.ai.length < s.aiTarget; tries++) {
    const src = map.sources[Math.floor(rng() * map.sources.length)]!;
    const route = planRoute(map, src.id, rng);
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

/** Bring one car in at a town edge the player cannot see from where they are. */
function trySpawn(s: SimState, map: TrafficMap): void {
  const rng = s.aiRng, t = s.tuning.traffic;
  const ok = map.sources.filter((n) => Math.hypot(n.x - s.car.x, n.z - s.car.z) > t.spawnDistance
    && s.ai.every((o) => Math.hypot(o.x - n.x, o.z - n.z) > SPAWN_CLEAR));
  if (ok.length === 0) return;
  const src = ok[Math.floor(rng() * ok.length)]!;
  const route = planRoute(map, src.id, rng);
  if (route.length === 0) return;
  const c = newCar(s, route, 0, 0);
  const first = edge(map, route[0]!);
  c.v = Math.min(first.speed, first.schoolZone ? map.graph.schoolSpeed : Infinity) * c.vFactor * 0.9;
  s.ai.push(c);
  s.aiStats.spawned++;
}

// --- Looking ahead -------------------------------------------------------------------------------------------------

/** The next turning path on a car's route within range: its leg, the entry it starts from, and the distance from the
    car's centre to that entry. On a turning path already: that one, at distance 0 or less. */
interface Approach { leg: number; turn: number; entry: EntryInfo; dist: number }

function approachOf(map: TrafficMap, c: AiCar): Approach | null {
  let d = -c.s;
  for (let k = c.leg; k < c.route.length && d < APPROACH_RANGE; k++) {
    const e = edge(map, c.route[k]!);
    if (e.kind === 'turn') {
      const entry = map.entries.get(e.from);
      return entry ? { leg: k, turn: e.id, entry, dist: d } : null;
    }
    d += e.length;
  }
  return null;
}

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

/** Priority of an approach and turn: 2 through street straight on or right, 1 left across from a through street, 0 any
    move from a stop. */
const priority = (entry: EntryInfo, turn: LaneEdge): number => (entry.stops ? 0 : turn.turn === 'left' ? 1 : 2);

function gapFor(turn: LaneEdge, t: TrafficTuning): number {
  return turn.turn === 'left' ? t.gapLeft : turn.turn === 'right' ? t.gapRight : t.gapStraight;
}

/** Is the player inside an intersection's box (with a margin)? */
function playerInBox(s: SimState, map: TrafficMap, id: string, margin: number): boolean {
  const b = map.boxes.get(id)!;
  return Math.abs(s.car.x - b.x) < b.hx + margin && Math.abs(s.car.z - b.z) < b.hz + margin;
}

/** The player heading into an intersection: their approach's entry and seconds to the box, or null. */
function playerApproach(s: SimState, map: TrafficMap, id: string): { stops: boolean; eta: number } | null {
  const c = s.car;
  if (c.v < 1) return null;
  const fx = Math.sin(c.h), fz = -Math.cos(c.h);
  let best: { stops: boolean; eta: number } | null = null;
  for (const e of map.entries.values()) {
    if (e.intersection !== id || e.dx * fx + e.dz * fz < 0.7) continue;
    const rx = e.node.x - c.x, rz = e.node.z - c.z;
    const along = rx * e.dx + rz * e.dz, side = Math.abs(rx * -e.dz + rz * e.dx);
    if (along < -2 || along > APPROACH_RANGE || side > 3) continue;
    const eta = Math.max(0, along - s.world.vehicle.length / 2) / c.v;
    if (!best || eta < best.eta) best = { stops: e.stops, eta };
  }
  return best;
}

/** The player moving off from, or through, an entry of intersection `id` (or already in its box). */
function playerMovingIn(s: SimState, map: TrafficMap, id: string): boolean {
  const c = s.car;
  if (c.v < 0.3) return false;
  if (playerInBox(s, map, id, 0)) return true;
  const fx = Math.sin(c.h), fz = -Math.cos(c.h);
  const half = s.world.vehicle.length / 2;
  for (const e of map.entries.values()) {
    if (e.intersection !== id || e.dx * fx + e.dz * fz < 0.7) continue;
    const rx = e.node.x - c.x, rz = e.node.z - c.z;
    const front = rx * e.dx + rz * e.dz - half, side = Math.abs(rx * -e.dz + rz * e.dx);
    if (side < 3 && front > -1.5 && front < 6) return true;
  }
  return false;
}

/** Past its line: an AI car whose front is over the stop line of the turn it has taken, or on that turn. */
function pastLine(c: AiCar, ap: Approach | null): boolean {
  if (c.committed < 0) return false;
  if (c.route[c.leg] === c.committed) return true;
  return !!ap && ap.turn === c.committed && ap.dist - c.length / 2 < 0;
}

/** The box (id) the player's car is in, or null. */
function playerBoxId(s: SimState, map: TrafficMap): string | null {
  for (const id of map.boxes.keys()) if (playerInBox(s, map, id, 0)) return id;
  return null;
}

/** How long (s) an AI car ready to go waits for a player who stopped first but does not move (they are waving it on). */
const PLAYER_FIRST_PATIENCE = 4;

/** Track the stop line the player stands at, and since when (s.aiPlayerStop). */
function watchPlayerStop(s: SimState, map: TrafficMap): void {
  const c = s.car;
  const fx = Math.sin(c.h), fz = -Math.cos(c.h);
  const half = s.world.vehicle.length / 2;
  let at: number | null = null;
  for (const e of map.entries.values()) {
    if (!e.stops || e.dx * fx + e.dz * fz < 0.7) continue;
    const rx = e.node.x - c.x, rz = e.node.z - c.z;
    const front = rx * e.dx + rz * e.dz - half, side = Math.abs(rx * -e.dz + rz * e.dx);
    if (side < 3 && front > -1.5 && front < 5) { at = e.node.id; break; }
  }
  if (at === null) { s.aiPlayerStop = null; return; }
  if (Math.abs(c.v) < 0.3 && s.aiPlayerStop?.node !== at) s.aiPlayerStop = { node: at, t: s.t };
}

/** May car c take turning path `turn` now? See the header for the rules. */
function mayEnter(s: SimState, map: TrafficMap, c: AiCar, ap: Approach, approaches: Map<AiCar, Approach | null>): boolean {
  const t = s.tuning.traffic;
  const turn = edge(map, ap.turn);
  const conf = map.conflicts.get(ap.turn)!;
  const mine = priority(ap.entry, turn);
  const gap = gapFor(turn, t);
  for (const o of s.ai) {
    if (o === c) continue;
    if (o.committed >= 0) {
      if (conf.has(o.committed)) return false;
      continue;
    }
    const oa = approaches.get(o);
    if (!oa || oa.entry.intersection !== ap.entry.intersection || !conf.has(oa.turn)) continue;
    const theirs = priority(oa.entry, edge(map, oa.turn));
    const eta = Math.max(0, oa.dist - o.length / 2) / Math.max(o.v, 1);
    if (theirs > mine) {
      if (eta < gap) return false;
    } else if (theirs === mine) {
      if (mine === 0) {
        if (o.stopNode === oa.entry.node.id && o.stopT >= o.stopWait && (o.arrivedT < c.arrivedT || (o.arrivedT === c.arrivedT && o.id < c.id))) return false;
      } else {
        const etaMine = Math.max(0, ap.dist - c.length / 2) / Math.max(c.v, 1);
        if (eta < etaMine || (eta === etaMine && o.id < c.id)) return false;
      }
    }
  }
  if (playerInBox(s, map, ap.entry.intersection, 1)) return false;
  if (playerMovingIn(s, map, ap.entry.intersection)) return false;
  // The player stopped at another stop line here before this car did: they go first (their way is not known, so any
  // way counts as crossing), unless they then sit still past the patience (waving it on).
  const ps = s.aiPlayerStop;
  if (mine === 0 && ps && ps.node !== ap.entry.node.id && map.entries.get(ps.node)?.intersection === ap.entry.intersection
    && ps.t <= c.arrivedT && s.t - (c.arrivedT + c.stopWait) < PLAYER_FIRST_PATIENCE) return false;
  const pa = playerApproach(s, map, ap.entry.intersection);
  if (pa) {
    const theirs = pa.stops ? 0 : 2;
    // A player with the right of way, due within the gap; or one rolling into the box from a stop: wait.
    if ((theirs > mine && pa.eta < gap) || (theirs === mine && pa.eta < 3)) return false;
  }
  // Room on the far side: never stop in the box behind a queue.
  let base = 0;   // from the end of the turning path to the start of edge k
  for (let k = ap.leg + 1; k < c.route.length && base < c.length + 4; k++) {
    const id = c.route[k]!;
    for (const o of s.ai) {
      if (o === c || o.route[o.leg] !== id) continue;
      if (base + o.s - o.length / 2 < c.length + 3 && o.v < 2) return false;
    }
    base += edge(map, id).length;
  }
  return true;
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
  const report: TrafficReport = { brakedForPlayer: [], enteredOnAi: [], collided: false };

  s.aiSpawnT -= dt;
  if (s.aiSpawnT <= 0) {
    if (s.ai.length < s.aiTarget) trySpawn(s, map);
    // Short of cars: try again soon; otherwise check now and then.
    s.aiSpawnT = s.ai.length < s.aiTarget ? 0.5 + s.aiRng() * 1.0 : 2 + s.aiRng() * 2;
  }

  // Who is on which edge, and where everyone is heading, from this tick's snapshot.
  const onEdge = new Map<number, AiCar[]>();
  for (const o of s.ai) {
    const id = o.route[o.leg]!;
    const list = onEdge.get(id);
    if (list) list.push(o); else onEdge.set(id, [o]);
  }
  const approaches = new Map<AiCar, Approach | null>();
  for (const o of s.ai) approaches.set(o, approachOf(map, o));
  watchPlayerStop(s, map);
  // The player driving into a box that an AI car is already crossing: that car keeps going; the player failed to yield.
  const box = playerBoxId(s, map);
  if (box !== null && box !== s.aiPlayerBox && s.car.v > 0.3) {
    for (const o of s.ai) {
      const oa = approaches.get(o) ?? null;
      const ent = o.committed >= 0 ? map.entries.get(edge(map, o.committed).from) : undefined;
      if (ent?.intersection === box && pastLine(o, oa)) report.enteredOnAi.push(o);
    }
  }
  s.aiPlayerBox = box;
  const player = playerObb(s);
  const ped = s.ped;

  // Decided in order: a car that takes the box this tick is already in the box for the cars after it.
  const commands: Command[] = s.ai.map((c) => decide(s, map, t, dt, c, onEdge, approaches, player, ped));

  for (let k = s.ai.length - 1; k >= 0; k--) {
    const c = s.ai[k]!;
    const cmd = commands[k]!;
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

    let gone = false;
    while (c.s > edge(map, c.route[c.leg]!).length) {
      c.s -= edge(map, c.route[c.leg]!).length;
      if (edge(map, c.route[c.leg]!).id === c.committed) c.committed = -1;
      c.leg++;
      if (c.leg >= c.route.length) { gone = true; break; }
    }
    const outOfSight = Math.hypot(c.x - s.car.x, c.z - s.car.z) > t.spawnDistance * 0.6;
    if (gone) {
      s.ai.splice(k, 1);
      s.aiStats.arrived++;
      continue;
    }
    if (c.stillT > t.stuckDespawn && outOfSight) {
      s.ai.splice(k, 1);
      s.aiStats.stuck++;
      continue;
    }
    place(map, c);
    c.signal = signalFor(map, c, t);
  }

  // Collisions with the player (the AI never drives into them; the player can drive into it).
  for (const c of s.ai) {
    if (obbOverlap(aiObb(c), player)) { report.collided = true; break; }
  }
  return report;
}

/** Turn signal: on before a left or right turn (or while waiting at its line), until round it. */
function signalFor(map: TrafficMap, c: AiCar, t: TrafficTuning): -1 | 0 | 1 {
  let d = -c.s;
  for (let k = c.leg; k < c.route.length && d < t.signalLead; k++) {
    const e = edge(map, c.route[k]!);
    if (e.kind === 'turn') return e.turn === 'left' ? -1 : e.turn === 'right' ? 1 : 0;
    d += e.length;
  }
  return 0;
}

function decide(s: SimState, map: TrafficMap, t: TrafficTuning, dt: number, c: AiCar, onEdge: Map<number, AiCar[]>,
  approaches: Map<AiCar, Approach | null>, player: Obb, ped: SimState['ped']): Command {
  const v = c.v;
  const range = Math.max(25, Math.min(90, 15 + v * 3 + (v * v) / (2 * t.comfortBrake)));
  const v0 = desiredSpeed(map, c, t, range);
  const A = v < 4 ? t.startAccel : t.accel, B = t.comfortBrake;
  const front = c.length / 2;
  let a = idm(v, v0, Infinity, 0, A, B, c.headway, t.minGap);
  let state: AiState = edge(map, c.route[c.leg]!).turn && edge(map, c.route[c.leg]!).turn !== 'straight' ? 'turning' : 'cruising';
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

  // Past its line a car clears the intersection: it does not slow or yield for the player there, and stops only short
  // of actually driving into their car.
  const inBox = pastLine(c, approaches.get(c) ?? null);

  // 2. Anything else in the swept path: another car, the player, the pedestrian (and its next 3 s of walking).
  const near = s.ai.filter((o) => o !== c && !leaders.has(o) && Math.hypot(o.x - c.x, o.z - c.z) < range + 8);
  const playerNear = Math.hypot(player.x - c.x, player.z - c.z) < range + 8;
  const pedNear = ped && Math.hypot(ped.x - c.x, ped.z - c.z) < range + 8 && (ped.moving || ped.wait < 1.5);
  if (near.length || playerNear || pedNear) {
    const reach = c.width / 2 + SWEEP_MARGIN;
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
      if (playerNear && !playerHit && pointObbDistance(p.x, p.z, player) < reach && (!inBox || dist - front < CONTACT_GAP)) {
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
  // Committed but still behind its line, and the player moves off at this intersection: hold back after all, if it can
  // stop comfortably before the line. Over the line (or too close to stop), it goes on and clears.
  if (ap && c.committed === ap.turn && !inBox && playerMovingIn(s, map, ap.entry.intersection)) {
    const toLine = ap.dist - front - 0.3;
    if (toLine > (v * v) / (2 * t.comfortBrake * 1.5) - 0.2) c.committed = -1;
  }
  if (ap && c.committed !== ap.turn && ap.dist > 0) {
    const toLine = ap.dist - front - 0.3;        // front bumper this far from 0.3 m behind the line
    const atLine = toLine < 1.2 && v < 0.1;
    let hold = false;
    if (ap.entry.stops) {
      if (c.stopNode !== ap.entry.node.id) {
        hold = true;
        if (atLine) { c.stopNode = ap.entry.node.id; c.stopT = 0; c.arrivedT = s.t; }
      } else {
        if (atLine) c.stopT += dt;
        if (c.stopT < c.stopWait || !mayEnter(s, map, c, ap, approaches)) hold = true;
        else c.committed = ap.turn;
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
