// The traffic on one street of the real map, lane by lane: a picture and numbers.
//   node scripts/traffic-street.mjs <out.png> [street id prefix=25th-street-east] [minutes=6] [title]
// The player stands at three places beside the street in turn (a quarter, half and three quarters of the way along,
// 40 m off it), on Busy and the Medium preset; the traffic is the game's own sim. Every second each car on a lane of
// the street is noted. Prints, for each direction and lane, the cars per lane-km within reach of the player.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = process.argv[2], prefix = process.argv[3] ?? '25th-street-east', minutes = Number(process.argv[4] ?? 6), title = process.argv[5] ?? '';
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
const graph = buildStreetLaneGraph(world), map = streetTrafficMap(world, graph);

const REACH = 220;
const lanes = graph.edges.filter((e) => e.kind === 'lane' && e.street?.startsWith(prefix));
const pts = lanes.flatMap((e) => e.points);
// The street's long axis, for the three standing places and for the picture.
const cx = pts.reduce((n, p) => n + p[0], 0) / pts.length, cz = pts.reduce((n, p) => n + p[1], 0) / pts.length;
let sxx = 0, sxz = 0, szz = 0;
for (const p of pts) { sxx += (p[0] - cx) ** 2; sxz += (p[0] - cx) * (p[1] - cz); szz += (p[1] - cz) ** 2; }
const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz), ax = [Math.cos(ang), Math.sin(ang)], ay = [-ax[1], ax[0]];
const along = (p) => (p[0] - cx) * ax[0] + (p[1] - cz) * ax[1], across = (p) => (p[0] - cx) * ay[0] + (p[1] - cz) * ay[1];
const lo = Math.min(...pts.map(along)), hi = Math.max(...pts.map(along));
// Stand on the side of the street the rest of the map is on.
const mx = world.streets.flatMap((s) => s.line).reduce((n, p) => n + across(p), 0);
const side = mx >= 0 ? 1 : -1;
const stands = [0.25, 0.5, 0.75].map((k) => { const a = lo + (hi - lo) * k; return [cx + ax[0] * a + ay[0] * 40 * side, cz + ax[1] * a + ay[1] * 40 * side]; });

// Which way a lane runs along the street's long axis, by compass.
const wayOf = (e) => { const a = e.points[0], b = e.points[e.points.length - 1], dx = b[0] - a[0], dz = b[1] - a[1]; return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'eastbound' : 'westbound') : dz > 0 ? 'southbound' : 'northbound'; };
const keyOf = (e) => `${wayOf(e)} ${e.lane === 0 ? 'left' : e.lane === 1 ? 'right' : 'lane ' + e.lane} lane`;
const carS = {}, laneM = {}, dots = [];
for (let n = 0; n < stands.length; n++) {
  const [px, pz] = stands[n];
  for (const e of lanes) {
    let m = 0;
    for (let i = 1; i < e.points.length; i++) { const a = e.points[i - 1], b = e.points[i]; if (Math.hypot((a[0] + b[0]) / 2 - px, (a[1] + b[1]) / 2 - pz) < REACH) m += Math.hypot(b[0] - a[0], b[1] - a[1]); }
    const k = `${e.street.slice(prefix.length + 1)} ${keyOf(e)}`;
    laneM[k] = (laneM[k] ?? 0) + m * minutes * 60;
  }
  const tuning = defaultTuning();
  tuning.traffic.difficulty = 2; tuning.quality.preset = 1;
  const s = createSim({ seed: 21 + n, world: phase0World, rules: saskatchewan, tuning, free: { x: px, z: pz, heading: 0, traffic: map } });
  startSim(s);
  for (let i = 0; i < minutes * 3600; i++) {
    step(s, { ...NO_INPUT, brake: 1 }, FIXED_DT);
    if (i % 60) continue;
    for (const c of s.ai) {
      const e = graph.edges[c.route[c.leg]];
      if (!e || e.kind !== 'lane' || !e.street?.startsWith(prefix) || c.mode !== 'drive' || Math.hypot(c.x - px, c.z - pz) > REACH) continue;
      const k = `${e.street.slice(prefix.length + 1)} ${keyOf(e)}`;
      carS[k] = (carS[k] ?? 0) + 1;
      dots.push([c.x, c.z, wayOf(e) === 'eastbound' || wayOf(e) === 'southbound' ? 1 : -1, e.lane]);
    }
  }
}
await vite.close();

// By direction and lane over the whole street, and the blocks with a lane that never saw a car.
const total = {}, totalM = {};
for (const k of Object.keys(laneM)) { const g = k.replace(/^\d+ /, ''); total[g] = (total[g] ?? 0) + (carS[k] ?? 0); totalM[g] = (totalM[g] ?? 0) + laneM[k]; }
const perKm = Object.fromEntries(Object.keys(totalM).sort().map((g) => [g, +((1000 * total[g]) / Math.max(1, totalM[g])).toFixed(2)]));
const empty = Object.keys(laneM).filter((k) => laneM[k] > 20 * minutes * 60 && !(carS[k] > 0)).sort().map((k) => `block ${k}`);

const W = 1800, H = 420, k = (W - 80) / (hi - lo), X = (p) => 40 + (along(p) - lo) * k, Y = (p) => H / 2 + 20 + across(p) * k * 3;
const COL = { '1:0': '#1565c0', '1:1': '#42a5f5', '1:2': '#90caf9', '-1:0': '#c62828', '-1:1': '#ef5350', '-1:2': '#ef9a9a' };
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#f4f1ea"/>`;
for (const e of lanes) svg += `<polyline points="${e.points.map((p) => `${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(' ')}" fill="none" stroke="#bbb" stroke-width="5"/>`;
for (const d of dots) svg += `<circle cx="${X(d).toFixed(1)}" cy="${Y(d).toFixed(1)}" r="2.2" fill="${COL[`${d[2]}:${d[3]}`] ?? '#444'}" fill-opacity="0.55"/>`;
for (const p of stands) svg += `<circle cx="${X(p).toFixed(1)}" cy="${Y(p).toFixed(1)}" r="7" fill="none" stroke="#000" stroke-width="2"/>`;
svg += `<text x="40" y="30" font-family="Arial" font-size="20" font-weight="700">${prefix}: ${title}</text>`;
svg += `<text x="40" y="56" font-family="Arial" font-size="15">Each dot is a car, once a second, ${minutes} min at each of three places (rings). Across the street is drawn three times wider than along it. Blue: east or south; red: west or north; paler: the right lane.</text>`;
svg += `<text x="40" y="${H - 38}" font-family="Arial" font-size="15">Cars per lane-km: ${Object.entries(perKm).map(([g, v]) => `${g}: ${v}`).join('   ')}</text>`;
svg += `<text x="40" y="${H - 16}" font-family="Arial" font-size="15">Lanes of a block that never had a car: ${empty.length ? empty.join('; ') : 'none'}</text></svg>`;
await sharp(Buffer.from(svg)).png().toFile(out);
console.log(JSON.stringify({ street: prefix, dots: dots.length, carsPerLaneKm: perKm, emptyLanes: empty }));
