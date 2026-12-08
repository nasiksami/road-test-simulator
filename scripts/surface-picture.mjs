// Draws the road surface plan of the Saskatoon world from above: asphalt, junction outlines, curbs, painted lines,
// sidewalks, with the lane graph over it, and marks every path that comes too near a curb.
//   npm run world:surface [outDir] [only]     default docs/shots/r8c; `only` = a picture name, to draw just that one
// The plan comes from the game's own builder (src/world/streetSurface.ts), loaded through Vite.

import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const world = JSON.parse(readFileSync(path('../src/world/saskatoon.json'), 'utf8'));
const outDir = process.argv[2] ?? path('../docs/shots/r8c');
const only = process.argv[3];
mkdirSync(outDir, { recursive: true });

const vite = await createServer({ root: path('..'), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const { buildStreetLaneGraph, streetLaneGraphProblems, sameOriginCrossings } = await vite.ssrLoadModule('/src/world/streetLaneGraph.ts');
const { buildStreetSurface, curbClearance } = await vite.ssrLoadModule('/src/world/streetSurface.ts');
const graph = buildStreetLaneGraph(world);
const surface = buildStreetSurface(world, graph);
const tight = curbClearance(world, graph, surface);
const problems = streetLaneGraphProblems(world, graph);
const tangles = sameOriginCrossings ? sameOriginCrossings(world, graph) : [];
await vite.close();

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const TURN = { straight: '#64b5f6', left: '#f06292', right: '#81c784' };

function draw({ view, S, title }) {
  const [x0, z0, x1, z1] = view, PAD = 20, TOP = 46;
  const W = Math.round((x1 - x0) * S) + PAD * 2, H = Math.round((z1 - z0) * S) + PAD + TOP + 26;
  const px = (x) => (PAD + (x - x0) * S).toFixed(1), pz = (z) => (TOP + (z - z0) * S).toFixed(1);
  const d = (line, close = false) => line.map((p, i) => `${i ? 'L' : 'M'}${px(p[0])} ${pz(p[1])}`).join('') + (close ? 'Z' : '');
  const seen = (line) => line.some((p) => p[0] > x0 - 30 && p[0] < x1 + 30 && p[1] > z0 - 30 && p[1] < z1 + 30);
  const close = S >= 2.5;
  let g = `<rect width="${W}" height="${H}" fill="#f4f1ea"/><clipPath id="c"><rect x="${PAD}" y="${TOP}" width="${(x1 - x0) * S}" height="${(z1 - z0) * S}"/></clipPath><g clip-path="url(#c)">`;
  g += `<rect x="${PAD}" y="${TOP}" width="${(x1 - x0) * S}" height="${(z1 - z0) * S}" fill="#a9c79a"/>`;
  for (const b of world.buildings) if (seen(b.poly)) g += `<path d="${d(b.poly, true)}" fill="#cfc8ba" opacity="0.7"/>`;
  for (const l of surface.backLanes) if (seen(l)) g += `<path d="${d(l)}" fill="none" stroke="#6d6a66" stroke-width="${Math.max(1, world.surfacePlan.backLaneWidth * S)}"/>`;
  for (const w of surface.walks) if (seen(w.pts)) g += `<path d="${d(w.pts)}" fill="none" stroke="${w.kind === 'path' ? '#c9b99a' : '#d9d9d6'}" stroke-width="${Math.max(0.8, w.width * S)}"/>`;
  for (const r of surface.roads) {
    const st = r.stations;
    if (!seen(st.map((x) => x.p))) continue;
    g += `<path d="${d([...st.map((x) => x.l), ...st.map((x) => x.r).reverse()], true)}" fill="#44474d"/>`;
  }
  for (const j of surface.junctions) if (seen(j.outline)) g += `<path d="${d(j.outline, true)}" fill="#3a3d43" stroke="#3a3d43" stroke-width="0.5"/>`;
  for (const j of surface.junctions) for (const q of j.patches) if (seen(q)) g += `<path d="${d(q, true)}" fill="#3a3d43"/>`;
  for (const c of surface.curbs) if (seen(c)) g += `<path d="${d(c)}" fill="none" stroke="#f5f5f0" stroke-width="${close ? 1.4 : 0.6}"/>`;
  for (const m of surface.markings) {
    if (!seen(m.pts)) continue;
    g += `<path d="${d(m.pts)}" fill="none" stroke="${m.colour === 'yellow' ? '#f2c230' : '#ffffff'}" stroke-width="${Math.max(close ? 1 : 0.5, m.width * S)}" stroke-dasharray="${m.dashed ? `${3 * S} ${6 * S}` : ''}"/>`;
  }
  if (close) {
    for (const e of graph.edges) {
      if (!seen(e.points)) continue;
      g += `<path d="${d(e.points)}" fill="none" stroke="${e.kind === 'turn' ? TURN[e.turn] : '#b0bec5'}" stroke-width="${e.kind === 'turn' ? 1.1 : 0.7}" opacity="0.9"/>`;
    }
    for (const j of world.junctions) if (j.control !== 'none' && j.x > x0 && j.x < x1 && j.z > z0 && j.z < z1) g += `<text x="${+px(j.x) + 6}" y="${+pz(j.z) - 6}" font-family="Arial" font-size="10" fill="#fff" stroke="#000" stroke-width="2.5" paint-order="stroke">${esc(j.id)} (${j.control})</text>`;
  }
  for (const t of tight) if (t.x > x0 && t.x < x1 && t.z > z0 && t.z < z1) g += `<circle cx="${px(t.x)}" cy="${pz(t.z)}" r="${close ? 6 : 4}" fill="none" stroke="${t.offRoad ? '#ff1744' : '#ff9100'}" stroke-width="2"/>`;
  g += '</g>';
  g += `<text x="${PAD}" y="30" font-family="Arial" font-size="19" font-weight="bold" fill="#111">${esc(title)}</text>`;
  g += `<text x="${PAD}" y="${H - 8}" font-family="Arial" font-size="12" fill="#333">Map data © OpenStreetMap contributors (ODbL), map state ${esc(world.source.osmBase.slice(0, 10))}. Plan from src/world/streetSurface.ts. North is up. Rings: a path within half a car of a curb (orange) or off the asphalt (red).</text>`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${g}</svg>`, W, H };
}

const xs = world.outline.map((p) => p[0]), zs = world.outline.map((p) => p[1]);
const full = [Math.min(...xs) - 60, Math.min(...zs) - 60, Math.max(...xs) + 90, Math.max(...zs) + 60];
const J = (id) => world.junctions.find((j) => j.id === id);
const around = (id, r) => { const j = J(id); if (!j) throw new Error(`no junction ${id}`); return [j.x - r, j.z - r * 0.8, j.x + r, j.z + r * 0.8]; };
const BIG = 'unnamed-secondary-link-x-33rd-street-east-x-3rd-avenue-north-x-warman-road', SPADINA = 'unnamed-primary-link-x-25th-street-east-x-spadina-crescent-x-spadina-crescent-east';
const jobs = [
  ['plan', { view: full, S: 1.25, title: `R8 stage (c): the road surface plan. ${surface.roads.length} streets, ${surface.junctions.length} junction surfaces, ${surface.curbs.length} curb lines` }],
  ['plan-33rd-warman', { view: around(BIG, 105), S: 5, title: '33rd St E, Warman Rd and 3rd Ave N: surface, curbs and paths' }],
  ['plan-25th-spadina', { view: around(SPADINA, 100), S: 5, title: '25th St E, Spadina Cres and the University Bridge ramps: surface, curbs and paths' }],
  ['plan-divided-signal', { view: around('25th-street-east-x-2nd-avenue-north', 70), S: 6, title: '2nd Ave N and 25th St E: a divided road at a signal' }],
  ['plan-skew-fork', { view: around('2nd-avenue-north-x-3rd-avenue-north', 80), S: 6, title: '2nd Ave N forks from 3rd Ave N' }],
  ['plan-residential', { view: around('9th-avenue-north-x-princess-street', 60), S: 8, title: 'A plain residential crossing' }],
  ['plan-start', { view: [-90, -80, 90, 70], S: 6, title: 'The exam centre and the start' }],
];
if (only && J(only)) jobs.push([`junction-${only}`.slice(0, 60), { view: around(only, Number(process.argv[4] ?? 60)), S: 8, title: only }]);
for (const [name, opts] of jobs) {
  if (only && name !== only && !name.startsWith('junction-')) continue;
  const out = draw(opts);
  await sharp(Buffer.from(out.svg)).png().toFile(`${outDir}/${name}.png`);
  console.log(`${name}.png ${out.W}x${out.H}`);
}

const by = (list, key) => { const o = {}; for (const x of list) o[key(x)] = (o[key(x)] ?? 0) + 1; return o; };
console.log(`\nSurface: ${surface.roads.length} street strips (${surface.roads.reduce((n, r) => n + r.stations.length, 0)} cross-sections), ${surface.junctions.length} junction outlines, ${surface.curbs.length} curb lines, ${surface.markings.length} painted lines (${JSON.stringify(by(surface.markings, (m) => m.kind))}), ${surface.walks.length} sidewalk and path pieces`);
console.log(surface.problems.length ? `Surface problems (${surface.problems.length}):\n  ${surface.problems.join('\n  ')}` : 'Surface problems: none');
console.log(`Paths within half a car of a curb, or off the asphalt: ${tight.length} of ${graph.edges.length} (${JSON.stringify(by(tight, (t) => `${t.kind}${t.offRoad ? ' off road' : ''}`))})`);
for (const t of [...tight].sort((a, b) => a.clearance - b.clearance)) console.log(`  ${t.kind} ${t.edge} ${t.intersection ?? t.street} ${t.turn ?? ''}: ${t.offRoad ? 'off the asphalt by' : 'clearance'} ${Math.abs(t.clearance).toFixed(2)} m at ${t.x.toFixed(0)}, ${t.z.toFixed(0)}`);
console.log(`Paths from one arm that cross each other inside a junction: ${tangles.length}`);
for (const t of tangles.slice(0, 40)) console.log(`  ${t}`);
console.log(problems.length ? `\nLane graph: ${problems.length} PROBLEMS:\n${problems.join('\n')}` : '\nLane graph checks: no problems.');
console.log(`Squeezed streets: ${graph.info.squeezed.join(', ') || 'none'}`);
