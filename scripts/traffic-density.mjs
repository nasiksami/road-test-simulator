// Where the traffic is, around a player driving the test route on the real map: a picture and numbers.
//   node scripts/traffic-density.mjs <out.png> [difficulty=busy] [preset=1] [seeds=3]
// The player's car is carried along the route at 40 km/h (as the performance runs do); the traffic is the game's own
// sim. Every second each traffic car is noted: where on the map, where from the player (distance and direction from
// the way the player faces), and the class of street it is on. Prints the numbers as JSON on the last line.

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = process.argv[2] ?? path('../artifacts/traffic-density.png');
const difficulty = Math.max(0, ['easy', 'normal', 'busy'].indexOf(process.argv[3] ?? 'busy'));
const preset = Number(process.argv[4] ?? 1);
const seeds = Number(process.argv[5] ?? 3);
const title = process.argv[6] ?? '';
mkdirSync(dirname(out), { recursive: true });
const world = JSON.parse(readFileSync(path('../src/world/saskatoon.json'), 'utf8'));

const vite = await createServer({ root: path('..'), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const load = (m) => vite.ssrLoadModule(m);
const { createSim, startSim, step, NO_INPUT, FIXED_DT } = await load('/src/sim/index.ts');
const { phase0World } = await load('/src/world/index.ts');
const { saskatchewan } = await load('/src/rules/packs/saskatchewan.ts');
const { buildStreetLaneGraph } = await load('/src/world/streetLaneGraph.ts');
const { streetTrafficMap } = await load('/src/sim/streetTraffic.ts');
const { defaultTuning } = await load('/src/config/tuning.ts');
const { RouteFollower } = await load('/src/ui/perfRun.ts');

const graph = buildStreetLaneGraph(world);
const map = streetTrafficMap(world, graph);
const GROUPS = ['arterial', 'collector', 'residential'];
const groupOf = (cls) => (cls.startsWith('primary') || cls.startsWith('secondary') ? 'arterial' : cls.startsWith('tertiary') ? 'collector' : 'residential');
const clsOf = new Map(world.streets.map((s) => [s.id, groupOf(s.cls)]));
const edgeGroup = (e) => clsOf.get(e.street) ?? (e.intersection ? null : 'residential');

// The stubs that lead out of the map: lanes that only leave it, or are reached only from outside it.
const closed = new Uint8Array(graph.edges.length);
{
  const into = graph.nodes.map(() => []), outOf = graph.nodes.map(() => []);
  for (const e of graph.edges) if (e.kind === 'lane' || e.kind === 'turn') { into[e.to].push(e); outOf[e.from].push(e); }
  for (let changed = true; changed;) {
    changed = false;
    for (const e of graph.edges) {
      if (closed[e.id] || (e.kind !== 'lane' && e.kind !== 'turn')) continue;
      const outs = outOf[e.to], ins = into[e.from];
      const doomed = graph.nodes[e.to].end === 'sink' || (outs.length > 0 && outs.every((o) => closed[o.id]));
      const fed = e.kind === 'lane' && (graph.nodes[e.from].end === 'source' || (ins.length > 0 && ins.every((i) => closed[i.id] && i.kind === 'lane')));
      if (doomed || fed) { closed[e.id] = 1; changed = true; }
    }
  }
}

// Lane length by class, as points every 10 m, in cells: how much of each class is within reach of the player.
const CELL = 100, lanePts = new Map();
for (const e of graph.edges) {
  // Lanes of the stubs that lead out of the map are closed (map polish pack A1): they are not counted, and
  // neither are cars on them, so that runs from before and after that change measure the same streets.
  if (e.kind !== 'lane' || closed[e.id]) continue;
  const g = edgeGroup(e);
  let carried = 5;
  for (let i = 1; i < e.points.length; i++) {
    const a = e.points[i - 1], b = e.points[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (; carried < L; carried += 10) {
      const p = [a[0] + ((b[0] - a[0]) * carried) / L, a[1] + ((b[1] - a[1]) * carried) / L, g];
      const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
      if (!lanePts.has(k)) lanePts.set(k, []);
      lanePts.get(k).push(p);
    }
    carried -= L;
  }
}
const REACH = 260, NEAR = 150, RINGS = [60, 120, 200, 300];
const SECTORS = 8;
const stats = {
  samples: 0, cars: 0, near: 0, within: [0, 0, 0, 0, 0],
  carSeconds: { arterial: 0, collector: 0, residential: 0, junction: 0 },
  laneKmSeconds: { arterial: 0, collector: 0, residential: 0 },
  sector: Array(SECTORS).fill(0), sectorEmpty: Array(SECTORS).fill(0), sectorOpen: Array(SECTORS).fill(0),
  nearHist: Array(12).fill(0), alone: 0, onClosed: 0,
};
const dots = [], rel = [];
const born = { arterial: 0, collector: 0, residential: 0, junction: 0 }, seen = new Set();
const speedSum = { arterial: 0, collector: 0, residential: 0 }, speedN = { arterial: 0, collector: 0, residential: 0 };

for (let seed = 1; seed <= seeds; seed++) {
  const tuning = defaultTuning();
  tuning.traffic.difficulty = difficulty;
  tuning.quality.preset = preset;
  // TUNE=traffic.spawnArterial=6,traffic.spawnFar=220 tries other values without editing the game.
  for (const pair of (process.env.TUNE ?? '').split(',').filter(Boolean)) { const [k, v] = pair.split('='), [sec, name] = k.split('.'); tuning[sec][name] = Number(v); }
  const sim = createSim({ seed: seed * 101, world: phase0World, rules: saskatchewan, tuning, free: { x: world.start.x, z: world.start.z, heading: world.start.heading, traffic: map } });
  startSim(sim);
  const follower = new RouteFollower(world.route.line, 40 / 3.6);
  const hold = { ...NO_INPUT, brake: 1 };
  let tick = 0;
  while (!follower.done && tick < 60 * 60 * 20) {
    const pose = follower.advance(FIXED_DT);
    Object.assign(sim.car, { x: pose.x, z: pose.z, h: pose.h, v: pose.v, vy: 0, r: 0 });
    step(sim, hold, FIXED_DT);
    Object.assign(sim.car, { x: pose.x, z: pose.z, h: pose.h, v: pose.v });
    tick++;
    if (tick % 60 || tick < 60 * 20) continue;     // the first 20 s: the streets are still filling
    const px = pose.x, pz = pose.z, fx = Math.sin(pose.h), fz = -Math.cos(pose.h);
    stats.samples++;
    // Lane within reach, by class and by direction.
    const open = Array(SECTORS).fill(0);
    for (let cx = Math.floor((px - REACH) / CELL); cx <= Math.floor((px + REACH) / CELL); cx++) {
      for (let cz = Math.floor((pz - REACH) / CELL); cz <= Math.floor((pz + REACH) / CELL); cz++) {
        for (const p of lanePts.get(`${cx},${cz}`) ?? []) {
          const dx = p[0] - px, dz = p[1] - pz, d = Math.hypot(dx, dz);
          if (d > REACH) continue;
          stats.laneKmSeconds[p[2]] += 0.01;
          if (d > 40 && d < 200) open[sectorOf(dx, dz, fx, fz)] += 10;
        }
      }
    }
    const got = Array(SECTORS).fill(0);
    let near = 0;
    for (const c of sim.ai) {
      if (c.mode !== 'drive') continue;
      const dx = c.x - px, dz = c.z - pz, d = Math.hypot(dx, dz);
      stats.cars++;
      { const e0 = graph.edges[c.route[c.leg]], g0 = e0 && e0.kind === 'lane' ? edgeGroup(e0) : null; const key = seed * 100000 + c.id; if (!seen.has(key)) { seen.add(key); born[g0 ?? 'junction']++; } if (g0) { speedSum[g0] += c.v; speedN[g0]++; } }
      stats.within[RINGS.findIndex((r) => d < r) < 0 ? 4 : RINGS.findIndex((r) => d < r)]++;
      if (d < NEAR) near++;
      dots.push([c.x, c.z]);
      rel.push([dx * -fz + dz * fx, -(dx * fx + dz * fz)]);   // right, and back (so ahead is up)
      if (d <= REACH) {
        const e = graph.edges[c.route[c.leg]];
        const g = e && e.kind === 'lane' ? edgeGroup(e) : null;
        if (e && closed[e.id]) stats.onClosed++; else stats.carSeconds[g ?? 'junction']++;
      }
      if (d > 40 && d < 200) { const k = sectorOf(dx, dz, fx, fz); stats.sector[k]++; got[k]++; }
    }
    for (let k = 0; k < SECTORS; k++) if (open[k] >= 150) { stats.sectorOpen[k]++; if (!got[k]) stats.sectorEmpty[k]++; }
    stats.near += near;
    stats.nearHist[Math.min(11, near)]++;
    if (near === 0) stats.alone++;
  }
}
await vite.close();

/** Which of eight directions from the player, 0 = ahead, clockwise. */
function sectorOf(dx, dz, fx, fz) {
  const a = Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz);     // 0 ahead, positive to the right
  return ((Math.round(a / (Math.PI / 4)) % SECTORS) + SECTORS) % SECTORS;
}

const n = stats.samples;
const perKm = Object.fromEntries(GROUPS.map((g) => [g, +(stats.carSeconds[g] / Math.max(1e-9, stats.laneKmSeconds[g])).toFixed(2)]));
const numbers = {
  difficulty: ['easy', 'normal', 'busy'][difficulty], preset: ['low', 'medium', 'high'][preset], seeds, samples: n,
  carsOnAverage: +(stats.cars / n).toFixed(1),
  within150m: +(stats.near / n).toFixed(1),
  noneWithin150mPct: +((100 * stats.alone) / n).toFixed(1),
  carsPerLaneKm: perKm,
  arterialToResidential: +(perKm.arterial / Math.max(1e-9, perKm.residential)).toFixed(2),
  byDistancePct: Object.fromEntries(['0-60', '60-120', '120-200', '200-300', '300+'].map((k, i) => [k, +((100 * stats.within[i]) / stats.cars).toFixed(1)])),
  sectorSharePct: stats.sector.map((v) => +((100 * v) / Math.max(1, stats.sector.reduce((a, b) => a + b, 0))).toFixed(1)),
  onClosedStubsPct: +((100 * stats.onClosed) / Math.max(1, stats.cars)).toFixed(1),
  bornOnPct: Object.fromEntries(Object.entries(born).map(([k, v]) => [k, +((100 * v) / Math.max(1, seen.size)).toFixed(0)])),
  meanKmh: Object.fromEntries(GROUPS.map((k) => [k, +((3.6 * speedSum[k]) / Math.max(1, speedN[k])).toFixed(0)])),
  laneKmSharePct: Object.fromEntries(GROUPS.map((k) => [k, +((100 * stats.laneKmSeconds[k]) / (stats.laneKmSeconds.arterial + stats.laneKmSeconds.collector + stats.laneKmSeconds.residential)).toFixed(0)])),
  sectorEmptyPct: stats.sectorEmpty.map((v, k) => +((100 * v) / Math.max(1, stats.sectorOpen[k])).toFixed(1)),
};

// --- The picture: the map with every noted car, and the same cars as the player saw them (ahead is up).
const xs = world.outline.map((p) => p[0]), zs = world.outline.map((p) => p[1]);
const x0 = Math.min(...xs) - 60, x1 = Math.max(...xs) + 60, z0 = Math.min(...zs) - 60, z1 = Math.max(...zs) + 60;
const S = 0.62, PAD = 20, TOP = 64, W1 = Math.round((x1 - x0) * S), H1 = Math.round((z1 - z0) * S);
const R = 330, W = PAD * 3 + W1 + R * 2, H = TOP + Math.max(H1, R * 2 + 250) + 40;
const px = (x) => (PAD + (x - x0) * S).toFixed(1), pz = (z) => (TOP + (z - z0) * S).toFixed(1);
const d = (line) => line.map((p, i) => `${i ? 'L' : 'M'}${px(p[0])} ${pz(p[1])}`).join('');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const COLOUR = { arterial: '#8c8f96', collector: '#a5a8ae', residential: '#c3c5c9' };
let g = `<rect width="${W}" height="${H}" fill="#f4f1ea"/>`;
g += `<text x="${PAD}" y="28" font-family="sans-serif" font-size="20" font-weight="700" fill="#222">Traffic density${title ? ': ' + esc(title) : ''}</text>`;
g += `<text x="${PAD}" y="50" font-family="sans-serif" font-size="13" fill="#444">${numbers.difficulty}, ${numbers.preset} preset, ${seeds} drives of the route at 40 km/h, one dot per car per second. © OpenStreetMap contributors</text>`;
for (const l of world.water) g += `<path d="${d(l)}" fill="none" stroke="#a9c8e6" stroke-width="3"/>`;
for (const s of world.streets) g += `<path d="${d(s.line)}" fill="none" stroke="${COLOUR[groupOf(s.cls)]}" stroke-width="${Math.max(2, s.pieces[0].width * S)}" stroke-linecap="round"/>`;
g += `<path d="${d(world.route.line)}" fill="none" stroke="#f2c230" stroke-width="2" stroke-dasharray="6 5"/>`;
for (const p of dots) g += `<circle cx="${px(p[0])}" cy="${pz(p[1])}" r="2.4" fill="#d81b60" fill-opacity="0.16"/>`;
// Round the player.
const cx = PAD * 2 + W1 + R, cy = TOP + R + 10, K = (R - 10) / 320;
g += `<circle cx="${cx}" cy="${cy}" r="${R - 4}" fill="#eceae3" stroke="#bbb"/>`;
for (const r of [60, 120, 200, 300]) g += `<circle cx="${cx}" cy="${cy}" r="${r * K}" fill="none" stroke="#c9c6bd" stroke-dasharray="3 4"/><text x="${cx + 4}" y="${cy - r * K - 3}" font-family="sans-serif" font-size="11" fill="#777">${r} m</text>`;
for (let k = 0; k < SECTORS; k++) { const a = (k + 0.5) * Math.PI / 4; g += `<line x1="${cx}" y1="${cy}" x2="${cx + Math.sin(a) * (R - 4)}" y2="${cy - Math.cos(a) * (R - 4)}" stroke="#d6d3ca"/>`; }
for (const p of rel) if (Math.hypot(p[0], p[1]) < 320) g += `<circle cx="${(cx + p[0] * K).toFixed(1)}" cy="${(cy + p[1] * K).toFixed(1)}" r="2.2" fill="#1e5fbf" fill-opacity="0.13"/>`;
g += `<path d="M${cx} ${cy - 11}L${cx + 7} ${cy + 8}L${cx} ${cy + 4}L${cx - 7} ${cy + 8}Z" fill="#ff5a3c" stroke="#fff"/>`;
g += `<text x="${cx}" y="${cy - R - 2}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#444">ahead of the player</text>`;
for (let k = 0; k < SECTORS; k++) {
  const a = k * Math.PI / 4, rr = R * 0.72;
  g += `<text x="${cx + Math.sin(a) * rr}" y="${cy - Math.cos(a) * rr}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="700" fill="#123">${numbers.sectorSharePct[k]}%</text>`;
  g += `<text x="${cx + Math.sin(a) * rr}" y="${cy - Math.cos(a) * rr + 14}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#a02">empty ${numbers.sectorEmptyPct[k]}%</text>`;
}
const lines = [
  `Cars on the map on average: ${numbers.carsOnAverage}; within 150 m of the player: ${numbers.within150m}`,
  `No car within 150 m: ${numbers.noneWithin150mPct} % of the time`,
  `Cars per km of lane within 260 m: arterial ${perKm.arterial}, collector ${perKm.collector}, residential ${perKm.residential}`,
  `Arterial to residential: ${numbers.arterialToResidential} to 1`,
  `By distance: ${Object.entries(numbers.byDistancePct).map(([k, v]) => `${k} m ${v} %`).join(', ')}`,
  `Each direction: share of the cars 40 to 200 m away, and how often it had streets but no car ("empty")`,
];
lines.forEach((t, i) => { g += `<text x="${PAD * 2 + W1}" y="${cy + R + 30 + i * 20}" font-family="sans-serif" font-size="13" fill="#222">${esc(t)}</text>`; });
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${g}</svg>`)).png().toFile(out);
console.log(JSON.stringify(numbers));
