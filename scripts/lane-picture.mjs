// Draws the lane graph and the people network of the Saskatoon world over the map, for checking them by eye.
//   npm run world:lanes [outDir]     default docs/shots/r8b
// Writes lanes.png and people.png (the whole area) and close-ups of the awkward junctions.
// The graph comes from the game's own generator (src/world/streetLaneGraph.ts), loaded through Vite, so what you
// see is what traffic and people will follow. It also prints the generator's checks and the junction counts.

import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const world = JSON.parse(readFileSync(path('../src/world/saskatoon.json'), 'utf8'));
const outDir = process.argv[2] ?? path('../docs/shots/r8b');
mkdirSync(outDir, { recursive: true });

const vite = await createServer({ root: path('..'), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const { buildStreetLaneGraph, streetLaneGraphProblems, pedConnectivity } = await vite.ssrLoadModule('/src/world/streetLaneGraph.ts');
const graph = buildStreetLaneGraph(world);
const problems = streetLaneGraphProblems(world, graph);
await vite.close();

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const TURN = { straight: '#1e88e5', left: '#d81b60', right: '#2e9e44' };
const HOLD = { stop: '#e53935', signal: '#19a04b', yield: '#f9a825', uncontrolled: '#6a1b9a' };
const along = (line, m) => {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (m <= L || i === line.length - 1) { const f = L ? Math.min(1, m / L) : 0; return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], d: L ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [0, -1] }; }
    m -= L;
  }
  return { p: line[0], d: [0, -1] };
};

function draw({ view, S, title, mode, legend }) {
  const [x0, z0, x1, z1] = view, PAD = 20, TOP = 46, LEG = legend ? 320 : 0;
  const W = Math.round((x1 - x0) * S) + PAD * 2 + LEG, H = Math.round((z1 - z0) * S) + PAD + TOP + 26;
  const px = (x) => (PAD + (x - x0) * S).toFixed(1), pz = (z) => (TOP + (z - z0) * S).toFixed(1);
  const d = (line, close = false) => line.map((p, i) => `${i ? 'L' : 'M'}${px(p[0])} ${pz(p[1])}`).join('') + (close ? 'Z' : '');
  const seen = (line) => line.some((p) => p[0] > x0 - 40 && p[0] < x1 + 40 && p[1] > z0 - 40 && p[1] < z1 + 40);
  const close = S >= 2.5;
  let g = `<rect width="${W}" height="${H}" fill="#f4f1ea"/><clipPath id="c"><rect x="${PAD}" y="${TOP}" width="${(x1 - x0) * S}" height="${(z1 - z0) * S}"/></clipPath><g clip-path="url(#c)">`;
  g += `<rect x="${PAD}" y="${TOP}" width="${(x1 - x0) * S}" height="${(z1 - z0) * S}" fill="#eceae3"/>`;
  for (const a of world.areas) if (seen(a.poly)) g += `<path d="${d(a.poly, true)}" fill="${a.kind === 'park' ? '#dcebd3' : a.kind === 'school' ? '#fbeed6' : '#e3e3e3'}"/>`;
  for (const l of world.water) if (seen(l)) g += `<path d="${d(l)}" fill="none" stroke="#a9c8e6" stroke-width="${Math.max(2, 3 * S)}"/>`;
  for (const b of world.buildings) if (seen(b.poly)) g += `<path d="${d(b.poly, true)}" fill="${b.backdrop ? '#e0ddd5' : '#d8d2c6'}"/>`;
  // Streets at their real width.
  const cut = (s, from, to) => { const pts = [along(s.line, from).p]; let m = 0; for (let i = 1; i < s.line.length; i++) { m += Math.hypot(s.line[i][0] - s.line[i - 1][0], s.line[i][1] - s.line[i - 1][1]); if (m > from && m < to) pts.push(s.line[i]); } pts.push(along(s.line, to).p); return pts; };
  for (const s of world.streets) if (seen(s.line)) for (const p of s.pieces) g += `<path d="${d(cut(s, p.from, p.to))}" fill="none" stroke="${mode === 'people' ? '#c9c9cc' : '#b9bbc2'}" stroke-width="${Math.max(2, p.width * S)}" stroke-linejoin="round"/>`;
  const arrow = (p, dir, a, colour) => `<path d="M${(+px(p[0]) + dir[0] * a).toFixed(1)} ${(+pz(p[1]) + dir[1] * a).toFixed(1)}L${(+px(p[0]) - dir[0] * a - dir[1] * a * 0.7).toFixed(1)} ${(+pz(p[1]) - dir[1] * a + dir[0] * a * 0.7).toFixed(1)}L${(+px(p[0]) - dir[0] * a + dir[1] * a * 0.7).toFixed(1)} ${(+pz(p[1]) - dir[1] * a - dir[0] * a * 0.7).toFixed(1)}Z" fill="${colour}"/>`;

  if (mode === 'lanes') {
    // Where lanes may be changed: a pale band between the two lanes.
    if (close) for (const c of graph.laneChanges) {
      if (c.from > c.to) continue;
      const a = graph.edges[c.from], b = graph.edges[c.to];
      if (!seen(a.points)) continue;
      const pts = [];
      for (let m = c.s0; m <= c.s1; m += 4) { const p = along(a.points, m).p, q = along(b.points, Math.min(b.length, m)).p; pts.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); }
      if (pts.length > 1) g += `<path d="${d(pts)}" fill="none" stroke="#ffb300" stroke-width="${Math.max(1.5, 1.1 * S)}" stroke-dasharray="7 5" opacity="0.9"/>`;
    }
    for (const e of graph.edges) {
      if (!seen(e.points)) continue;
      if (e.kind === 'lane') {
        g += `<path d="${d(e.points)}" fill="none" stroke="${e.schoolZone ? '#ec407a' : '#263238'}" stroke-width="${close ? 1.6 : 1}"/>`;
        const step = close ? 28 : 70;
        for (let m = Math.min(e.length / 2, step / 2); m < e.length; m += step) { const { p, d: dir } = along(e.points, m); g += arrow(p, dir, close ? 4 : 2.6, '#263238'); }
      } else {
        g += `<path d="${d(e.points)}" fill="none" stroke="${TURN[e.turn]}" stroke-width="${close ? 1.4 : 0.8}" opacity="${close ? 0.85 : 0.7}"/>`;
        if (close && e.length > 5) { const { p, d: dir } = along(e.points, e.length * 0.55); g += arrow(p, dir, 3, TURN[e.turn]); }
      }
    }
    if (close) for (const c of graph.conflicts) if (c.x > x0 && c.x < x1 && c.z > z0 && c.z < z1) g += `<circle cx="${px(c.x)}" cy="${pz(c.z)}" r="${c.kind === 'merge' ? 2.4 : 1.6}" fill="${c.kind === 'merge' ? '#ff6f00' : '#111'}" opacity="0.75"/>`;
    // Holds: a bar across the end of each arriving lane, coloured by what the driver must do there.
    for (const n of graph.nodes) {
      if (n.x < x0 || n.x > x1 || n.z < z0 || n.z > z1) continue;
      const hold = n.holds.find((h) => h.kind !== 'crosswalk');
      const inn = graph.edges.find((e) => e.to === n.id && e.kind === 'lane');
      if (hold && inn) {
        const dir = along(inn.points, inn.length).d, w = close ? 1.5 * S : 2.4;
        g += `<path d="M${(+px(n.x) - dir[1] * w).toFixed(1)} ${(+pz(n.z) + dir[0] * w).toFixed(1)}L${(+px(n.x) + dir[1] * w).toFixed(1)} ${(+pz(n.z) - dir[0] * w).toFixed(1)}" stroke="${HOLD[hold.kind]}" stroke-width="${close ? 3.5 : 2.2}"/>`;
      }
      if (n.end === 'source' || n.end === 'sink') g += `<circle cx="${px(n.x)}" cy="${pz(n.z)}" r="${close ? 4 : 2.6}" fill="${n.end === 'source' ? '#00acc1' : '#fff'}" stroke="#00838f" stroke-width="1.2"/>`;
    }
  } else {
    const COL = { sidewalk: '#1565c0', corner: '#8e24aa', path: '#5d8f4b', driveway: '#888' };
    for (const e of graph.ped.edges) {
      if (!seen(e.points)) continue;
      const cw = e.kind === 'crosswalk';
      const colour = cw ? (e.signals ? '#19a04b' : e.marked ? '#00838f' : '#757575') : e.generated && e.kind === 'sidewalk' ? '#ef6c00' : COL[e.kind];
      g += `<path d="${d(e.points)}" fill="none" stroke="${colour}" stroke-width="${cw ? (close ? 3.2 : 2) : close ? 1.6 : 0.9}" stroke-dasharray="${e.generated ? (close ? '5 3' : '3 2') : ''}"/>`;
    }
    if (close) {
      for (const n of graph.ped.nodes) if (n.x > x0 && n.x < x1 && n.z > z0 && n.z < z1 && n.kind !== 'sidewalk') g += `<circle cx="${px(n.x)}" cy="${pz(n.z)}" r="2.6" fill="${n.kind === 'wait' ? '#fdd835' : '#fff'}" stroke="#333" stroke-width="0.8"/>`;
      for (const c of graph.pedConflicts) if (c.x > x0 && c.x < x1 && c.z > z0 && c.z < z1) g += `<circle cx="${px(c.x)}" cy="${pz(c.z)}" r="1.5" fill="#d50000"/>`;
      for (const e of graph.edges) if (seen(e.points)) g += `<path d="${d(e.points)}" fill="none" stroke="#263238" stroke-width="0.6" opacity="0.45"/>`;
    }
  }
  // Names.
  if (close) for (const j of world.junctions) if (j.control !== 'none' && j.x > x0 && j.x < x1 && j.z > z0 && j.z < z1) g += `<text x="${+px(j.x) + 6}" y="${+pz(j.z) - 6}" font-family="Arial" font-size="10" fill="#111" stroke="#fff" stroke-width="2.5" paint-order="stroke">${esc(j.id)} (${j.control})</text>`;
  const longest = new Map();
  for (const s of world.streets) if (!s.name.startsWith('(')) { const mid = along(s.line, s.length / 2).p; if (mid[0] < x0 + 20 || mid[0] > x1 - 20 || mid[1] < z0 + 10 || mid[1] > z1 - 10) continue; const b = longest.get(s.name); if (!b || s.length > b.length) longest.set(s.name, s); }
  for (const s of longest.values()) {
    const { p, d: dir } = along(s.line, s.length / 2);
    let ang = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI; if (ang > 90 || ang < -90) ang += 180;
    g += `<text transform="translate(${px(p[0])} ${pz(p[1])}) rotate(${ang.toFixed(0)})" y="-${Math.max(7, 6 * S)}" text-anchor="middle" font-family="Arial" font-size="${close ? 13 : 10}" font-weight="bold" fill="#333" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(s.name)}</text>`;
  }
  g += '</g>';
  g += `<text x="${PAD}" y="30" font-family="Arial" font-size="19" font-weight="bold" fill="#111">${esc(title)}</text>`;
  g += `<text x="${PAD}" y="${H - 8}" font-family="Arial" font-size="12" fill="#333">Map data © OpenStreetMap contributors (ODbL), map state ${esc(world.source.osmBase.slice(0, 10))}. Graph from src/world/streetLaneGraph.ts. North is up.</text>`;
  const bar = close ? 20 : 200;
  g += `<path d="M${W - LEG - PAD - bar * S} ${H - 12}h${bar * S}" stroke="#111" stroke-width="3"/><text x="${W - LEG - PAD - bar * S - 6}" y="${H - 8}" text-anchor="end" font-family="Arial" font-size="12">${bar} m</text>`;
  if (legend) {
    let y = TOP + 16; const x = W - LEG + 8;
    for (const [mark, text] of legend) {
      if (mark === null) { g += `<text x="${x}" y="${y + 4}" font-family="Arial" font-size="13" font-weight="bold">${esc(text)}</text>`; y += 22; continue; }
      g += `<g transform="translate(${x} ${y})">${mark}</g>`;
      let line = '', dy = 0;
      for (const w of text.split(' ')) { if ((line + ' ' + w).length > 40) { g += `<text x="${x + 44}" y="${y + 4 + dy}" font-family="Arial" font-size="12">${esc(line)}</text>`; line = w; dy += 14; } else line = line ? line + ' ' + w : w; }
      g += `<text x="${x + 44}" y="${y + 4 + dy}" font-family="Arial" font-size="12">${esc(line)}</text>`;
      y += 22 + dy;
    }
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${g}</svg>`, W, H };
}

const ln = (c, w = 3, dash = '') => `<path d="M4 0h32" stroke="${c}" stroke-width="${w}" stroke-dasharray="${dash}"/>`;
const dotMark = (c, r = 5, stroke = '#fff') => `<circle cx="20" cy="0" r="${r}" fill="${c}" stroke="${stroke}" stroke-width="1.2"/>`;
const bar = (c) => `<path d="M20 -8v16" stroke="${c}" stroke-width="4"/>`;
const LANES = [
  [null, 'Vehicle paths'],
  [ln('#263238', 2), 'Lane, with its direction of travel'], [ln(TURN.straight, 2), 'Through a junction: straight on'], [ln(TURN.left, 2), 'Left turn'], [ln(TURN.right, 2), 'Right turn'],
  [ln('#ffb300', 3, '7 5'), 'Lane changes allowed here (close-ups)'],
  [null, 'Where a lane ends at a junction'],
  [bar(HOLD.stop), 'Stop sign'], [bar(HOLD.signal), 'Traffic signal'], [bar(HOLD.yield), 'Yield sign'], [bar(HOLD.uncontrolled), 'No control: yield to the right'],
  [null, 'Other'],
  [dotMark('#00acc1', 5, '#00838f'), 'Traffic enters the area'], [dotMark('#fff', 5, '#00838f'), 'Traffic leaves the area'],
  [dotMark('#111', 2.5), 'Two paths cross (close-ups)'], [dotMark('#ff6f00', 3.5), 'Two paths merge (close-ups)'],
];
const PEOPLE = [
  [null, 'People network'],
  [ln('#1565c0', 2), 'Sidewalk drawn in the map'], [ln('#ef6c00', 2, '5 3'), 'Sidewalk we generated (the street has one, the map drew no line)'],
  [ln('#19a04b', 4), 'Crossing with signals'], [ln('#00838f', 4), 'Marked crossing'], [ln('#757575', 4), 'Unmarked crossing'],
  [ln('#757575', 4, '5 3'), 'Dashed crossing: generated across a leg the map gave none'],
  [ln('#8e24aa', 2, '5 3'), 'Link we added to join pieces'], [ln('#5d8f4b', 2), 'Path (park, campus)'],
  [dotMark('#fdd835', 4, '#333'), 'Waiting point at a crossing (close-ups)'], [dotMark('#d50000', 2.5), 'Crossing meets a vehicle path (close-ups)'],
];

const xs = world.outline.map((p) => p[0]), zs = world.outline.map((p) => p[1]);
const full = [Math.min(...xs) - 60, Math.min(...zs) - 60, Math.max(...xs) + 90, Math.max(...zs) + 60];
const J = (id) => world.junctions.find((j) => j.id === id);
const around = (id, r) => { const j = J(id); if (!j) throw new Error(`no junction ${id}`); return [j.x - r, j.z - r * 0.8, j.x + r, j.z + r * 0.8]; };
const turns = graph.edges.filter((e) => e.kind === 'turn').length, laneKm = (graph.edges.filter((e) => e.kind === 'lane').reduce((s, e) => s + e.length, 0) / 1000).toFixed(1);
const con = pedConnectivity(graph.ped);
const BIG = 'unnamed-secondary-link-x-33rd-street-east-x-3rd-avenue-north-x-warman-road', SPADINA = 'unnamed-primary-link-x-25th-street-east-x-spadina-crescent-x-spadina-crescent-east';
const jobs = [
  ['lanes', { view: full, S: 1.25, mode: 'lanes', legend: LANES, title: `R8 stage (b): the lane graph. ${laneKm} km of lanes, ${turns} paths through junctions, ${graph.conflicts.length} conflict points` }],
  ['people', { view: full, S: 1.25, mode: 'people', legend: PEOPLE, title: `R8 stage (b): the people network. ${(con.total / 1000).toFixed(1)} km, ${Math.round(con.largestShare * 100)}% of it in one connected piece` }],
  ['junction-33rd-warman', { view: around(BIG, 105), S: 5, mode: 'lanes', title: '33rd St E, Warman Rd and 3rd Ave N: seven legs, one signal' }],
  ['junction-25th-spadina', { view: around(SPADINA, 100), S: 5, mode: 'lanes', title: '25th St E, Spadina Cres and the University Bridge ramps' }],
  ['junction-divided-signal', { view: around('1st-avenue-north-x-25th-street-east', 75), S: 6, mode: 'lanes', title: '1st Ave N and 25th St E: a divided road at a signal' }],
  ['junction-skew-fork', { view: around('2nd-avenue-north-x-3rd-avenue-north', 80), S: 6, mode: 'lanes', title: '2nd Ave N forks from 3rd Ave N at a sharp angle' }],
  ['junction-residential', { view: around('9th-avenue-north-x-princess-street', 70), S: 7, mode: 'lanes', title: 'A plain residential crossing: no signs, yield to the right' }],
  ['people-downtown', { view: [-120, 250, 260, 520], S: 4.5, mode: 'people', title: 'People network close-up: downtown, mapped sidewalks and signal crossings' }],
  ['people-citypark', { view: [560, -330, 900, -80], S: 4.5, mode: 'people', title: 'People network close-up: City Park, generated sidewalks and crossings' }],
  ['people-33rd-warman', { view: around(BIG, 105), S: 5, mode: 'people', title: 'People network at 33rd St E and Warman Rd' }],
];
for (const [name, opts] of jobs) {
  let out;
  try { out = draw(opts); } catch (e) { console.log(`${name}: ${e.message}`); continue; }
  await sharp(Buffer.from(out.svg)).png().toFile(`${outDir}/${name}.png`);
  console.log(`${name}.png ${out.W}x${out.H}`);
}

// --- The numbers.
const real = world.junctions.filter((j) => j.control !== 'none');
const by = (list, key) => { const o = {}; for (const x of list) o[key(x)] = (o[key(x)] ?? 0) + 1; return o; };
console.log(`\nJunctions by control: ${JSON.stringify(by(real, (j) => j.control))}; joins with no cross street: ${world.junctions.length - real.length}`);
console.log(`Junctions by legs: ${JSON.stringify(by(real, (j) => `${j.legs} legs`))}`);
console.log(`Vehicle graph: ${graph.nodes.length} nodes, ${graph.edges.length} edges (${graph.edges.length - turns} lane pieces, ${laneKm} km; ${turns} paths through junctions: ${JSON.stringify(by(graph.edges.filter((e) => e.kind === 'turn'), (e) => e.turn))}), ${graph.conflicts.length} conflict points (${JSON.stringify(by(graph.conflicts, (c) => c.kind))}), ${graph.laneChanges.length / 2} lane-change stretches`);
console.log(`Lane ends by hold: ${JSON.stringify(by(graph.nodes.filter((n) => n.holds.some((h) => h.kind !== 'crosswalk')), (n) => n.holds.find((h) => h.kind !== 'crosswalk').kind))}; entries ${graph.nodes.filter((n) => n.end === 'source').length}, exits ${graph.nodes.filter((n) => n.end === 'sink').length}, dead ends ${graph.nodes.filter((n) => n.end === 'deadEnd').length}`);
console.log(`People: ${graph.ped.nodes.length} nodes, ${graph.ped.edges.length} edges: ${JSON.stringify(by(graph.ped.edges, (e) => e.kind + (e.generated ? ' (generated)' : '')))}; ${con.pieces} connected pieces, the largest ${(con.largestShare * 100).toFixed(1)}% of ${(con.total / 1000).toFixed(1)} km; ${graph.pedConflicts.length} points where a crossing or path meets a vehicle path`);
console.log(`Streets squeezed between two junctions: ${graph.info.squeezed.join(', ') || 'none'}`);
console.log(problems.length ? `\n${problems.length} PROBLEMS:\n${problems.join('\n')}` : '\nChecks: no problems.');
