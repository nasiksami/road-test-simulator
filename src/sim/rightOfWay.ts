import type { LaneEdge, Turn } from '../world/laneGraph';
import { insideHull, type EntryInfo, type TrafficMap } from './trafficMap';
import type { AiCar, SimState } from './types';

/* Right of way at an intersection (R6 stage (c2)): one judgement, used by the traffic AI to decide whom it lets go
   first, by the examiner to decide when the player failed to yield, and by the scripted test drivers. So the AI and
   the examiner never disagree.

   Who goes first, between two road users whose paths through the box cross or merge:
     1. One already in the box (over its line) has it.
     2. A through street before a yield sign, and a yield sign before a stop sign.
     3. Both on the through street: a left turn gives way to oncoming traffic going straight on or right; otherwise the
        one on the right goes first.
     4. Both from a stop: the first to stop goes first. Stopped together (within SIMULTANEOUS seconds): facing each
        other, a left turn gives way; otherwise the one on the right goes first. A stand-off (four cars each with a car
        on its right) is broken by the caller: after its patience a car falls back to first-stopped, then lowest id.
     5. No sign or signal at all (an uncontrolled intersection, street worlds): as 3, so the one on the right goes
        first. The caller breaks a stand-off there too.
   A signal with no lights yet is driven as an all-way stop (`EntryInfo.scored` is false there: the player is not
   marked at it).
   Two on the same approach lane are a queue, not a conflict.

   When the player breaks it (decided by the user, 2026-12-07):
     - The AI never causes a collision: avoiding contact always wins.
     - A car still on its approach (not yet at or over its line) brakes hard, up to the grip limit.
     - A car already in the box keeps clearing it; it brakes only at the last moment if the player physically blocks it.
     - Either way the player gets the yield fault (`playerFailedToYield`). */

/** Stopped this close together (s) counts as at the same time. */
export const SIMULTANEOUS = 1.0;
/** How far ahead (m) a car or the player is looked for on the way into an intersection. */
export const APPROACH_RANGE = 120;

export type Move = Turn;

/** One road user at an intersection. */
export interface Mover {
  entry: EntryInfo;
  /** The turning path it will take (edge id), or -1 if not known. */
  turn: number;
  move: Move;
  /** When it came to rest at its stop line (sim time), or null if it has not. */
  stoppedAt: number | null;
  /** Over its line, in the box. */
  inBox: boolean;
  /** Seconds until its front reaches its line (0 at it). */
  eta: number;
  /** Tie-break id: lower first. The player is -1. */
  id: number;
}

// --- Where the AI cars are ---------------------------------------------------------------------------------------------

export function edgeOf(map: TrafficMap, id: number): LaneEdge {
  return map.graph.edges[id]!;
}

/** The next turning path on a car's route within range: its leg, the entry it starts from, and the distance from the
    car's centre to that entry. On a turning path already: that one, at distance 0 or less. */
export interface Approach { leg: number; turn: number; entry: EntryInfo; dist: number }

export function approachOf(map: TrafficMap, c: AiCar): Approach | null {
  if (c.mode !== 'drive') return null;
  let d = -c.s;
  for (let k = c.leg; k < c.route.length && d < APPROACH_RANGE; k++) {
    const e = edgeOf(map, c.route[k]!);
    if (e.kind === 'turn') {
      const entry = map.entries.get(e.from);
      return entry ? { leg: k, turn: e.id, entry, dist: d } : null;
    }
    d += e.length;
  }
  return null;
}

/** Past its line: an AI car whose front is over the line of the turning path it has taken, or on that path. */
export function pastLine(c: AiCar, ap: Approach | null): boolean {
  if (c.committed < 0) return false;
  if (c.route[c.leg] === c.committed) return true;
  return !!ap && ap.turn === c.committed && ap.dist - c.length / 2 < 0;
}

/** An AI car as a Mover at its next intersection (null if none ahead). */
export function aiMover(map: TrafficMap, c: AiCar, ap: Approach | null): Mover | null {
  if (!ap) return null;
  const turn = edgeOf(map, ap.turn);
  return {
    entry: ap.entry,
    turn: ap.turn,
    move: turn.turn ?? 'straight',
    stoppedAt: c.stopNode === ap.entry.node.id ? c.arrivedT : null,
    inBox: pastLine(c, ap),
    eta: Math.max(0, ap.dist - c.length / 2) / Math.max(c.v, 1),
    id: c.id,
  };
}

// --- Where the player is -----------------------------------------------------------------------------------------------

export function playerInBox(s: SimState, map: TrafficMap, id: string, margin: number): boolean {
  const b = map.boxes.get(id)!;
  if (Math.abs(s.car.x - b.x) >= b.hx + margin || Math.abs(s.car.z - b.z) >= b.hz + margin) return false;
  return b.hull ? insideHull(b.hull, s.car.x, s.car.z, margin) : true;
}

/** The box (id) the player's car is in, or null. */
export function playerBoxId(s: SimState, map: TrafficMap): string | null {
  for (const id of map.boxes.keys()) if (playerInBox(s, map, id, 0)) return id;
  return null;
}

/** The entry the player is driving up to: lined up with it (within 3 m sideways, facing into the box) and no more than
    APPROACH_RANGE before it (or up to 2 m past it). Its node id and the distance from the player's front to the line. */
export function playerEntryAhead(s: SimState, map: TrafficMap): { entry: EntryInfo; front: number } | null {
  const c = s.car;
  // Asked many times a tick (once for every car that weighs the player up): the answer for this pose is kept.
  const kept = aheadMemo.get(s);
  if (kept && kept.map === map && kept.x === c.x && kept.z === c.z && kept.h === c.h) return kept.ahead;
  const fx = Math.sin(c.h), fz = -Math.cos(c.h);
  const half = s.world.vehicle.length / 2;
  let best: { entry: EntryInfo; front: number } | null = null, bestSide = Infinity;
  for (const e of map.entries.values()) {
    if (e.dx * fx + e.dz * fz < 0.7) continue;
    const rx = e.node.x - c.x, rz = e.node.z - c.z;
    const front = rx * e.dx + rz * e.dz - half, side = Math.abs(rx * -e.dz + rz * e.dx);
    if (side > 3 || front < -2 - half || front > APPROACH_RANGE) continue;
    // Two lanes of one approach end side by side (street worlds): the lane the player is in.
    if (!best || front < best.front - (map.local ? 0.5 : 0) || (map.local !== undefined && front < best.front + 0.5 && side < bestSide)) { best = { entry: e, front }; bestSide = side; }
  }
  aheadMemo.set(s, { map, x: c.x, z: c.z, h: c.h, ahead: best });
  return best;
}

const aheadMemo = new WeakMap<SimState, { map: TrafficMap; x: number; z: number; h: number; ahead: { entry: EntryInfo; front: number } | null }>();

/** The player's turning path from an entry: the way they signal (left or right), else straight on. */
function playerTurn(s: SimState, map: TrafficMap, entry: EntryInfo): LaneEdge | undefined {
  const want: Move = s.signal < 0 ? 'left' : s.signal > 0 ? 'right' : 'straight';
  const turns = map.out[entry.node.id]!.filter((e) => e.kind === 'turn');
  return turns.find((e) => e.turn === want) ?? turns.find((e) => e.turn === 'straight') ?? turns[0];
}

/** The player as a Mover at intersection `id` (null if they are not coming to it or in it). In the box, their way is
    the one they came in by (`aiPlayerEntry`). */
export function playerMover(s: SimState, map: TrafficMap, id: string): Mover | null {
  const ahead = playerEntryAhead(s, map);
  let entry: EntryInfo | undefined;
  let inBox = false, front = 0;
  if (ahead && ahead.entry.intersection === id && ahead.front > 0) {
    entry = ahead.entry;
    front = ahead.front;
  } else if (playerInBox(s, map, id, 0)) {
    entry = s.aiPlayerEntry !== null ? map.entries.get(s.aiPlayerEntry) : undefined;
    if (!entry || entry.intersection !== id) entry = ahead?.entry.intersection === id ? ahead.entry : undefined;
    inBox = true;
  }
  if (!entry) return null;
  const turn = playerTurn(s, map, entry);
  const stop = s.aiPlayerStop;
  return {
    entry,
    turn: turn?.id ?? -1,
    move: turn?.turn ?? 'straight',
    stoppedAt: stop && stop.node === entry.node.id ? stop.t : null,
    inBox,
    eta: inBox ? 0 : Math.max(0, front) / Math.max(Math.abs(s.car.v), 0.5),
    id: -1,
  };
}

// --- The judgement -----------------------------------------------------------------------------------------------------

export function conflicting(map: TrafficMap, a: Mover, b: Mover): boolean {
  if (a.entry.node.id === b.entry.node.id) return false;
  if (a.turn < 0 || b.turn < 0) return true;
  return map.conflicts.get(a.turn)?.has(b.turn) ?? true;
}

const opposite = (a: Mover, b: Mover): boolean => a.entry.dx * b.entry.dx + a.entry.dz * b.entry.dz < -0.7;
/** Does b come from a's right? (b drives toward a's left.) a's right is (-dz, dx). */
const fromRight = (a: Mover, b: Mover): boolean => b.entry.dx * -a.entry.dz + b.entry.dz * a.entry.dx < -0.7;

/** Who goes first between a and b: 'a', 'b', 'tie' (the rules do not say; lower id first, or the caller breaks it), or
    null if their paths do not meet. `fifo`: break stopped-together ties by who stopped first, then id (the stand-off
    breaker). */
export function whoFirst(map: TrafficMap, a: Mover, b: Mover, fifo = false): 'a' | 'b' | 'tie' | null {
  if (!conflicting(map, a, b)) return null;
  if (a.inBox !== b.inBox) return a.inBox ? 'a' : 'b';
  if (a.inBox) return 'tie';
  if (a.entry.stops !== b.entry.stops) return a.entry.stops ? 'b' : 'a';
  if (a.entry.gives !== b.entry.gives) return a.entry.gives ? 'b' : 'a';
  if (a.entry.stops) {
    if ((a.stoppedAt === null) !== (b.stoppedAt === null)) return a.stoppedAt !== null ? 'a' : 'b';
    if (a.stoppedAt !== null && b.stoppedAt !== null && Math.abs(a.stoppedAt - b.stoppedAt) > SIMULTANEOUS) return a.stoppedAt < b.stoppedAt ? 'a' : 'b';
    if (fifo) return a.stoppedAt !== null && b.stoppedAt !== null && a.stoppedAt !== b.stoppedAt ? (a.stoppedAt < b.stoppedAt ? 'a' : 'b') : 'tie';
  }
  if (opposite(a, b)) {
    if (a.move === 'left' && b.move !== 'left') return 'b';
    if (b.move === 'left' && a.move !== 'left') return 'a';
    return 'tie';
  }
  if (fromRight(a, b)) return 'b';
  if (fromRight(b, a)) return 'a';
  return 'tie';
}

/** Does AI car o, coming to its line, claim the box ahead of the player now? It has the right of way over them and is
    really there: a through car due within `window` seconds, or a car that stopped at its line. */
function claimsAhead(map: TrafficMap, o: AiCar, om: Mover, pm: Mover, window: number): boolean {
  if (om.inBox) return conflicting(map, om, pm);
  const w = whoFirst(map, om, pm);
  if (w !== 'a') return false;
  if (!om.entry.stops) return om.eta < window;
  return om.stoppedAt !== null && o.v < 0.5;
}

/** The AI cars at the player's intersection that have the box ahead of them right now: already in it on a path that
    meets theirs, or with the right of way and there (`claimsAhead`). `window`: how soon (s) a through car must be due to
    count. The examiner uses the boldest gap a driver accepts (gapMin): taking a smaller one is failing to yield. */
export function aiAheadOfPlayer(s: SimState, map: TrafficMap, id: string, window: number, approaches: Map<AiCar, Approach | null>): AiCar[] {
  const pm = playerMover(s, map, id);
  if (!pm) return [];
  const asOutside = { ...pm, inBox: false };
  const out: AiCar[] = [];
  for (const o of s.ai) {
    const ap = approaches.get(o) ?? null;
    if (!ap || ap.entry.intersection !== id) continue;
    const om = aiMover(map, o, ap);
    if (om && claimsAhead(map, o, om, asOutside, window)) out.push(o);
  }
  return out;
}

/** For the scripted test drivers: may the player go from where they stand now, judged as the examiner will? `margin`
    (s): how far off a through car must be (a careful driver leaves more than the examiner's minimum). */
export function playerMayGo(s: SimState, map: TrafficMap, margin: number): boolean {
  const ahead = playerEntryAhead(s, map);
  if (!ahead) return true;
  const approaches = new Map<AiCar, Approach | null>();
  for (const o of s.ai) approaches.set(o, approachOf(map, o));
  return aiAheadOfPlayer(s, map, ahead.entry.intersection, margin, approaches).length === 0;
}
