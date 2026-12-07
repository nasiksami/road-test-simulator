// Draws the generated Saskatoon world (src/world/saskatoon.json) from above, for checking it by eye.
//   npm run world:picture [outDir]     default docs/shots/r8a
// Writes world.png (everything), route.png (the test route) and detail-downtown.png, detail-citypark.png (close-ups).
// It reads only the world file: what you see is what the game will be built from.

import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const world = JSON.parse(readFileSync(path('../src/world/saskatoon.json'), 'utf8'));
const outDir = process.argv[2] ?? path('../docs/shots/r8a');
mkdirSync(outDir, { recursive: true });

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const CONTROL = { signal: '#19a04b', allWay: '#c62828', stop: '#e53935', yield: '#f9a825', uncontrolled: '#6a1b9a', none: '#9e9e9e' };

function along(line, m) {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (m <= L || i === line.length - 1) { const f = L ? Math.min(1, m / L) : 0; return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], d: L ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [0, -1] }; }
    m -= L;
  }
  return { p: line[0], d: [0, -1] };
}

/** One picture. `view` = [xMin, zMin, xMax, zMax] in metres; `S` = pixels per metre. */
function draw({ view, S, title, route = false, labels = 'streets', legend }) {
  const [x0, z0, x1, z1] = view, PAD = 20, TOP = 46, LEG = legend ? 330 : 0;
  const W = Math.round((x1 - x0) * S) + PAD * 2 + LEG, H = Math.round((z1 - z0) * S) + PAD + TOP + 26;
  const px = (x) => (PAD + (x - x0) * S).toFixed(1), pz = (z) => (TOP + (z - z0) * S).toFixed(1);
  const d = (line, close = false) => line.map((p, i) => `${i ? 'L' : 'M'}${px(p[0])} ${pz(p[1])}`).join('') + (close ? 'Z' : '');
  const seen = (line) => line.some((p) => p[0] > x0 - 50 && p[0] < x1 + 50 && p[1] > z0 - 50 && p[1] < z1 + 50);
  let g = `<rect width="${W}" height="${H}" fill="#f4f1ea"/><clipPath id="c"><rect x="${PAD}" y="${TOP}" width="${(x1 - x0) * S}" height="${(z1 - z0) * S}"/></clipPath><g clip-path="url(#c)">`;
  g += `<rect x="${PAD}" y="${TOP}" width="${(x1 - x0) * S}" height="${(z1 - z0) * S}" fill="#e9e5db"/>`;
  g += `<path d="${d(world.outline, true)}" fill="#f7f5ef" stroke="none"/>`;
  for (const a of world.areas) if (seen(a.poly)) g += `<path d="${d(a.poly, true)}" fill="${a.kind === 'park' ? '#cfe5c2' : a.kind === 'school' ? '#fde7c4' : '#dcdcdc'}" stroke="${a.kind === 'school' ? '#e08a00' : 'none'}" stroke-width="1"/>`;
  for (const l of world.water) if (seen(l)) g += `<path d="${d(l)}" fill="none" stroke="#5b9bd5" stroke-width="${Math.max(2, 3 * S)}"/>`;
  for (const r of world.backdropRoads) if (seen(r.line)) g += `<path d="${d(r.line)}" fill="none" stroke="#c9c5bb" stroke-width="${Math.max(1.5, 6 * S)}" stroke-linecap="round"/>`;
  const FILL = { house: '#d9a066', garage: '#b9b3a6', block: '#8d99ae', examCentre: '#d81b60' };
  for (const b of world.buildings) if (seen(b.poly)) g += `<path d="${d(b.poly, true)}" fill="${b.backdrop ? '#d6d2c8' : FILL[b.kind]}" stroke="${b.backdrop ? 'none' : '#00000033'}" stroke-width="0.5"/>`;
  for (const w of world.walks) if (seen(w.line)) g += `<path d="${d(w.line)}" fill="none" stroke="${w.kind === 'sidewalk' ? '#8aa3bd' : w.kind === 'crossing' ? (w.signals ? '#19a04b' : w.marked ? '#1565c0' : '#7e7e7e') : '#7fae6e'}" stroke-width="${w.kind === 'crossing' ? Math.max(1.4, 2.2 * S) : Math.max(0.7, 1.4 * S)}"/>`;
  for (const l of world.backLanes) if (seen(l.line)) g += `<path d="${d(l.line)}" fill="none" stroke="#8c6d46" stroke-width="${Math.max(1.2, 4 * S)}" stroke-dasharray="${S > 2 ? '' : '5 3'}"/>`;
  // Streets at their real width, one piece at a time.
  const cut = (s, from, to) => { const pts = [along(s.line, from).p]; let m = 0; for (let i = 1; i < s.line.length; i++) { m += Math.hypot(s.line[i][0] - s.line[i - 1][0], s.line[i][1] - s.line[i - 1][1]); if (m > from && m < to) pts.push(s.line[i]); } pts.push(along(s.line, to).p); return pts; };
  for (const s of world.streets) {
    if (!seen(s.line)) continue;
    for (const p of s.pieces) {
      const zone = p.zone ? world.zones.find((z) => z.id === p.zone) : null;
      g += `<path d="${d(cut(s, p.from, p.to))}" fill="none" stroke="${p.src.lanes === 'default' && p.src.speed === 'default' ? '#7d7f86' : '#4b4e57'}" stroke-width="${Math.max(2, p.width * S)}" stroke-linecap="butt" stroke-linejoin="round"/>`;
      if (zone) g += `<path d="${d(cut(s, p.from, p.to))}" fill="none" stroke="${zone.enabled ? '#ec407a' : '#f8bbd0'}" stroke-width="${Math.max(1.5, 2.5 * S)}" stroke-dasharray="6 4"/>`;
    }
  }
  // Lane lines when close enough to see them.
  if (S >= 2.5) {
    for (const s of world.streets) {
      if (!seen(s.line)) continue;
      for (const p of s.pieces) {
        const lanes = p.lanesFwd + p.lanesBack, pts = cut(s, p.from, p.to);
        if (lanes < 2) continue;
        const park = (p.parkingLeft === 'parallel' ? 1 : 0) + (p.parkingRight === 'parallel' ? 1 : 0);
        const lw = Math.min(3.7, (p.width - park * 2.4) / lanes);
        for (let k = 1; k < lanes; k++) {
          // Offset from the centre line, to the right of travel; the split between directions is drawn yellow.
          const off = (k - p.lanesBack) * lw - (s.oneway ? (lanes * lw) / 2 : 0);
          const line = pts.map((q, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [q[0] - ((b[1] - a[1]) / L) * off, q[1] + ((b[0] - a[0]) / L) * off]; });
          g += `<path d="${d(line)}" fill="none" stroke="${!s.oneway && k === p.lanesBack ? '#f2c230' : '#ffffff'}" stroke-width="0.9" stroke-dasharray="${!s.oneway && k === p.lanesBack ? '' : '6 6'}"/>`;
        }
      }
    }
  }
  // One-way arrows.
  for (const s of world.streets) {
    if (!s.oneway || !seen(s.line) || s.length < 25) continue;
    for (let m = Math.min(30, s.length / 2); m < s.length; m += 90) {
      const { p, d: dir } = along(s.line, m), a = 4.5 + S * 1.2;
      g += `<path d="M${px(p[0])} ${pz(p[1])}m${(dir[0] * a).toFixed(1)} ${(dir[1] * a).toFixed(1)}l${((-dir[0] - dir[1] * 0.6) * a * 1.6).toFixed(1)} ${((-dir[1] + dir[0] * 0.6) * a * 1.6).toFixed(1)}l${(dir[1] * 1.92 * a).toFixed(1)} ${(-dir[0] * 1.92 * a).toFixed(1)}z" fill="#fff"/>`;
    }
  }
  for (const c of world.crossings) g += `<circle cx="${px(c.x)}" cy="${pz(c.z)}" r="${Math.max(1.6, S)}" fill="${c.kind === 'signal' ? '#19a04b' : c.kind === 'marked' ? '#1565c0' : '#9e9e9e'}" stroke="#fff" stroke-width="0.6"/>`;
  // The route.
  if (route && world.route) {
    g += `<path d="${d(world.route.line)}" fill="none" stroke="#ffd400" stroke-width="${Math.max(4, 5 * S)}" stroke-linejoin="round" stroke-linecap="round" opacity="0.9"/>`;
    g += `<path d="${d(world.route.line)}" fill="none" stroke="#111" stroke-width="1.2" stroke-dasharray="10 7"/>`;
  }
  // Junctions: colour is the control; a white centre means the control is our default, not the map's.
  const R = Math.max(5, 4 * S);
  for (const j of world.junctions) {
    if (j.control === 'none' || j.x < x0 || j.x > x1 || j.z < z0 || j.z > z1) continue;
    if (S >= 2.5 && j.radius > 0) g += `<circle cx="${px(j.x)}" cy="${pz(j.z)}" r="${(j.radius * S).toFixed(1)}" fill="none" stroke="${CONTROL[j.control]}" stroke-width="1" stroke-dasharray="3 3"/>`;
    g += `<circle cx="${px(j.x)}" cy="${pz(j.z)}" r="${R}" fill="${CONTROL[j.control]}" stroke="#fff" stroke-width="1.2"/>`;
    if (j.controlSrc === 'default') g += `<circle cx="${px(j.x)}" cy="${pz(j.z)}" r="${R * 0.45}" fill="#fff"/>`;
    if (j.controlSrc === 'override') g += `<rect x="${px(j.x) - R * 0.45}" y="${pz(j.z) - R * 0.45}" width="${R * 0.9}" height="${R * 0.9}" fill="#111"/>`;
    // A tick on each arm that faces a stop or yield sign.
    for (const a of j.arms) {
      if (a.control !== 'stop' && a.control !== 'yield') continue;
      const rad = (a.bearing * Math.PI) / 180, r1 = R + 2, r2 = R + 7 + S * 2;
      g += `<path d="M${(+px(j.x) + Math.sin(rad) * r1).toFixed(1)} ${(+pz(j.z) - Math.cos(rad) * r1).toFixed(1)}L${(+px(j.x) + Math.sin(rad) * r2).toFixed(1)} ${(+pz(j.z) - Math.cos(rad) * r2).toFixed(1)}" stroke="${a.control === 'stop' ? '#e53935' : '#f9a825'}" stroke-width="${Math.max(3, 1.6 * S)}"/>`;
    }
    if (labels === 'junctions') g += `<text x="${+px(j.x) + R + 3}" y="${+pz(j.z) - R}" font-family="Arial" font-size="10" fill="#111" stroke="#fff" stroke-width="2.5" paint-order="stroke">${esc(j.id)}</text>`;
  }
  // Street names: once per name, on its longest street in view.
  const longest = new Map();
  for (const s of world.streets) if (!s.name.startsWith('(')) { const mid = along(s.line, s.length / 2).p; if (mid[0] < x0 + 20 || mid[0] > x1 - 20 || mid[1] < z0 + 10 || mid[1] > z1 - 10) continue; const b = longest.get(s.name); if (!b || s.length > b.length) longest.set(s.name, s); }
  for (const s of longest.values()) {
    const { p, d: dir } = along(s.line, s.length / 2);
    let ang = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI; if (ang > 90 || ang < -90) ang += 180;
    g += `<text transform="translate(${px(p[0])} ${pz(p[1])}) rotate(${ang.toFixed(0)})" y="-${Math.max(6, 6 * S)}" text-anchor="middle" font-family="Arial" font-size="${S > 2 ? 13 : 11}" font-weight="bold" fill="#222" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(s.name)}</text>`;
  }
  // Start, exam centre, route steps.
  const ex = world.buildings.find((b) => b.kind === 'examCentre');
  if (ex) g += `<text x="${px(ex.poly[0][0])}" y="${+pz(Math.min(...ex.poly.map((p) => p[1]))) - 5}" font-family="Arial" font-size="12" font-weight="bold" fill="#ad1457" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(ex.label)}</text>`;
  {
    const h = world.start.heading, sx = +px(world.start.x), sz = +pz(world.start.z), a = 9;
    g += `<path d="M${(sx + Math.sin(h) * a * 1.4).toFixed(1)} ${(sz - Math.cos(h) * a * 1.4).toFixed(1)}L${(sx - Math.sin(h) * a - Math.cos(h) * a * 0.8).toFixed(1)} ${(sz + Math.cos(h) * a - Math.sin(h) * a * 0.8).toFixed(1)}L${(sx - Math.sin(h) * a + Math.cos(h) * a * 0.8).toFixed(1)} ${(sz + Math.cos(h) * a + Math.sin(h) * a * 0.8).toFixed(1)}Z" fill="#d81b60" stroke="#fff" stroke-width="1.5"/>`;
  }
  if (route && world.route) {
    for (const st of world.route.steps) g += `<circle cx="${px(st.at[0])}" cy="${pz(st.at[1])}" r="11" fill="#ffd400" stroke="#111" stroke-width="1.5"/><text x="${px(st.at[0])}" y="${+pz(st.at[1]) + 4.5}" text-anchor="middle" font-family="Arial" font-size="12" font-weight="bold">${st.n}</text>`;
  }
  g += '</g>';
  g += `<text x="${PAD}" y="30" font-family="Arial" font-size="20" font-weight="bold" fill="#111">${esc(title)}</text>`;
  g += `<text x="${PAD}" y="${H - 8}" font-family="Arial" font-size="12" fill="#333">Map data © OpenStreetMap contributors (ODbL), map state ${esc(world.source.osmBase.slice(0, 10))}. Drawn from src/world/saskatoon.json. North is up.</text>`;
  // Scale bar.
  g += `<path d="M${W - LEG - PAD - 200 * S} ${H - 12}h${200 * S}" stroke="#111" stroke-width="3"/><text x="${W - LEG - PAD - 200 * S - 6}" y="${H - 8}" text-anchor="end" font-family="Arial" font-size="12">200 m</text>`;
  if (legend) {
    let y = TOP + 16; const x = W - LEG + 8;
    for (const [mark, text] of legend) {
      if (mark === null) { g += `<text x="${x}" y="${y + 4}" font-family="Arial" font-size="13" font-weight="bold">${esc(text)}</text>`; y += 22; continue; }
      g += `<g transform="translate(${x} ${y})">${mark}</g>`;
      const words = text.split(' '); let line = '', dy = 0;
      for (const w of words) { if ((line + ' ' + w).length > 40) { g += `<text x="${x + 44}" y="${y + 4 + dy}" font-family="Arial" font-size="12">${esc(line)}</text>`; line = w; dy += 14; } else line = line ? line + ' ' + w : w; }
      g += `<text x="${x + 44}" y="${y + 4 + dy}" font-family="Arial" font-size="12">${esc(line)}</text>`;
      y += 22 + dy;
    }
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${g}</svg>`, W, H };
}

const dot = (c, hollow) => `<circle cx="20" cy="0" r="7" fill="${c}" stroke="#fff" stroke-width="1.2"/>${hollow ? '<circle cx="20" cy="0" r="3.2" fill="#fff"/>' : ''}`;
const ln = (c, w = 4, dash = '') => `<path d="M4 0h32" stroke="${c}" stroke-width="${w}" stroke-dasharray="${dash}"/>`;
const sq = (c) => `<rect x="10" y="-7" width="20" height="14" fill="${c}"/>`;
const LEGEND = [
  [null, 'Intersections'],
  [dot(CONTROL.signal), 'Traffic signal'], [dot(CONTROL.allWay), 'All-way stop'], [dot(CONTROL.stop), 'Stop sign; red ticks show the arms that stop'],
  [dot(CONTROL.yield), 'Yield; amber ticks show who yields'], [dot(CONTROL.uncontrolled), 'Uncontrolled: yield to the right'],
  [dot('#666', true), 'White centre: our default, not in the map. Needs a check'],
  [null, 'Streets'],
  [ln('#4b4e57', 7), 'Street, drawn at its width; lanes or speed from the map'], [ln('#7d7f86', 7), 'Street with lanes and speed both defaulted'],
  [`<path d="M12 -5L30 0L12 5Z" fill="#fff" stroke="#555"/>`, 'One-way, direction of travel'], [ln('#8c6d46', 2.5, '5 3'), 'Back lane'],
  [ln('#f8bbd0', 3, '6 4'), 'Speed zone tagged in the map, switched off'], [ln('#c9c5bb', 4), 'Road outside the driveable area (backdrop)'],
  [null, 'People'],
  [ln('#8aa3bd', 1.5), 'Sidewalk line'], [ln('#1565c0', 2.5), 'Crossing (blue marked, green signalled, grey unmarked)'], [ln('#7fae6e', 1.5), 'Path'],
  [null, 'Buildings and ground'],
  [sq('#d9a066'), 'House'], [sq('#b9b3a6'), 'Garage or shed'], [sq('#8d99ae'), 'Block (apartments, shops, offices)'], [sq('#d81b60'), 'Driver exam centre; arrow = start'],
  [sq('#d6d2c8'), 'Backdrop building'], [sq('#cfe5c2'), 'Park'], [sq('#fde7c4'), 'School grounds'], [ln('#5b9bd5', 3), 'River bank'],
];

const xs = world.outline.map((p) => p[0]), zs = world.outline.map((p) => p[1]);
const full = [Math.min(...xs) - 60, Math.min(...zs) - 60, Math.max(...xs) + 90, Math.max(...zs) + 60];
const real = world.junctions.filter((j) => j.control !== 'none');
const km = (world.streets.reduce((s, x) => s + x.length, 0) / 1000).toFixed(1);
const jobs = [
  ['world', { view: full, S: 1.25, legend: LEGEND, title: `R8 stage (a): the generated world. ${world.streets.length} streets (${km} km), ${real.length} intersections, ${world.buildings.filter((b) => !b.backdrop).length} buildings` }],
  ['route', { view: full, S: 1.25, route: true, legend: [[null, `Test route: ${(world.route.lengthM / 1000).toFixed(1)} km`], ...world.route.steps.map((s) => [`<circle cx="20" cy="0" r="10" fill="#ffd400" stroke="#111" stroke-width="1.5"/><text x="20" y="4.5" text-anchor="middle" font-family="Arial" font-size="12" font-weight="bold">${s.n}</text>`, s.text])], title: `R8 stage (a): the test route on the generated world, ${(world.route.lengthM / 1000).toFixed(1)} km` }],
  ['detail-downtown', { view: [-260, -90, 330, 560], S: 3.2, labels: 'junctions', title: 'R8 stage (a) close-up: downtown, the exam centre, divided 2nd Ave N and 25th St E' }],
  ['detail-citypark', { view: [480, -420, 1100, 150], S: 3.2, labels: 'junctions', route: true, title: 'R8 stage (a) close-up: City Park east, the collegiate, Princess St manoeuvres' }],
];
for (const [name, opts] of jobs) {
  const { svg, W, H } = draw(opts);
  await sharp(Buffer.from(svg)).png().toFile(`${outDir}/${name}.png`);
  console.log(`${name}.png ${W}x${H}`);
}
