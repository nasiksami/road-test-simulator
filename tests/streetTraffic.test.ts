import { describe, expect, it } from 'vitest';
import worldJson from '../src/world/saskatoon.json';
import { defaultTuning } from '../src/config/tuning';
import { STREET_BOOKMARKS } from '../src/render/bookmarks';
import { engineTemp } from '../src/render/instruments';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, step, toggleGear, FIXED_DT, NO_INPUT, type AiCar, type SimState } from '../src/sim';
import { hiddenFrom, streetTrafficMap } from '../src/sim/streetTraffic';
import { aiObb, obbOverlap, trafficTarget, type Obb } from '../src/sim/traffic';
import { insideHull, pointOn, type EntryInfo } from '../src/sim/trafficMap';
import { phase0World } from '../src/world';
import type { LaneEdge } from '../src/world/laneGraph';
import type { StreetWorld } from '../src/world/streetWorld';

/* R8 stage (e): the (c1)/(c2) traffic AI on the real map.
   The soak runs Busy traffic for minutes over many seeds with the player's car standing clear of the lanes at five
   places round the map, and checks every tick that no two cars touch and nothing is NaN; over the run, that nothing
   is stuck, that one-ways are obeyed, that stop signs and signals (driven as all-way stops until stage (f)) get a
   full stop, that every lane change is signalled and leaves the car behind its gap, that cars come in only out of
   sight, and that the same seed gives the same traffic.
   Scripted cases cover yielding to the right, the stand-off, the stand-in signals, what the player is and is not
   marked for, and the R6 rules: the AI never causes a collision. */

const world = worldJson as unknown as StreetWorld;
const map = streetTrafficMap(world);
const edges = map.graph.edges;
const streets = new Map(world.streets.map((s) => [s.id, s]));
const junctions = new Map(world.junctions.map((j) => [j.id, j]));
const HOLD = { ...NO_INPUT, brake: 1 };
const BUSY = 2;

interface Pose { x: number; z: number; h: number }
const START: Pose = { x: world.start.x, z: world.start.z, h: world.start.heading };
/** The five bookmark places, each moved 8 m to the right of its lane: on the verge, out of every lane. */
const PLACES: Pose[] = STREET_BOOKMARKS.slice(0, 5).map((b) => ({ x: b.car.x + Math.cos(b.car.h) * 8, z: b.car.z + Math.sin(b.car.h) * 8, h: b.car.h }));

function sim(seed: number, at: Pose, opt: { difficulty?: number; preset?: number; cars?: number } = {}): SimState {
  const tuning = defaultTuning();
  tuning.traffic.difficulty = opt.difficulty ?? 1;
  tuning.quality.preset = opt.preset ?? 1;
  const s = createSim({ seed, world: phase0World, rules: saskatchewan, tuning, trafficCars: opt.cars, free: { x: at.x, z: at.z, heading: at.h, traffic: map } });
  startSim(s);
  return s;
}

const playerBox = (s: SimState): Obb => ({ x: s.car.x, z: s.car.z, h: s.car.h, hl: s.world.vehicle.length / 2, hw: s.world.vehicle.width / 2 });

function touching(cars: readonly AiCar[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) if (obbOverlap(aiObb(cars[i]!), aiObb(cars[j]!))) out.push(`${cars[i]!.id}+${cars[j]!.id}`);
  return out;
}

interface Soak {
  overlaps: string[]; nan: string[]; wrongWay: string[]; stops: string[]; shifts: string[]; spawns: string[]; hitsPlayer: string[];
  maxStill: number; maxStillCar: string; laneChanges: number; stopsSeen: number; newCars: number; hash: string; final: SimState; carTicks: number; ticks: number;
}

/** Run the traffic for `seconds` with the player holding the brake at `at`, checking as it goes. */
function soak(seed: number, at: Pose, seconds: number, opt: { difficulty?: number; preset?: number } = {}): Soak {
  const s = sim(seed, at, { difficulty: BUSY, ...opt });
  const t = s.tuning.traffic;
  const r: Soak = { overlaps: [], nan: [], wrongWay: [], stops: [], shifts: [], spawns: [], hitsPlayer: [], maxStill: 0, maxStillCar: '', laneChanges: 0, stopsSeen: 0, newCars: 0, hash: '', final: s, carTicks: 0, ticks: 0 };
  const note = (list: string[], text: string): void => { if (list.length < 8) list.push(`t=${s.t.toFixed(1)} ${text}`); };
  const known = new Set(s.ai.map((c) => c.id));
  const committed = new Map<number, number>(), moving = new Map<number, boolean>(), signalled = new Map<number, number>();
  let h = 0x811c9dc5;
  const ticks = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < ticks; i++) {
    step(s, HOLD, FIXED_DT);
    r.ticks++;
    for (const pair of touching(s.ai)) note(r.overlaps, pair);
    const box = playerBox(s);
    for (const c of s.ai) {
      r.carTicks++;
      if (![c.x, c.z, c.h, c.v, c.a, c.s].every(Number.isFinite)) note(r.nan, `car ${c.id}`);
      if (obbOverlap(aiObb(c), box)) note(r.hitsPlayer, `car ${c.id}`);
      // (A car that reaches a barrier in the player's sight waits there until they look away: not a standstill.)
      if (c.stillT > r.maxStill && !map.local!.closed[c.route[c.leg]!]) { r.maxStill = c.stillT; r.maxStillCar = `car ${c.id} (${c.state}) at ${c.x.toFixed(0)},${c.z.toFixed(0)} t=${s.t.toFixed(0)}`; }
      const e = edges[c.route[c.leg]!]!;
      // One-ways: a lane of a one-way street runs a to b, and the car points along its lane.
      if (e.kind === 'lane' && streets.get(e.street!)!.oneway && e.dir !== 1) note(r.wrongWay, `car ${c.id} against ${e.street}`);
      const p = pointOn(map, e.id, c.s);
      if (Math.cos(c.h - p.h) < 0.7) note(r.wrongWay, `car ${c.id} points ${(((c.h - p.h) * 180) / Math.PI).toFixed(0)} degrees off its lane`);
      // Came in this tick: far enough from the player, and hidden from them.
      if (!known.has(c.id)) {
        known.add(c.id);
        r.newCars++;
        const d = Math.hypot(c.x - s.car.x, c.z - s.car.z);
        if (d < t.spawnDistance * 0.8 - 1 || d > t.spawnFar + 5) note(r.spawns, `car ${c.id} came in ${d.toFixed(0)} m from the player`);
        if (!hiddenFrom(map.local!, s.car.x, s.car.z, c.x, c.z, c.h, c.length / 2 - 0.3, t.sightTrust)) note(r.spawns, `car ${c.id} came in where the player could see it, ${d.toFixed(0)} m off`);
      }
      // A full stop before going in, wherever the way in stops (a stop sign, or a signal standing in as one).
      const was = committed.get(c.id) ?? -1;
      if (c.committed >= 0 && was !== c.committed) {
        const entry = map.entries.get(edges[c.committed]!.from);
        if (entry?.stops) {
          r.stopsSeen++;
          if (c.mistake !== 'rollingStop' && c.stopT < c.stopWait - 1e-6) note(r.stops, `car ${c.id} went into ${entry.intersection} after standing ${c.stopT.toFixed(2)} s`);
        }
      }
      committed.set(c.id, c.committed);
      // Lane changes: signalled first, toward the lane it moves to, and never into a gap that is not there.
      signalled.set(c.id, c.signal !== 0 ? (signalled.get(c.id) ?? 0) + FIXED_DT : 0);
      const now = c.shift?.moving === true;
      if (now && !moving.get(c.id)) {
        r.laneChanges++;
        const sh = c.shift!;
        const way = edges[sh.to]!.lane! > edges[sh.from]!.lane! ? 1 : -1;
        if (c.mistake !== 'noSignal' && (c.signal !== way || (signalled.get(c.id) ?? 0) < t.laneChangeSignal - 0.05)) note(r.shifts, `car ${c.id} moved over with signal ${c.signal} on for ${(signalled.get(c.id) ?? 0).toFixed(2)} s`);
        const to = pointOn(map, sh.to, (c.s * edges[sh.to]!.length) / e.length);
        const fx = Math.sin(to.h), fz = -Math.cos(to.h);
        for (const o of s.ai) {
          if (o === c) continue;
          const rx = o.x - to.x, rz = o.z - to.z, along = rx * fx + rz * fz;
          if (Math.abs(rx * -fz + rz * fx) > 1.5 || Math.abs(along) > 60) continue;
          const gap = Math.abs(along) - c.length / 2 - o.length / 2;
          const need = along < 0 ? t.minGap + o.v * 0.9 : t.minGap;
          if (gap < need) note(r.shifts, `car ${c.id} moved over ${gap.toFixed(1)} m ${along < 0 ? 'ahead of' : 'behind'} car ${o.id} (${o.v.toFixed(1)} m/s)`);
        }
      }
      moving.set(c.id, now);
      h ^= Math.round(c.x * 1000) ^ (Math.round(c.z * 1000) << 3) ^ c.id;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  r.hash = `${h.toString(16)}:${s.aiStats.spawned}:${s.aiStats.retired}`;
  return r;
}

/** A car set down `dist` metres (front bumper) before the line of `entry`, at speed v, about to take `turn` from it. */
function approachCar(_s: SimState, id: number, entry: EntryInfo, turn: LaneEdge, dist: number, v: number): AiCar {
  const lane = edges.find((e) => e.kind === 'lane' && e.to === entry.node.id)!;
  const car: AiCar = {
    id, hue: id % 8, paint: null, model: 0, length: 4.6, width: 1.85, mode: 'drive', modeT: 0, space: -1,
    route: [lane.id, turn.id, ...map.out[turn.to]!.slice(0, 1).map((e) => e.id)], leg: 0, s: Math.max(0.5, lane.length - dist - 2.3),
    changeAt: new Map(), shift: null, heldT: 0,
    x: 0, z: 0, h: 0, v, a: 0, steer: 0, ay: 0,
    vFactor: 1, headway: 2, reaction: 0.6, stopWait: 1, gap: 5, patience: 4, mistake: 'none',
    state: 'cruising', braking: false, signal: 0,
    stopNode: -1, stopT: 0, arrivedT: 0, committed: -1, goT: 0, stillT: 0, penalized: false,
  };
  const p = pointOn(map, lane.id, car.s);
  Object.assign(car, { x: p.x, z: p.z, h: p.h });
  return car;
}

const entriesOf = (junction: string): EntryInfo[] => [...map.entries.values()].filter((e) => e.intersection === junction);
const straightFrom = (e: EntryInfo): LaneEdge | undefined => map.out[e.node.id]!.find((t) => t.kind === 'turn' && t.turn === 'straight');
/** The way in to the right of `a`: its cars drive toward a's left. */
const rightOf = (a: EntryInfo): EntryInfo | undefined => entriesOf(a.intersection).find((b) => b.dx * -a.dz + b.dz * a.dx < -0.9);
/** A plain four-way crossing under `control`, every way in a single lane with a way straight on and room to come up to it. */
function fourWay(control: string): string {
  return world.junctions.find((j) => {
    if (j.control !== control || j.arms.length !== 4) return false;
    const es = entriesOf(j.id);
    return es.length === 4 && es.every((e) => straightFrom(e) && rightOf(e) && edges.find((l) => l.kind === 'lane' && l.to === e.node.id)!.length > 60);
  })!.id;
}
const UNCONTROLLED = fourWay('uncontrolled');
const SIGNAL = world.junctions.find((j) => j.control === 'signal' && entriesOf(j.id).some((e) => straightFrom(e) && rightOf(e) && straightFrom(rightOf(e)!)))!.id;
const ALL_WAY = world.junctions.find((j) => j.control === 'allWay')!.id;
/** Somewhere quiet to stand the player while scripted cars are watched: the verge at the start, far from them. */
const AWAY: Pose = { x: -400, z: -900, h: 0 };

describe('the real map as the traffic sees it (R8 stage (e))', () => {
  it('signals stand in as all-way stops and are flagged as not marked; every other control is as the world has it', () => {
    expect(world.lanePlan.signalStandIn).toBe('allWayStop');
    let signal = 0;
    for (const e of map.entries.values()) {
      const j = junctions.get(e.intersection);
      if (!j) continue;   // the loop at a dead end
      const hold = e.node.holds.find((h) => h.kind !== 'crosswalk');
      if (hold?.kind === 'signal') { signal++; expect(e.stops).toBe(true); expect(e.scored).toBe(false); expect(hold.standIn).toBe('allWayStop'); }
      else expect(e.scored).toBe(true);
      expect(e.stops).toBe(hold?.kind === 'stop' || hold?.kind === 'signal');
      expect(e.gives).toBe(hold?.kind === 'yield');
    }
    expect(signal).toBeGreaterThan(80);
    expect(entriesOf(UNCONTROLLED).every((e) => !e.stops && !e.gives && e.scored)).toBe(true);
  });

  it('without the stand-in flag (as stage (f) will have it) a signal is not a stop and is marked', () => {
    const plain = streetTrafficMap({ ...world, lanePlan: { ...world.lanePlan, signalStandIn: undefined } });
    const es = [...plain.entries.values()].filter((e) => e.node.holds.some((h) => h.kind === 'signal'));
    expect(es.length).toBeGreaterThan(80);
    expect(es.every((e) => !e.stops && e.scored)).toBe(true);
  });

  it('no two lanes lie on top of each other (the two sides of a divided road are parted where they meet; a merging lane stops short)', () => {
    const lanes = edges.filter((e) => e.kind === 'lane');
    const pts = lanes.map((e) => { const out: { x: number; z: number }[] = []; for (let s = 0; s <= e.length; s += 2) out.push(pointOn(map, e.id, s)); return out; });
    const close: string[] = [];
    for (let i = 0; i < lanes.length; i++) {
      for (let j = i + 1; j < lanes.length; j++) {
        const a = lanes[i]!, b = lanes[j]!;
        if (a.to === b.from || b.to === a.from) continue;   // one lane, in two pieces
        if (pts[i]!.some((p) => pts[j]!.some((q) => Math.abs(p.x - q.x) < 2.2 && Math.hypot(p.x - q.x, p.z - q.z) < 2.2))) close.push(`${a.street} lane ${a.lane} and ${b.street} lane ${b.lane}`);
      }
    }
    expect(close).toEqual([]);
    expect(map.graph).toHaveProperty('info.parted');
    const info = (map.graph as unknown as { info: { parted: string[]; heldBack: string[] } }).info;
    expect(info.parted.length).toBeGreaterThanOrEqual(3);
    expect(info.heldBack.length).toBeGreaterThanOrEqual(2);
  });

  it('a junction box is the junction\'s own outline, not a rectangle round it', () => {
    for (const b of map.boxes.values()) expect(b.hull!.length).toBeGreaterThanOrEqual(3);
    // Every turning path of a junction lies inside its box; the middle of the next block does not.
    for (const e of edges) {
      if (e.kind !== 'turn' || !e.intersection) continue;
      const b = map.boxes.get(e.intersection)!;
      for (const p of e.points) expect(insideHull(b.hull!, p[0], p[1], 0.01)).toBe(true);
      const next = map.out[e.to]![0];
      if (next && next.length > 80) { const mid = pointOn(map, next.id, next.length / 2); expect(insideHull(b.hull!, mid.x, mid.z, 0)).toBe(false); }
    }
  });
});

describe('traffic on the real map: soak (R8 stage (e))', { timeout: 600_000 }, () => {
  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const runs = new Map<number, Soak>();
  const run = (seed: number): Soak => {
    let r = runs.get(seed);
    if (!r) { r = soak(seed, PLACES[seed % PLACES.length]!, 360); runs.set(seed, r); }
    return r;
  };

  it.each(SEEDS)('seed %i, Busy, 6 minutes: no car touches another, none is stuck, the rules of the road hold', (seed) => {
    const r = run(seed);
    expect(r.overlaps).toEqual([]);
    expect(r.nan).toEqual([]);
    expect(r.hitsPlayer).toEqual([]);
    expect(r.wrongWay).toEqual([]);
    expect(r.stops).toEqual([]);
    expect(r.shifts).toEqual([]);
    expect(r.spawns).toEqual([]);
    expect(r.final.aiStats.stuck).toBe(0);
    // Nothing stands for ever: the longest any car stood is a wait in a queue.
    expect(r.maxStill, r.maxStillCar).toBeLessThan(75);
    expect(r.final.events).toEqual([]);
    // The streets round the player stay as full as the difficulty and preset ask.
    expect(r.carTicks / r.ticks).toBeGreaterThan(r.final.aiTarget - 2.5);
    expect(r.newCars).toBeGreaterThan(20);
    expect(r.stopsSeen).toBeGreaterThan(5);
  });

  it('lane changes happen (and some drivers give one up for want of a gap)', () => {
    const total = SEEDS.reduce((n, seed) => n + run(seed).laneChanges, 0);
    expect(total).toBeGreaterThan(20);
    console.log(`lane changes over ${SEEDS.length} seeds: ${total} made, ${SEEDS.reduce((n, seed) => n + run(seed).final.aiStats.laneChangesDropped, 0)} given up; longest standstill ${Math.max(...SEEDS.map((seed) => run(seed).maxStill)).toFixed(1)} s`);
  });

  it('determinism: the same seed gives the same traffic, a different seed different traffic', () => {
    const a = soak(3, PLACES[3]!, 120), b = soak(3, PLACES[3]!, 120), c = soak(4, PLACES[3]!, 120);
    expect(a.hash).toBe(b.hash);
    expect(a.hash).not.toBe(c.hash);
  });

  it.each([[0, 0], [0, 1], [1, 1], [2, 0], [2, 1], [2, 2]])('difficulty %i on preset %i keeps its share of the preset\'s cars round the player', (difficulty, preset) => {
    const r = soak(11, PLACES[2]!, 150, { difficulty, preset });
    const target = trafficTarget(r.final.tuning.traffic, preset);
    expect(r.final.aiTarget).toBe(target);
    expect(r.carTicks / r.ticks).toBeGreaterThan(target - 2.5);
    expect(r.carTicks / r.ticks).toBeLessThanOrEqual(target + 0.01);
    expect(r.overlaps).toEqual([]);
    // All of them near enough to meet.
    for (const c of r.final.ai) expect(Math.hypot(c.x - r.final.car.x, c.z - r.final.car.z)).toBeLessThan(r.final.tuning.traffic.retireFar + 30);
  });

  it('reports the sim cost per tick on the real map for the car count of each preset (Busy)', () => {
    for (const preset of [0, 1, 2]) {
      const s = sim(5, PLACES[1]!, { difficulty: BUSY, preset });
      for (let i = 0; i < 600; i++) step(s, HOLD, FIXED_DT);
      const t0 = performance.now(), n = 6000;
      for (let i = 0; i < n; i++) step(s, HOLD, FIXED_DT);
      const us = ((performance.now() - t0) / n) * 1000;
      console.log(`real map, preset ${preset}: ${s.aiTarget} cars, ${us.toFixed(0)} µs per tick`);
      expect(us).toBeLessThan(4000);
    }
  });
});

describe('right of way on the real map (R8 stage (e))', { timeout: 120_000 }, () => {
  /** An empty street for scripted cars, the player far off on the verge. (Cars that far away are normally taken
      off the road; here they stay.) */
  const staged = (): SimState => {
    const s = sim(1, AWAY, { cars: 0 });
    s.tuning.traffic.retireDistance = 1e9;
    s.tuning.traffic.retireFar = 1e9;
    return s;
  };
  const firstIn = (s: SimState, ids: number[], seconds = 25): number => {
    for (let i = 0; i < seconds * 60; i++) {
      step(s, HOLD, FIXED_DT);
      expect(touching(s.ai)).toEqual([]);
      const c = s.ai.find((o) => ids.includes(o.id) && o.committed >= 0);
      if (c) return c.id;
    }
    return -1;
  };

  it('uncontrolled: two cars arriving together, the one on the right goes first and the other gives way', () => {
    for (const a of entriesOf(UNCONTROLLED)) {
      const b = rightOf(a)!;
      const s = staged();
      s.ai.push(approachCar(s, 900, a, straightFrom(a)!, 30, 10), approachCar(s, 901, b, straightFrom(b)!, 30, 10));
      expect(firstIn(s, [900, 901])).toBe(901);
      // The other slows for it, and both get through.
      let slowest = Infinity;
      for (let i = 0; i < 20 * 60; i++) { step(s, HOLD, FIXED_DT); expect(touching(s.ai)).toEqual([]); const c = s.ai.find((o) => o.id === 900); if (c && c.leg === 0) slowest = Math.min(slowest, c.v); }
      expect(slowest).toBeLessThan(6);
      expect(s.ai.filter((c) => c.leg === 0)).toEqual([]);
    }
  });

  it('uncontrolled: a car with nobody on its right does not stop', () => {
    const a = entriesOf(UNCONTROLLED)[0]!;
    const s = staged();
    s.ai.push(approachCar(s, 900, a, straightFrom(a)!, 40, 10));
    let slowest = Infinity;
    for (let i = 0; i < 10 * 60; i++) { step(s, HOLD, FIXED_DT); for (const c of s.ai) slowest = Math.min(slowest, c.v); }
    expect(slowest).toBeGreaterThan(7);
  });

  it('uncontrolled: four cars arriving at once, each with one on its right, all get through without touching (the stand-off)', () => {
    const s = staged();
    entriesOf(UNCONTROLLED).forEach((e, k) => s.ai.push(approachCar(s, 910 + k, e, straightFrom(e)!, 25, 9)));
    const went = new Set<number>();
    for (let i = 0; i < 45 * 60 && went.size < 4; i++) {
      step(s, HOLD, FIXED_DT);
      expect(touching(s.ai)).toEqual([]);
      for (const c of s.ai) if (c.committed >= 0) went.add(c.id);
    }
    expect(went.size).toBe(4);
  });

  it('a signal, until the lights exist: a lone car makes a full stop, and two cars go in the order they stopped', () => {
    // (Not an arm that comes in from outside the map, nor one whose only way on is out of it: a car on either is
    // taken away while the player is not looking.)
    const inside = (e: EntryInfo): boolean => { const l = edges.find((x) => x.kind === 'lane' && x.to === e.node.id)!.id; return !map.local!.closed[l] && !map.local!.last[l]; };
    const a = entriesOf(SIGNAL).find((e) => straightFrom(e) && rightOf(e) && straightFrom(rightOf(e)!) && inside(e) && inside(rightOf(e)!))!, b = rightOf(a)!;
    const s = staged();
    s.ai.push(approachCar(s, 900, a, straightFrom(a)!, 25, 9));
    let stood = 0;
    for (let i = 0; i < 20 * 60 && s.ai[0]?.committed === -1; i++) { step(s, HOLD, FIXED_DT); if (s.ai[0] && s.ai[0].v < 0.1) stood += FIXED_DT; }
    expect(stood).toBeGreaterThan(0.9);
    // The one on the left stops first, so it goes first.
    const s2 = staged();
    s2.ai.push(approachCar(s2, 900, a, straightFrom(a)!, 12, 6), approachCar(s2, 901, b, straightFrom(b)!, 40, 9));
    expect(firstIn(s2, [900, 901])).toBe(900);
  });

  /** The player rolls into `junction` from `a` just as a car that has the right of way over them is there. Returns
      the rule ids marked. `stopped`: the car has made its stop and stands at its line (a stop-controlled junction). */
  const barge = (a: EntryInfo, stopped: boolean): string[] => {
    const b = rightOf(a)!;
    const h = Math.atan2(a.dx, -a.dz);
    const s = sim(1, { x: a.node.x - a.dx * 9, z: a.node.z - a.dz * 9, h }, { cars: 0 });
    for (let i = 0; i < 20; i++) step(s, HOLD, FIXED_DT);
    toggleGear(s);
    const car = approachCar(s, 900, b, straightFrom(b)!, stopped ? 0.3 : 22, stopped ? 0 : 10);
    if (stopped) Object.assign(car, { stopNode: b.node.id, stopT: 5, arrivedT: s.t - 5, state: 'holding' });
    s.ai.push(car);
    s.car.v = 5;
    for (let i = 0; i < 4 * 60; i++) step(s, { ...NO_INPUT, throttle: 0.5 }, FIXED_DT);
    expect(s.phase).toBe('driving');
    return s.events.map((e) => e.ruleId);
  };

  it('the player is marked for not yielding to the vehicle on the right at an uncontrolled junction', () => {
    expect(barge(entriesOf(UNCONTROLLED)[0]!, false)).toContain('yield.crossTraffic');
  });

  it('the player is marked at a real all-way stop, but not at a signal standing in as one (flagged in the data)', () => {
    const allWay = entriesOf(ALL_WAY).find((e) => rightOf(e) && straightFrom(rightOf(e)!))!;
    expect(barge(allWay, true)).toContain('yield.crossTraffic');
    const signal = entriesOf(SIGNAL).find((e) => straightFrom(e) && rightOf(e) && straightFrom(rightOf(e)!))!;
    expect(barge(signal, true)).toEqual([]);
  });

  it('driving into a car is marked once, and the free drive goes on', () => {
    const a = entriesOf(UNCONTROLLED)[0]!;
    const s = sim(1, { x: a.node.x - a.dx * 30, z: a.node.z - a.dz * 30, h: Math.atan2(a.dx, -a.dz) }, { cars: 0 });
    for (let i = 0; i < 20; i++) step(s, HOLD, FIXED_DT);
    toggleGear(s);
    const car = approachCar(s, 900, a, straightFrom(a)!, 12, 0);
    Object.assign(car, { mode: 'parked', state: 'parked' });   // it will not drive off
    s.ai.push(car);
    for (let i = 0; i < 8 * 60; i++) step(s, { ...NO_INPUT, throttle: 0.6 }, FIXED_DT);
    expect(s.events.filter((e) => e.ruleId.startsWith('collision.')).length).toBe(1);
    expect(s.phase).toBe('driving');
  });
});

describe('the AI never causes a collision on the real map (R6 rules 1 to 3)', { timeout: 600_000 }, () => {
  it('the player parked in a lane of a two-lane one-way street (the start): cars signal, pull round and never touch them', () => {
    for (const seed of [1, 2, 3]) {
      const r = soak(seed, START, 300);
      expect(r.hitsPlayer).toEqual([]);
      expect(r.overlaps).toEqual([]);
      expect(r.shifts).toEqual([]);
      expect(r.final.aiStats.laneChanges).toBeGreaterThan(3);
      expect(r.maxStill, r.maxStillCar).toBeLessThan(75);
    }
  });

  it('the player stopped in the only lane of a residential street: cars wait behind and never touch them', () => {
    const at = STREET_BOOKMARKS[2]!.car;
    for (const seed of [1, 2]) {
      const r = soak(seed, at, 240);
      expect(r.hitsPlayer).toEqual([]);
      expect(r.overlaps).toEqual([]);
    }
  });

  it('a player who rolls through stops and rights of way all over the map at 15 km/h is never hit (Busy, mistakes on)', () => {
    const entries = [...map.entries.values()].filter((e) => junctions.has(e.intersection) && straightFrom(e) && edges.find((l) => l.kind === 'lane' && l.to === e.node.id)!.length > 45);
    let crossed = 0, faults = 0, braked = 0;
    for (const seed of [1, 2]) {
      const picked = entries.filter((_, i) => i % 7 === seed);
      const first = picked[0]!;
      const s = sim(seed, { x: first.node.x - first.dx * 35, z: first.node.z - first.dz * 35, h: Math.atan2(first.dx, -first.dz) }, { difficulty: BUSY });
      for (let i = 0; i < 20; i++) step(s, HOLD, FIXED_DT);
      toggleGear(s);
      for (const entry of picked) {
        const h = Math.atan2(entry.dx, -entry.dz);
        const x0 = entry.node.x - entry.dx * 35, z0 = entry.node.z - entry.dz * 35;
        s.ai = s.ai.filter((o) => Math.hypot(o.x - x0, o.z - z0) > 9);
        Object.assign(s.car, { x: x0, z: z0, h, v: 4, vy: 0, r: 0 });
        // Let the streets round the new place fill before going in.
        for (let i = 0; i < 20 * 60; i++) step(s, HOLD, FIXED_DT);
        s.ai = s.ai.filter((o) => Math.hypot(o.x - s.car.x, o.z - s.car.z) > 9);
        for (let i = 0; i < 60 * 60; i++) {
          const c = s.car;
          const fx = Math.sin(c.h), fz = -Math.cos(c.h);
          const along = (c.x - entry.node.x) * entry.dx + (c.z - entry.node.z) * entry.dz;
          if (along > 22) { crossed++; break; }
          const side = (c.x - entry.node.x) * -entry.dz + (c.z - entry.node.z) * entry.dx;
          // Blind to the rules, not to what is in front of the bonnet.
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
          for (const o of s.ai) if (o.a < -4) braked++;
          expect(touching(s.ai)).toEqual([]);
        }
      }
      expect(s.events.map((e) => e.ruleId)).not.toContain('collision.vehicle');
      expect(crossed).toBeGreaterThan(0);
    }
    console.log(`careless player on the real map: ${crossed} junctions crossed, ${faults} yield faults, ${braked} car-ticks of hard braking`);
    expect(faults).toBeGreaterThan(0);
  });
});

describe('the temperature gauge', () => {
  it('warms up to normal, the middle of its bar, and stays there', () => {
    expect(engineTemp(0)).toBeCloseTo(0.15, 5);
    expect(engineTemp(45)).toBeGreaterThan(0.15);
    expect(engineTemp(45)).toBeLessThan(0.5);
    for (const t of [90, 91, 300, 3600]) expect(engineTemp(t)).toBeCloseTo(0.5, 5);
    // Four of the eight segments, and never the hot colour (over 0.9).
    expect(Math.round(engineTemp(3600) * 8)).toBe(4);
  });
});
