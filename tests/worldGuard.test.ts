import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, setSignal, startSim, step, toggleGear, FIXED_DT, type SimState } from '../src/sim';
import { phase0World } from '../src/world';
import { runDrive, type DriveOptions, type DriverMode } from './drivers';

/* R6 stage (a0) guard: the world grew from one intersection to a grid, and the road test at WILLOW AVE and PRAIRIE ST
   must not notice. Every scripted drive must give exactly the events and points it gave before the change, and the
   car, traffic and pedestrian must move exactly as before, tick for tick.

   The fixture was recorded before stage (a0) touched any code:
     RECORD_WORLD_GUARD=1 npx vitest run tests/worldGuard.test.ts
   Never re-record it to make this pass. A difference is a change to the road test: find out why.

   Re-recorded deliberately on 2026-12-04 for R6 stage (c1), which replaced the two scripted cross-traffic cars with the
   town's traffic AI (its own random stream, so the pedestrian plan moved as well). Every replay still matches its
   drive. What changed: the careful driver is still clean on every case, with different waits at the stop sign; the
   flat-out driver fails the same way; the rolling driver's pedestrian and cross-traffic marks moved between seeds
   (seeds 1, 6, 7, 12 now cut off the pedestrian; 3 gains and 5, 10 lose yield.crossTraffic; 9 swaps the pedestrian
   for cross traffic), and seed 8 no longer ends in a collision (the old scripted car could not brake; the AI does).

   Re-recorded deliberately on 2026-12-07 for R6 stage (c2): denser traffic (queues at stop lines), parking moves,
   drivers' small habits, and the right-of-way judgement shared by the AI and the examiner. Every replay still matches
   its drive. What changed: the careful driver is still clean on every case (it now waits behind cars queued at the
   line, so its times moved); the rolling driver now also cuts off cross traffic on seeds 1 (two cars), 6, 7, 8, 11
   and 12; everything else gives the same result (an AI car no longer brakes for a player closing on it from behind,
   so the flat-out driver's speed fail is the same on every seed). */

const DIR = new URL('./fixtures/', import.meta.url);
const FIXTURE = new URL('./fixtures/world-guard.json', import.meta.url);

interface Case { name: string; seed: number; mode: DriverMode; options?: DriveOptions }

const H = phase0World.road.halfWidth, LANE = phase0World.road.laneOffset;
const CASES: Case[] = [];
for (const mode of ['careful', 'rolling', 'flatOut'] as const) {
  for (let seed = 1; seed <= 12; seed++) CASES.push({ name: `${mode} seed ${seed}`, seed, mode });
}
for (let seed = 1; seed <= 6; seed++) CASES.push({ name: `careful, no head turns, seed ${seed}`, seed, mode: 'careful', options: { turnsHead: false } });
CASES.push(
  { name: 'careful in the parking lane', seed: 1, mode: 'careful', options: { laneX: H - phase0World.parkingPlan.curbGap - 0.9 } },
  { name: 'careful, pulls over far out', seed: 1, mode: 'careful', options: { pullOverX: LANE + 0.7 } },
  { name: 'careful, hugging the curb', seed: 1, mode: 'careful', options: { laneX: H - 0.5 } },
  { name: 'careful, near the curb', seed: 1, mode: 'careful', options: { laneX: H - 1.3 } },
);

/** FNV-1a: a short fingerprint of a whole drive's trace. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const scored = (s: SimState): Record<string, unknown> => ({
  outcome: s.outcome, points: s.points, autoFail: s.autoFail, passed: s.passed, t: Number(s.t.toFixed(6)),
  events: JSON.parse(JSON.stringify(s.events)),
});

/** Runs the driver, then replays its inputs tick by tick to fingerprint the car, traffic and pedestrian. */
function record(c: Case): Record<string, unknown> {
  const { sim, inputs, gearPresses, signals } = runDrive(c.seed, c.mode, c.options);
  const s = createSim({ seed: c.seed, world: phase0World, rules: saskatchewan });
  startSim(s);
  const presses = new Set(gearPresses);
  const trace: string[] = [];
  for (let i = 0; i < inputs.length && s.phase === 'driving'; i++) {
    if (presses.has(i)) toggleGear(s);
    const sig = signals[i];
    if (sig !== undefined) setSignal(s, sig);
    step(s, inputs[i]!, FIXED_DT);
    const k = s.car;
    const ai = s.ai.map((o) => `${o.id}:${o.x.toFixed(4)},${o.z.toFixed(4)},${o.v.toFixed(4)}`).join(';');
    const p = s.ped ? `${s.ped.x.toFixed(4)},${s.ped.z.toFixed(4)}` : '-';
    trace.push(`${k.x.toFixed(4)},${k.z.toFixed(4)},${k.h.toFixed(5)},${k.v.toFixed(4)}/${ai}/${p}/${s.events.length}`);
  }
  return { ...scored(sim), ticks: inputs.length, trace: fnv(trace.join('|')), replay: JSON.stringify(scored(s)) === JSON.stringify(scored(sim)) };
}

describe('stage (a0) guard: the road test is unchanged by the grid', () => {
  const recordNow = process.env.RECORD_WORLD_GUARD === '1';
  const saved: Record<string, unknown> = !recordNow && existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf8')) : {};
  const fresh: Record<string, unknown> = {};

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const r = record(c);
    fresh[c.name] = r;
    expect(r.replay).toBe(true);
    if (recordNow) return;
    expect(saved[c.name], 'the fixture has no result for this case').toBeDefined();
    expect(r).toEqual(saved[c.name]);
  });

  it('writes the fixture when asked', () => {
    if (!recordNow) return;
    mkdirSync(DIR, { recursive: true });
    writeFileSync(FIXTURE, `${JSON.stringify(fresh, null, 1)}\n`);
  });
});
