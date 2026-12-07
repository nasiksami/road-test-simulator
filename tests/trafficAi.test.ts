import { describe, expect, it } from 'vitest';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, step, FIXED_DT, NO_INPUT, type AiCar, type SimState } from '../src/sim';
import { aiObb, obbOverlap, planRoute, trafficTarget } from '../src/sim/traffic';
import { pointOn, trafficMapFor } from '../src/sim/trafficMap';
import { defaultTuning } from '../src/config/tuning';
import { phase0World } from '../src/world';
import { selectDrive } from './drivers';

/* R6 stage (c1): the traffic AI soak. The player sits parked at the start curb (in Park, holding the brake) while the
   town's traffic runs for minutes, over many seeds. Every tick it checks that no two cars overlap and nothing is NaN;
   over the run, that no car is stuck, that every car leaves cleanly, that stop lines are obeyed, that braking is
   smooth, and that indicators come on before turns. Each checker is also shown failing on a broken case. */

const map = trafficMapFor(phase0World);
const HOLD = { ...NO_INPUT, brake: 1 };
/** The sim ends the test at 420 s; each soak run stops short of that. */
const RUN_S = 400;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

function sim(seed: number, cars?: number): SimState {
  const s = createSim({ seed, world: phase0World, rules: saskatchewan, trafficCars: cars });
  startSim(s);
  return s;
}

/** Every pair of cars that overlap now (ids). */
export function overlaps(cars: readonly AiCar[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) if (obbOverlap(aiObb(cars[i]!), aiObb(cars[j]!))) out.push([cars[i]!.id, cars[j]!.id]);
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
        // Just went in: check it had stopped.
        if (prevLeg !== undefined && prevLeg !== c.leg) {
          const entry = map.entries.get(map.graph.edges[c.route[c.leg]!]!.from);
          if (entry?.stops) {
            const stood = this.stood.get(c.id) ?? 0;
            this.stops.push(stood);
            if (stood < this.minStop) this.violations.push(`car ${c.id} went through the stop at node ${entry.node.id} after standing ${stood.toFixed(2)} s`);
          }
        }
        this.stood.set(c.id, 0);
        continue;
      }
      const f = StopLineWatch.frontToLine(c);
      if (f === null) { this.stood.set(c.id, 0); continue; }
      // The front bumper passing the line counts once the car is past it while still on the approach (it may roll
      // up to the line, not over it). A centimetre of numerical slack.
      if (f < -0.01 && c.committed < 0) this.violations.push(`car ${c.id} front ${(-f).toFixed(2)} m over a stop line without having gone`);
      if (c.v < 0.1 && f >= -0.01 && f < 1.5) this.stood.set(c.id, (this.stood.get(c.id) ?? 0) + dt);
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
}

function soak(seed: number, seconds = RUN_S, cars?: number): Soak {
  const s = sim(seed, cars);
  const t = s.tuning.traffic;
  const watch = new StopLineWatch(t.stopWait - 1e-6);
  const r: Soak = { ticks: 0, overlaps: [], nan: [], maxStill: 0, maxStillCar: '', hardBrakeShare: 0, minA: 0, stops: watch, signalMisses: [], turnsSeen: 0, final: s, hash: '' };
  let hard = 0, samples = 0, h = 0x811c9dc5;
  const signalled = new Map<number, number>();
  const ticks = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < ticks && s.phase === 'driving'; i++) {
    step(s, HOLD, FIXED_DT);
    r.ticks++;
    for (const [a, b] of overlaps(s.ai)) if (r.overlaps.length < 10) r.overlaps.push(`t=${s.t.toFixed(2)} cars ${a} and ${b}`);
    for (const c of s.ai) {
      if (![c.x, c.z, c.h, c.v, c.a].every(Number.isFinite)) r.nan.push(`car ${c.id} at t=${s.t.toFixed(2)}`);
      if (c.stillT > r.maxStill) { r.maxStill = c.stillT; r.maxStillCar = `car ${c.id} (${c.state}) at ${c.x.toFixed(1)},${c.z.toFixed(1)} t=${s.t.toFixed(1)}`; }
      samples++;
      if (c.a < -4) hard++;
      r.minA = Math.min(r.minA, c.a);
      // Indicators: entering a left or right turn, the signal must have been on for the last 2 s at least.
      const e = map.graph.edges[c.route[c.leg]!]!;
      if (c.signal !== 0) signalled.set(c.id, (signalled.get(c.id) ?? 0) + FIXED_DT); else signalled.set(c.id, 0);
      if (e.kind === 'turn' && e.turn !== 'straight' && c.s < c.v * FIXED_DT + 1e-9) {
        r.turnsSeen++;
        const want = e.turn === 'left' ? -1 : 1;
        if (c.signal !== want || (signalled.get(c.id) ?? 0) < 2) r.signalMisses.push(`car ${c.id} into a ${e.turn} turn with signal ${c.signal} on for ${(signalled.get(c.id) ?? 0).toFixed(2)} s`);
      }
      h ^= Math.round(c.x * 1000) ^ (Math.round(c.z * 1000) << 3) ^ c.id;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    watch.tick(s.ai, FIXED_DT);
  }
  r.hardBrakeShare = hard / Math.max(1, samples);
  r.hash = `${h.toString(16)}:${s.aiStats.spawned}:${s.aiStats.arrived}`;
  return r;
}

describe('traffic AI (R6 stage (c1))', { timeout: 120_000 }, () => {
  const runs = new Map<number, Soak>();
  const run = (seed: number): Soak => {
    let r = runs.get(seed);
    if (!r) { r = soak(seed); runs.set(seed, r); }
    return r;
  };

  it('fills the town to the preset count at the start, away from the player', () => {
    const t = defaultTuning();
    expect(trafficTarget(t.traffic, 0)).toBe(t.traffic.carsLow);
    expect(trafficTarget(t.traffic, 1)).toBe(t.traffic.carsMedium);
    expect(trafficTarget(t.traffic, 2)).toBe(t.traffic.carsHigh);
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
    expect(r.final.ai.length).toBeGreaterThanOrEqual(r.final.aiTarget - 3);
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
    expect(r.final.ai.length).toBeGreaterThanOrEqual(cars - 3);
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
      x: 0, z: 0, h: 0, v: 0, a: 0, steer: 0, ay: 0,
      vFactor: 1, headway: 2, reaction: 0.6, stopWait: 1,
      state: 'holding', braking: true, signal: -1,
      stopNode: entry.node.id, stopT: 5, arrivedT: s.t - 5, committed: -1, goT: 0, stillT: 5, penalized: false,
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

  it('a car that took the intersection but is still behind its line holds back when the player moves off', () => {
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
    expect(ids).not.toContain('yield.crossTraffic');
  });

  it('a car already past its line clears the intersection; the player driving in on it has not yielded', () => {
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
