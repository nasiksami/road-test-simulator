import { describe, expect, it } from 'vitest';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, step, FIXED_DT, NO_INPUT, type AiCar, type SimState } from '../src/sim';
import { activeCars, aiObb, obbOverlap, planRoute, trafficTarget, type Obb } from '../src/sim/traffic';
import { pointOn, trafficMapFor, type EntryInfo } from '../src/sim/trafficMap';
import { approachOf } from '../src/sim/rightOfWay';
import type { LaneEdge } from '../src/world/laneGraph';
import { defaultTuning } from '../src/config/tuning';
import { phase0World } from '../src/world';
import { selectDrive } from './drivers';

/* R6 stages (c1) and (c2): the traffic AI soak. The player sits parked at the start curb (in Park, holding the brake) while the
   town's traffic runs for minutes, over many seeds. Every tick it checks that no two cars overlap and nothing is NaN;
   over the run, that no car is stuck, that every car leaves cleanly, that stop lines are obeyed, that braking is
   smooth, and that indicators come on before turns. Each checker is also shown failing on a broken case.
   (c2): drivers with a small habit (AiCar.mistake) are held to that habit instead: a rolling stop still slows right
   down, a stop past the line is still a full stop no more than a metre over, a late signal is still on at the turn.
   Parked cars (the town's and the AI's) count for overlaps. */

const map = trafficMapFor(phase0World);
/** An intersection with a stop at every way in. */
const ALL_WAY = [...map.boxes.keys()].find((id) => {
  const es = [...map.entries.values()].filter((e) => e.intersection === id);
  return es.length >= 4 && es.every((e) => e.stops);
})!;
const HOLD = { ...NO_INPUT, brake: 1 };
/** The sim ends the test at 420 s; each soak run stops short of that. */
const RUN_S = 400;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** Traffic difficulty: 0 Easy, 1 Normal (the default), 2 Busy. */
function sim(seed: number, cars?: number, difficulty = 1): SimState {
  const tuning = defaultTuning();
  tuning.traffic.difficulty = difficulty;
  const s = createSim({ seed, world: phase0World, rules: saskatchewan, trafficCars: cars, tuning });
  startSim(s);
  return s;
}

/** Every pair of cars that overlap now (ids). With `s`, also every AI car over one of the town's parked cars (its
    id with the space index, negated less one). */
export function overlaps(cars: readonly AiCar[], s?: SimState): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) if (obbOverlap(aiObb(cars[i]!), aiObb(cars[j]!))) out.push([cars[i]!.id, cars[j]!.id]);
  }
  if (s) {
    for (const c of cars) {
      for (const p of s.parked) {
        if (Math.abs(p.x - c.x) > 6 || Math.abs(p.z - c.z) > 6) continue;
        const box: Obb = { x: p.x, z: p.z, h: p.heading, hl: p.length / 2, hw: p.width / 2 };
        if (obbOverlap(aiObb(c), box)) out.push([c.id, -1 - (p.space ?? 0)]);
      }
    }
  }
  return out;
}

/** Watches stop lines. For each car on a lane coming to a stop-sign entry: the front bumper must never pass the line
    before the car has stood still with its front behind the line for at least `minStop` seconds. */
export class StopLineWatch {
  readonly violations: string[] = [];
  readonly stops: number[] = [];
  private readonly stood = new Map<number, number>();
  private readonly lastLeg = new Map<number, number>();
  private readonly slowest = new Map<number, number>();
  constructor(private readonly minStop: number) {}

  /** Distance from the front bumper to the stop line ahead (positive: behind it), or null if no stop line is next. */
  static frontToLine(c: AiCar): number | null {
    let d = -c.s;
    for (let k = c.leg; k < c.route.length && d < 60; k++) {
      const e = map.graph.edges[c.route[k]!]!;
      if (e.kind === 'turn') {
        const entry = map.entries.get(e.from);
        return entry?.stops ? d - c.length / 2 : null;
      }
      d += e.length;
    }
    return null;
  }

  tick(cars: readonly AiCar[], dt: number): void {
    for (const c of cars) {
      const prevLeg = this.lastLeg.get(c.id);
      this.lastLeg.set(c.id, c.leg);
      const onTurn = map.graph.edges[c.route[c.leg]!]!.kind === 'turn';
      if (onTurn) {
        // Just went in: check it had stopped (a rolling stop: slowed to a crawl at the line).
        if (prevLeg !== undefined && prevLeg !== c.leg) {
          const entry = map.entries.get(map.graph.edges[c.route[c.leg]!]!.from);
          if (entry?.stops) {
            const stood = this.stood.get(c.id) ?? 0;
            this.stops.push(stood);
            if (c.mistake === 'rollingStop') {
              if ((this.slowest.get(c.id) ?? Infinity) > 3.6) this.violations.push(`car ${c.id} (rolling stop) went through node ${entry.node.id} at ${this.slowest.get(c.id)?.toFixed(2)} m/s`);
            } else if (stood < this.minStop) this.violations.push(`car ${c.id} went through the stop at node ${entry.node.id} after standing ${stood.toFixed(2)} s`);
          }
          this.slowest.delete(c.id);
        }
        this.stood.set(c.id, 0);
        continue;
      }
      const f = StopLineWatch.frontToLine(c);
      if (f === null) { this.stood.set(c.id, 0); continue; }
      // The front bumper passing the line counts once the car is past it while still on the approach (it may roll
      // up to the line, not over it). A centimetre of numerical slack.
      // A driver who stops past the line stops no more than a metre over it.
      const over = c.mistake === 'pastLine' ? 1.0 : 0.01;
      if (f < -over && c.committed < 0) this.violations.push(`car ${c.id} front ${(-f).toFixed(2)} m over a stop line without having gone`);
      if (f < 4) this.slowest.set(c.id, Math.min(this.slowest.get(c.id) ?? Infinity, c.v));
      if (c.v < 0.1 && f >= -over && f < 1.5) this.stood.set(c.id, (this.stood.get(c.id) ?? 0) + dt);
      else if (c.v >= 0.1 && (this.stood.get(c.id) ?? 0) < this.minStop) this.stood.set(c.id, 0);
    }
  }
}

interface Soak {
  ticks: number;
  overlaps: string[];
  nan: string[];
  maxStill: number;
  maxStillCar: string;
  hardBrakeShare: number;
  minA: number;
  stops: StopLineWatch;
  signalMisses: string[];
  turnsSeen: number;
  final: SimState;
  hash: string;
  /** Drivers with a small habit seen over the run. */
  mistakesSeen: number;
  /** Queues (two or more cars standing within 30 m of one stop line) that formed, and the longest. */
  queues: number;
  maxQueue: number;
  /** Seconds from a car's full stop at a stop line to going: 90th percentile and longest. */
  waitP90: number;
  waitMax: number;
}

function soak(seed: number, seconds = RUN_S, cars?: number, difficulty = 1): Soak {
  const s = sim(seed, cars, difficulty);
  const t = s.tuning.traffic;
  const watch = new StopLineWatch(t.stopWait - 1e-6);
  const r: Soak = { ticks: 0, overlaps: [], nan: [], maxStill: 0, maxStillCar: '', hardBrakeShare: 0, minA: 0, stops: watch, signalMisses: [], turnsSeen: 0, final: s, hash: '',
    mistakesSeen: 0, queues: 0, maxQueue: 0, waitP90: 0, waitMax: 0 };
  const habits = new Set<number>(), waits: number[] = [], committed = new Map<number, number>();
  let queued = false;
  let hard = 0, samples = 0, h = 0x811c9dc5;
  const signalled = new Map<number, number>();
  const ticks = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < ticks && s.phase === 'driving'; i++) {
    step(s, HOLD, FIXED_DT);
    r.ticks++;
    for (const [a, b] of overlaps(s.ai, i % 6 === 0 ? s : undefined)) if (r.overlaps.length < 10) r.overlaps.push(`t=${s.t.toFixed(2)} cars ${a} and ${b}`);
    for (const c of s.ai) {
      if (![c.x, c.z, c.h, c.v, c.a].every(Number.isFinite)) r.nan.push(`car ${c.id} at t=${s.t.toFixed(2)}`);
      if (c.stillT > r.maxStill) { r.maxStill = c.stillT; r.maxStillCar = `car ${c.id} (${c.state}) at ${c.x.toFixed(1)},${c.z.toFixed(1)} t=${s.t.toFixed(1)}`; }
      samples++;
      if (c.a < -4) hard++;
      r.minA = Math.min(r.minA, c.a);
      // Indicators: entering a left or right turn, the signal must have been on for the last 2 s at least.
      const e = map.graph.edges[c.route[c.leg]!]!;
      if (c.signal !== 0) signalled.set(c.id, (signalled.get(c.id) ?? 0) + FIXED_DT); else signalled.set(c.id, 0);
      if (e.kind === 'turn' && e.turn !== 'straight' && c.s < c.v * FIXED_DT + 1e-9 && c.mistake !== 'noSignal') {
        r.turnsSeen++;
        const want = e.turn === 'left' ? -1 : 1;
        // A late signal is still on at the turn, for the last few metres.
        const lead = c.mistake === 'lateSignal' ? 0.3 : 2;
        if (c.signal !== want || (signalled.get(c.id) ?? 0) < lead) r.signalMisses.push(`car ${c.id} into a ${e.turn} turn with signal ${c.signal} on for ${(signalled.get(c.id) ?? 0).toFixed(2)} s`);
      }
      h ^= Math.round(c.x * 1000) ^ (Math.round(c.z * 1000) << 3) ^ c.id;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    watch.tick(s.ai, FIXED_DT);
    for (const c of s.ai) {
      if (c.mistake !== 'none') habits.add(c.id);
      if ((committed.get(c.id) ?? -1) < 0 && c.committed >= 0 && c.stopNode >= 0 && map.entries.get(c.stopNode)?.stops) waits.push(s.t - c.arrivedT - c.stopWait);
      committed.set(c.id, c.committed);
    }
    if (i % 30 === 0) {
      const at = new Map<number, number>();
      for (const c of s.ai) {
        const ap = approachOf(map, c);
        if (ap && ap.entry.stops && ap.dist < 30 && c.v < 1) at.set(ap.entry.node.id, (at.get(ap.entry.node.id) ?? 0) + 1);
      }
      const longest = Math.max(0, ...at.values());
      r.maxQueue = Math.max(r.maxQueue, longest);
      if (longest >= 2 && !queued) r.queues++;
      queued = longest >= 2;
    }
  }
  r.mistakesSeen = habits.size;
  waits.sort((a, b) => a - b);
  r.waitP90 = waits.length ? waits[Math.floor(0.9 * (waits.length - 1))]! : 0;
  r.waitMax = waits.length ? waits[waits.length - 1]! : 0;
  r.hardBrakeShare = hard / Math.max(1, samples);
  r.hash = `${h.toString(16)}:${s.aiStats.spawned}:${s.aiStats.arrived}`;
  return r;
}

describe('traffic AI (R6 stages (c1) and (c2))', { timeout: 120_000 }, () => {
  const runs = new Map<number, Soak>();
  const run = (seed: number): Soak => {
    let r = runs.get(seed);
    if (!r) { r = soak(seed); runs.set(seed, r); }
    return r;
  };

  it('fills the town to the preset count at the start, away from the player', () => {
    const t = defaultTuning();
    // Normal difficulty: a share of each preset's count; Busy: all of it; Easy: fewer.
    expect(trafficTarget(t.traffic, 0)).toBe(Math.round(t.traffic.carsLow * t.traffic.densityNormal));
    expect(trafficTarget(t.traffic, 1)).toBe(Math.round(t.traffic.carsMedium * t.traffic.densityNormal));
    t.traffic.difficulty = 2;
    expect(trafficTarget(t.traffic, 1)).toBe(t.traffic.carsMedium);
    t.traffic.difficulty = 0;
    expect(trafficTarget(t.traffic, 1)).toBeLessThan(Math.round(t.traffic.carsMedium * t.traffic.densityNormal));
    t.traffic.difficulty = 1;
    expect(t.traffic.carsLow).toBeLessThan(t.traffic.carsMedium);
    for (const seed of SEEDS) {
      const s = sim(seed);
      expect(s.ai.length, `seed ${seed}`).toBe(s.aiTarget);
      for (const c of s.ai) expect(Math.hypot(c.x - s.car.x, c.z - s.car.z)).toBeGreaterThan(50);
      expect(overlaps(s.ai)).toEqual([]);
    }
  });

  it('every route runs from a town edge to a town edge along lanes and turning paths that join up', () => {
    let n = 0;
    for (const src of map.sources) {
      for (let k = 0; k < 20; k++) {
        let x = (src.id * 7919 + k * 104729) >>> 0;
        const rng = (): number => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
        const route = planRoute(map, src.id, rng);
        expect(route.length).toBeGreaterThan(0);
        expect(map.graph.edges[route[0]!]!.from).toBe(src.id);
        for (let i = 1; i < route.length; i++) expect(map.graph.edges[route[i]!]!.from).toBe(map.graph.edges[route[i - 1]!]!.to);
        expect(map.graph.nodes[map.graph.edges[route[route.length - 1]!]!.to]!.end).toBe('sink');
        n++;
      }
    }
    expect(n).toBe(map.sources.length * 20);
  });

  it.each(SEEDS)('seed %i: no two cars ever overlap, nothing goes NaN', (seed) => {
    const r = run(seed);
    expect(r.ticks).toBe(Math.round(RUN_S / FIXED_DT));
    expect(r.overlaps).toEqual([]);
    expect(r.nan).toEqual([]);
    // The parked player was never hit.
    expect(r.final.events.map((e) => e.ruleId)).not.toContain('collision.vehicle');
  });

  it.each(SEEDS)('seed %i: no car stuck; every car leaves at the far edge; the count holds', (seed) => {
    const r = run(seed);
    const st = r.final.aiStats;
    expect(st.stuck, 'cars the watchdog had to take away').toBe(0);
    expect(r.maxStill, `longest standstill: ${r.maxStillCar}`).toBeLessThan(45);
    expect(st.arrived).toBeGreaterThan(10);
    expect(st.spawned - st.arrived - st.stuck).toBe(r.final.ai.length);
    expect(activeCars(r.final)).toBeGreaterThanOrEqual(r.final.aiTarget - 3);
  });

  it.each(SEEDS)('seed %i: every stop line is obeyed: full stop behind the line before going', (seed) => {
    const r = run(seed);
    expect(r.stops.violations).toEqual([]);
    expect(r.stops.stops.length).toBeGreaterThan(5);
  });

  it.each(SEEDS)('seed %i: smooth driving: hard braking is rare and never beyond the limit; signals before turns', (seed) => {
    const r = run(seed);
    const t = r.final.tuning.traffic;
    expect(r.minA).toBeGreaterThanOrEqual(-t.maxBrake - 1e-9);
    expect(r.hardBrakeShare).toBeLessThan(0.002);
    expect(r.turnsSeen).toBeGreaterThan(5);
    expect(r.signalMisses).toEqual([]);
  });

  it.each([[10, 1], [10, 2], [16, 1], [16, 2]])('%i cars (Low and Medium counts), seed %i: no overlap, nothing stuck, stop lines obeyed', (cars, seed) => {
    const r = soak(seed, RUN_S, cars);
    expect(r.overlaps).toEqual([]);
    expect(r.nan).toEqual([]);
    expect(r.final.aiStats.stuck).toBe(0);
    expect(r.maxStill, `longest standstill: ${r.maxStillCar}`).toBeLessThan(45);
    expect(r.stops.violations).toEqual([]);
    expect(r.signalMisses).toEqual([]);
    expect(activeCars(r.final)).toBeGreaterThanOrEqual(cars - 3);
  });

  it('determinism: the same seed gives the same traffic, a different seed different traffic', () => {
    const a = soak(11, 60), b = soak(11, 60), c = soak(12, 60);
    expect(a.hash).toBe(b.hash);
    expect(c.hash).not.toBe(a.hash);
  });

  it('the checkers catch what they are for (cases that must fail)', () => {
    // Overlap: two cars put on top of each other.
    const s = sim(1);
    const [p, q] = s.ai;
    Object.assign(q!, { x: p!.x + 1, z: p!.z, h: p!.h });
    expect(overlaps([p!, q!])).toHaveLength(1);
    Object.assign(q!, { x: p!.x + 6, z: p!.z, h: p!.h });
    expect(overlaps([p!, q!])).toHaveLength(0);

    // Stop line: a car coming to a stop sign that rolls through it without stopping.
    const w = sim(2, 0);
    const entry = [...map.entries.values()].find((e) => e.stops)!;
    const turn = map.out[entry.node.id]!.find((e) => e.kind === 'turn')!;
    const lane = map.graph.edges.find((e) => e.kind === 'lane' && e.to === entry.node.id)!;
    const car = { ...p!, id: 999, route: [lane.id, turn.id, ...planRoute(map, turn.to, () => 0.1)], leg: 0, s: lane.length - 10, v: 8, committed: -1 } as AiCar;
    const watch = new StopLineWatch(w.tuning.traffic.stopWait);
    for (let i = 0; i < 120; i++) {
      car.s += car.v * FIXED_DT;
      while (car.s > map.graph.edges[car.route[car.leg]!]!.length) { car.s -= map.graph.edges[car.route[car.leg]!]!.length; car.leg++; }
      const pt = pointOn(map, car.route[car.leg]!, car.s);
      Object.assign(car, { x: pt.x, z: pt.z, h: pt.h });
      watch.tick([car], FIXED_DT);
    }
    expect(watch.violations.length).toBeGreaterThan(0);
  });

  it('cars wait behind the player stopped in their lane and never hit them', () => {
    // The player's car parked across PRAIRIE ST's eastbound lane, 40 m west of the intersection, for 3 minutes.
    const s = sim(5);
    Object.assign(s.car, { x: -40, z: 1.8, h: Math.PI / 2, v: 0 });
    let closest = Infinity;
    for (let i = 0; i < 180 * 60 && s.phase === 'driving'; i++) {
      step(s, HOLD, FIXED_DT);
      Object.assign(s.car, { x: -40, z: 1.8, h: Math.PI / 2, v: 0 });
      for (const c of s.ai) {
        if (Math.abs(c.z - 1.8) < 1 && c.x < -40) closest = Math.min(closest, -40 - c.x - c.length / 2 - phase0World.vehicle.length / 2);
      }
      expect(overlaps(s.ai)).toEqual([]);
    }
    expect(s.events.map((e) => e.ruleId)).not.toContain('collision.vehicle');
    // Someone came up behind and stopped a sensible gap short.
    expect(closest).toBeLessThan(6);
    expect(closest).toBeGreaterThan(0.8);
  });

  /* A car turning left from the southbound WILLOW stop at PRAIRIE, across the player's way north from the opposite
     stop line. It stopped first and took the intersection. The player then moves off. */
  function leftTurnFaceOff(): { s: SimState; car: AiCar; box: { x: number; z: number; hx: number; hz: number } } {
    const s = sim(3, 0);
    const entry = [...map.entries.values()].find((e) => e.intersection === 'prairie' && e.stops && e.dz > 0.9)!;
    const turn = map.out[entry.node.id]!.find((e) => e.kind === 'turn' && e.turn === 'left')!;
    const lane = map.graph.edges.find((e) => e.kind === 'lane' && e.to === entry.node.id)!;
    const car: AiCar = {
      id: 500, hue: 0, length: 4.6, width: 1.85,
      route: [lane.id, turn.id, ...planRoute(map, turn.to, () => 0.1)], leg: 0, s: lane.length - 2.3 - 0.3,
      changeAt: new Map(), shift: null, heldT: 0,
      x: 0, z: 0, h: 0, v: 0, a: 0, steer: 0, ay: 0,
      vFactor: 1, headway: 2, reaction: 0.6, stopWait: 1,
      state: 'holding', braking: true, signal: -1,
      stopNode: entry.node.id, stopT: 5, arrivedT: s.t - 5, committed: -1, goT: 0, stillT: 5, penalized: false,
      paint: null, model: 0, mode: 'drive', modeT: 0, space: -1, gap: 5, patience: 4, mistake: 'none',
    };
    const pt = pointOn(map, lane.id, car.s);
    Object.assign(car, { x: pt.x, z: pt.z, h: pt.h });
    s.ai.push(car);
    // The player stopped at the northbound PRAIRIE stop line in Drive, after the AI car got to its own. No pedestrian.
    s.pedPlanned = true;
    Object.assign(s.car, { x: 1.7, z: 15.1, h: 0, v: 0 });
    selectDrive(s);
    return { s, car, box: map.boxes.get('prairie')! };
  }
  /** Pedals that drive the player's car north up to 6 m/s and stop it with its front at `stopZ` (`go` false: hold). */
  function pedals(s: SimState, go: boolean, stopZ: number): typeof HOLD {
    if (!go) return HOLD;
    const room = s.car.z - phase0World.vehicle.length / 2 - stopZ;
    const want = Math.min(6, Math.sqrt(2 * 3 * Math.max(0, room - 0.3)));
    return s.car.v < want ? { ...NO_INPUT, throttle: 0.5 } : { ...NO_INPUT, brake: room < 0.5 ? 1 : 0.5 };
  }

  it('rule 2: a car that took the intersection but is still behind its line holds back when the player moves off; the player is faulted', () => {
    const { s, car } = leftTurnFaceOff();
    let moving = false, maxS = 0, wentAfter = false;
    for (let i = 0; i < 20 * 60 && s.phase === 'driving'; i++) {
      step(s, pedals(s, moving, -40), FIXED_DT);
      // The player moves off the moment the AI car has committed, before it has rolled.
      if (!moving && car.committed >= 0) { expect(car.v).toBeLessThan(0.05); moving = true; }
      if (car.leg === 0 && s.car.z > -map.boxes.get('prairie')!.hz) maxS = Math.max(maxS, car.s);
      if (car.leg > 0 && !wentAfter) wentAfter = s.car.z < -map.boxes.get('prairie')!.hz;
    }
    expect(moving).toBe(true);
    // It stayed behind its line until the player was through, then went.
    expect(maxS).toBeLessThan(map.graph.edges[car.route[0]!]!.length - car.length / 2);
    expect(s.car.z).toBeLessThan(-20);
    expect(wentAfter).toBe(true);
    const ids = s.events.map((e) => e.ruleId);
    expect(ids).not.toContain('collision.vehicle');
    // It stopped first and had the intersection: the player took a right of way they did not have.
    expect(ids).toContain('yield.crossTraffic');
  });

  it('rule 3: a car already past its line clears the intersection; the player driving in on it has not yielded', () => {
    const { s, car, box } = leftTurnFaceOff();
    let moving = false, minV = Infinity, entered = false;
    for (let i = 0; i < 20 * 60 && s.phase === 'driving'; i++) {
      step(s, pedals(s, moving, box.z + box.hz - 4), FIXED_DT);
      // The player moves off once the AI car is over its line: into the box, stopping a little inside it.
      if (!moving && car.leg === 1) moving = true;
      if (Math.abs(s.car.z - box.z) < box.hz) entered = true;
      if (car.leg === 1) minV = Math.min(minV, car.v);
    }
    expect(moving && entered).toBe(true);
    // Never stopped or slowed hard in the middle, and got out.
    expect(car.leg === 1 && s.ai.includes(car)).toBe(false);
    expect(minV).toBeGreaterThan(1.5);
    const ids = s.events.map((e) => e.ruleId);
    expect(ids).toContain('yield.crossTraffic');
    expect(ids).not.toContain('collision.vehicle');
  });

  // --- (c2) -----------------------------------------------------------------------------------------------------------

  /** An AI car `dist` metres (front bumper) before `entry`'s line at speed v, taking its `move` there; at rest and
      stopped at the line already when dist is ~0 and `stoppedAt` is given. */
  function approachCar(_s: SimState, id: number, entry: EntryInfo, move: 'straight' | 'left' | 'right', dist: number, v: number, stoppedAt?: number): AiCar {
    const turn = map.out[entry.node.id]!.find((e) => e.kind === 'turn' && e.turn === move)!;
    const back: LaneEdge[] = [];
    let total = 0, at = entry.node.id;
    while (total < dist + 10) {
      const lane = map.graph.edges.find((e) => (e.kind === 'lane') && e.to === at);
      if (!lane) break;
      back.unshift(lane);
      total += lane.length;
      at = lane.from;
    }
    const length = 4.6;
    let sAlong = total - dist - length / 2, leg = 0;
    while (sAlong > back[leg]!.length) sAlong -= back[leg++]!.length;
    const car: AiCar = {
      id, hue: id, length, width: 1.85,
      route: [...back.map((e) => e.id), turn.id, ...planRoute(map, turn.to, () => 0.1)], leg, s: Math.max(0, sAlong),
      changeAt: new Map(), shift: null, heldT: 0,
      x: 0, z: 0, h: 0, v, a: 0, steer: 0, ay: 0,
      vFactor: 1, headway: 2, reaction: 0.6, stopWait: 1,
      state: stoppedAt !== undefined ? 'holding' : 'cruising', braking: stoppedAt !== undefined, signal: 0,
      stopNode: stoppedAt !== undefined ? entry.node.id : -1, stopT: stoppedAt !== undefined ? 5 : 0, arrivedT: stoppedAt ?? 0,
      committed: -1, goT: 0, stillT: stoppedAt !== undefined ? 1 : 0, penalized: false,
      paint: null, model: 0, mode: 'drive', modeT: 0, space: -1, gap: 5, patience: 4, mistake: 'none',
    };
    const pt = pointOn(map, car.route[car.leg]!, car.s);
    Object.assign(car, { x: pt.x, z: pt.z, h: pt.h });
    return car;
  }
  /** The road test ends when the player leaves WILLOW (or its lane checks fail on a cross street). These tests drive
      the rest of the town, so the test goes on; a collision is never revived. */
  const revive = (s: SimState): void => {
    if (s.phase === 'done' && !s.events.some((e) => e.ruleId === 'collision.vehicle')) Object.assign(s, { phase: 'driving', outcome: null, autoFail: null });
  };
  const steerTo = (s: SimState, x: number): number => Math.max(-1, Math.min(1, (x - s.car.x) * 0.25 - s.car.h * 2));

  it('rule 2: a through car on its approach brakes hard, up to the grip limit, when the player pulls out in front of it; the player is faulted', () => {
    const t = defaultTuning().traffic;
    // PRAIRIE ST is the through street at the WILLOW two-way stop. A car eastbound at 50 km/h, 50 m from the box; the
    // player stopped at the northbound stop line pulls straight out across it, flat out.
    const s = sim(3, 0);
    const entry = [...map.entries.values()].find((e) => e.intersection === 'prairie' && !e.stops && e.dx > 0.9)!;
    const car = approachCar(s, 900, entry, 'straight', 50, 13.9);
    s.ai.push(car);
    s.pedPlanned = true;
    Object.assign(s.car, { x: 1.7, z: 15.1, h: 0, v: 0 });
    selectDrive(s);
    let minA = 0, minV = Infinity;
    for (let i = 0; i < 12 * 60 && s.phase === 'driving'; i++) {
      step(s, s.car.z > -25 ? { ...NO_INPUT, throttle: 1, steer: steerTo(s, 1.7) } : HOLD, FIXED_DT);
      if (s.ai.includes(car)) { minA = Math.min(minA, car.a); minV = Math.min(minV, car.v); }
    }
    expect(s.car.z).toBeLessThan(-20);
    // Braked hard, but never beyond the grip limit, and never into the player.
    expect(minA).toBeLessThan(-4);
    expect(minA).toBeGreaterThanOrEqual(-t.maxBrake - 1e-9);
    expect(minV).toBeLessThan(10);
    const ids = s.events.map((e) => e.ruleId);
    expect(ids).not.toContain('collision.vehicle');
    expect(ids).toContain('yield.crossTraffic');
  });

  it('rule 1: a car does not brake for a player closing on it from behind (braking would only bring the contact on)', () => {
    // Found in the screenshot search: a car turning off PRAIRIE ahead of a player flooring it out of WILLOW braked at the
    // grip limit, because the player's next two seconds were predicted through it into its path.
    // Seed 1 at 13 s: the player is put at WILLOW's northbound stop line and floors it. A car turning right off PRAIRIE
    // into the same lane is ahead of them, clearing the box at 4 m/s; the player runs into it from behind (their fault).
    const s = sim(1);
    for (let i = 0; i < 780; i++) step(s, HOLD, FIXED_DT);
    Object.assign(s.car, { x: 1.75, z: 15, h: 0, v: 0, vy: 0, r: 0 });
    const clear = { x: 1.75, z: 15, h: 0, hl: phase0World.vehicle.length / 2 + 1, hw: phase0World.vehicle.width / 2 + 0.5 };
    s.ai = s.ai.filter((o) => !obbOverlap(aiObb(o), clear));
    step(s, HOLD, FIXED_DT);
    selectDrive(s);
    let closing = 0, worst = 0;
    for (let i = 0; i < 240 && s.phase === 'driving'; i++) {
      step(s, { ...NO_INPUT, throttle: 1 }, FIXED_DT);
      for (const o of s.ai) {
        const dx = s.car.x - o.x, dz = s.car.z - o.z;
        const along = dx * Math.sin(o.h) - dz * Math.cos(o.h), side = dx * Math.cos(o.h) + dz * Math.sin(o.h);
        if (along < 0 && along > -15 && Math.abs(side) < 5 && Math.cos(s.car.h - o.h) > 0.5 && s.car.v > o.v + 2) { closing++; worst = Math.min(worst, o.a); }
      }
    }
    // The case did happen (a car had the player closing on it from behind), and that car did not brake.
    expect(closing).toBeGreaterThan(10);
    expect(worst).toBeGreaterThan(-1);
  });

  it('rule 2, the case that must not fault: the same pull-out with the through car far off is not a yield fault, and it does not brake', () => {
    const s = sim(3, 0);
    const entry = [...map.entries.values()].find((e) => e.intersection === 'prairie' && !e.stops && e.dx > 0.9)!;
    const car = approachCar(s, 901, entry, 'straight', 110, 13.9);
    s.ai.push(car);
    s.pedPlanned = true;
    Object.assign(s.car, { x: 1.7, z: 15.1, h: 0, v: 0 });
    selectDrive(s);
    let minA = 0;
    for (let i = 0; i < 12 * 60 && s.phase === 'driving'; i++) {
      step(s, s.car.z > -25 ? { ...NO_INPUT, throttle: 1, steer: steerTo(s, 1.7) } : HOLD, FIXED_DT);
      if (s.ai.includes(car)) minA = Math.min(minA, car.a);
    }
    expect(minA).toBeGreaterThan(-2.5);
    const ids = s.events.map((e) => e.ruleId);
    expect(ids).not.toContain('yield.crossTraffic');
    expect(ids).not.toContain('collision.vehicle');
  });

  it('rule 3: a car in the intersection brakes only at the last moment when the player stops right in its path, never reverses, and the player is faulted', () => {
    // At the all-way stop: a car stopped at the line on the player's left, turning left into the player's own lane
    // north. The player comes up at 29 km/h and does not stop: the car stopped first, so it goes, and it is over its
    // line before the player is near theirs. The player then brakes hard and stops in its way, inside the box.
    const s = sim(4, 0);
    s.pedPlanned = true;
    const es = [...map.entries.values()].filter((e) => e.intersection === ALL_WAY);
    const north = es.find((e) => e.dz < -0.9)!, east = es.find((e) => e.dx > 0.9)!;
    selectDrive(s);
    // WILLOW's own stop sign (the road test's) is behind the player here: dealt with, so its check stays quiet.
    s.stop.state = 'done';
    const half = phase0World.vehicle.length / 2;
    Object.assign(s.car, { x: north.node.x, z: north.node.z + half + 20, h: 0, v: 8 });
    const car = approachCar(s, 940, east, 'left', 0.3, 0, s.t - 5);
    s.ai.push(car);
    // Where its turn reaches the player's lane: the player's middle stops a metre short of there.
    const path = map.graph.edges[car.route.find((id) => map.graph.edges[id]!.kind === 'turn')!]!;
    let blockZ = north.node.z;
    for (let d = 0; d <= path.length; d += 0.1) {
      const p = pointOn(map, path.id, d);
      if (Math.abs(p.x - north.node.x) < 0.4) { blockZ = p.z + 1; break; }
    }
    let overAt = Infinity, lastS = -Infinity, reversed = false, stoppedAt = Infinity, touched = false, frontWhenOver = 0, released = false;
    for (let i = 0; i < 25 * 60 && s.phase === 'driving'; i++) {
      const c = s.car;
      const room = c.z - blockZ;
      // 8 m/s, then the brake as late as it stops there; 3 s after the car has stopped for it, on north.
      if (stoppedAt < Infinity && car.stillT > 3) released = true;
      const input = released ? { ...NO_INPUT, throttle: 0.6 }
        : room < (c.v * c.v) / (2 * 6) + 0.4 ? { ...NO_INPUT, brake: 1 }
          : c.v < 8 ? { ...NO_INPUT, throttle: 0.5 } : NO_INPUT;
      step(s, input, FIXED_DT);
      revive(s);
      if (!s.ai.includes(car)) break;
      const onTurn = map.graph.edges[car.route[car.leg]!]!.kind === 'turn';
      // Over its line: its front bumper past it (as the sim judges it).
      const ap = approachOf(map, car);
      const over = onTurn || (car.committed >= 0 && !!ap && ap.dist - car.length / 2 < 0);
      if (over && overAt === Infinity) { overAt = s.t; frontWhenOver = s.car.z - half - north.node.z; }
      if (onTurn) {
        if (car.s < lastS - 1e-9) reversed = true;
        lastS = car.s;
        const d = Math.hypot(car.x - s.car.x, car.z - s.car.z) - (car.length + phase0World.vehicle.length) / 2;
        if (obbOverlap(aiObb(car), { x: s.car.x, z: s.car.z, h: s.car.h, hl: half, hw: phase0World.vehicle.width / 2 })) touched = true;
        if (car.v < 0.05 && stoppedAt === Infinity) stoppedAt = d;
      }
    }
    // It went first and was over its line while the player was still more than 6 m from theirs (rule 3, not rule 2).
    expect(overAt).toBeLessThan(Infinity);
    expect(frontWhenOver).toBeGreaterThan(6);
    expect(reversed).toBe(false);
    // It had to stop for the player, and only close up: the last moment, not a polite halt well back.
    expect(stoppedAt).toBeLessThan(3);
    expect(touched).toBe(false);
    // Then it cleared the intersection.
    expect(s.ai.includes(car) && map.graph.edges[car.route[car.leg]!]!.kind === 'turn').toBe(false);
    const ids = s.events.map((e) => e.ruleId);
    expect(ids).not.toContain('collision.vehicle');
    expect(ids).toContain('yield.crossTraffic');
  });

  it('rule 1: a player who rolls through every stop and right of way in the town at 15 km/h is never hit (Busy traffic, mistakes on)', () => {
    let crossed = 0, faults = 0, hardBrakes = 0;
    const entries = [...map.entries.values()];
    for (const seed of [1, 2]) {
      const s = sim(seed, undefined, 2);
      s.pedPlanned = true;
      for (let i = 0; i < 40 * 60; i++) step(s, HOLD, FIXED_DT);
      selectDrive(s);
      s.stop.state = 'done';
      for (const entry of entries) {
        if (s.phase !== 'driving') break;
        // 35 m before the line, on the lane, heading in; any car where the player is put is taken away.
        const h = Math.atan2(entry.dx, -entry.dz);
        const x0 = entry.node.x - entry.dx * 35, z0 = entry.node.z - entry.dz * 35;
        s.ai = s.ai.filter((o) => Math.hypot(o.x - x0, o.z - z0) > 9);
        Object.assign(s.car, { x: x0, z: z0, h, v: 4 });
        // Up to 90 s: Busy queues at an all-way stop take a while.
        for (let i = 0; i < 90 * 60 && s.phase === 'driving'; i++) {
          const c = s.car;
          const fx = Math.sin(c.h), fz = -Math.cos(c.h);
          const along = (c.x - entry.node.x) * entry.dx + (c.z - entry.node.z) * entry.dz;
          if (along > 30) { crossed++; break; }
          const side = (c.x - entry.node.x) * -entry.dz + (c.z - entry.node.z) * entry.dx;
          // Blind to the rules, not to what is in front of the bonnet: brakes for a car right ahead, or one about to
          // cross its way (both cars moving on as they are, for the next 1.2 s).
          const blocked = s.ai.some((o) => {
            const rx = o.x - c.x, rz = o.z - c.z;
            const ahead = rx * fx + rz * fz, lat = Math.abs(rx * -fz + rz * fx);
            if (ahead > 0 && ahead < 8 + o.length / 2 && lat < 2.2) return true;
            for (let k = 0; k <= 6; k++) {
              const dt = k * 0.2;
              const me: Obb = { x: c.x + fx * c.v * dt, z: c.z + fz * c.v * dt, h: c.h, hl: 2.25 + 0.6, hw: 0.9 + 0.4 };
              if (obbOverlap(me, { ...aiObb(o), x: o.x + Math.sin(o.h) * o.v * dt, z: o.z - Math.cos(o.h) * o.v * dt })) return true;
            }
            return false;
          });
          const want = blocked ? 0 : 4.2;
          const steer = Math.max(-1, Math.min(1, -side * 0.25 - Math.atan2(Math.sin(c.h - h), Math.cos(c.h - h)) * 2));
          const before = s.events.length;
          step(s, c.v < want ? { ...NO_INPUT, throttle: 0.6, steer } : { ...NO_INPUT, brake: blocked ? 1 : 0.4, steer }, FIXED_DT);
          for (const e of s.events.slice(before)) if (e.ruleId === 'yield.crossTraffic') faults++;
          revive(s);
          for (const o of s.ai) if (o.a < -4) hardBrakes++;
        }
      }
      expect(s.events.map((e) => e.ruleId)).not.toContain('collision.vehicle');
    }
    // Every entry crossed, on both seeds; it took right of ways it did not have, and cars braked for it.
    expect(crossed).toBe(entries.length * 2);
    expect(faults).toBeGreaterThan(0);
    expect(hardBrakes).toBeGreaterThan(0);
  });

  it.each([[0, 1], [0, 2], [2, 1], [2, 2], [2, 3]])('gap acceptance, difficulty %i (0 Easy, 2 Busy), seed %i: no car ever touches another, mistakes and all', (difficulty, seed) => {
    const r = soak(seed, 240, undefined, difficulty);
    expect(r.overlaps).toEqual([]);
    expect(r.nan).toEqual([]);
    expect(r.final.aiStats.stuck).toBe(0);
    expect(r.stops.violations).toEqual([]);
    expect(r.signalMisses).toEqual([]);
    expect(r.final.events.map((e) => e.ruleId)).not.toContain('collision.vehicle');
    if (difficulty === 2) expect(r.final.ai.some((c) => c.mistake !== 'none') || r.mistakesSeen > 0).toBe(true);
    else expect(r.mistakesSeen).toBe(0);
  });

  it.each(SEEDS.slice(0, 4))('seed %i: queues of 2 to 4 at stop lines are common, and nobody waits long at a two-way stop', (seed) => {
    const r = run(seed);
    // A queue: two or more cars standing within 30 m of the same stop line.
    expect(r.queues).toBeGreaterThanOrEqual(8);
    expect(r.maxQueue).toBeGreaterThanOrEqual(3);
    // Waits at the line, once stopped, before going.
    // Most go within a few seconds; the longest is a left turn from a stop across both ways of busy PRAIRIE ST.
    expect(r.waitP90).toBeLessThan(8);
    expect(r.waitMax).toBeLessThan(40);
    console.log(`seed ${seed}: ${r.queues} queues, longest ${r.maxQueue}; stop waits p90 ${r.waitP90.toFixed(1)} s, longest ${r.waitMax.toFixed(1)} s`);
  });

  it.each(SEEDS.slice(0, 4))('seed %i: cars park in free spaces and parked cars pull out, never over another car; the parked list is live', (seed) => {
    const r = run(seed);
    const st = r.final.aiStats;
    expect(st.parkedIn).toBeGreaterThan(0);
    expect(st.pulledOut).toBeGreaterThan(3);
    expect(r.overlaps).toEqual([]);
    // Every space is held by at most one car, parked or AI.
    const held = [...r.final.parked.map((p) => p.space!), ...r.final.ai.filter((c) => c.space >= 0).map((c) => c.space)];
    expect(new Set(held).size).toBe(held.length);
    for (const sp of held) expect(r.final.spacesTaken.has(sp)).toBe(true);
    expect(r.final.parked.length).toBeLessThan(sim(seed).parked.length);
  });

  describe('all-way stop', () => {
    const allWay = ALL_WAY;
    const entriesOf = (): EntryInfo[] => [...map.entries.values()].filter((e) => e.intersection === allWay);
    /** The entry to the right of `a` (cars from there drive toward a's left). */
    const rightOf = (a: EntryInfo): EntryInfo => entriesOf().find((b) => b.dx * -a.dz + b.dz * a.dx < -0.7)!;
    const firstIn = (s: SimState, ids: number[]): number => {
      for (let i = 0; i < 20 * 60; i++) {
        step(s, HOLD, FIXED_DT);
        const c = s.ai.find((o) => ids.includes(o.id) && o.committed >= 0);
        if (c) return c.id;
      }
      return -1;
    };

    it('there is one in the town', () => expect(allWay).toBeDefined());

    it('first to stop goes first, even from the left', () => {
      const s = sim(4, 0);
      s.pedPlanned = true;
      const a = entriesOf()[0]!, b = rightOf(a);
      s.ai.push(approachCar(s, 910, a, 'straight', 0.3, 0, s.t - 3), approachCar(s, 911, b, 'straight', 0.3, 0, s.t - 1));
      expect(firstIn(s, [910, 911])).toBe(910);
    });

    it('stopped together, the car on the right goes first', () => {
      const s = sim(4, 0);
      s.pedPlanned = true;
      const a = entriesOf()[0]!, b = rightOf(a);
      s.ai.push(approachCar(s, 920, a, 'straight', 0.3, 0, s.t - 2), approachCar(s, 921, b, 'straight', 0.3, 0, s.t - 2));
      expect(firstIn(s, [920, 921])).toBe(921);
    });

    it('four cars stopped at once all get through (the stand-off breaker), without touching', () => {
      const s = sim(4, 0);
      s.pedPlanned = true;
      entriesOf().forEach((e, k) => s.ai.push(approachCar(s, 930 + k, e, 'straight', 0.3, 0, s.t - 2)));
      const ids = s.ai.map((c) => c.id);
      const went = new Set<number>();
      for (let i = 0; i < 30 * 60 && went.size < ids.length; i++) {
        step(s, HOLD, FIXED_DT);
        expect(overlaps(s.ai)).toEqual([]);
        for (const c of s.ai) if (ids.includes(c.id) && c.committed >= 0) went.add(c.id);
      }
      expect(went.size).toBe(4);
    });
  });


  it('reports the sim cost per tick for the car count of each preset', () => {
    const tune = defaultTuning().traffic;
    for (const [name, cars] of [['Low', tune.carsLow], ['Medium', tune.carsMedium], ['High', tune.carsHigh], ['the pool (32)', 32]] as const) {
      const s = sim(3, cars);
      for (let i = 0; i < 1800; i++) step(s, HOLD, FIXED_DT);   // 30 s: let the town fill and settle
      const n = 3600;
      const t0 = performance.now();
      for (let i = 0; i < n; i++) step(s, HOLD, FIXED_DT);
      const us = ((performance.now() - t0) / n) * 1000;
      console.log(`sim step, ${name}: ${s.ai.length} AI cars, ${us.toFixed(0)} µs per tick (Node, this machine; whole sim, not just traffic)`);
      // A 60 Hz frame is 16,667 µs; the whole sim must stay a small part of it.
      expect(us).toBeLessThan(2000);
    }
  });
});
