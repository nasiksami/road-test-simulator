// Looks over the road surface plan of the Saskatoon world for places where the road mesh is the wrong shape:
// kinks and folds in a street's edges, junction outlines with spikes, squared corners or crossings, gaps and
// overlaps where a street meets its junction, and kinks in the curbs. Prints them worst first.
//   node scripts/curve-audit.mjs [out.json]
// The plan comes from the game's own builder (src/world/streetSurface.ts), loaded through Vite.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { createServer } from 'vite';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const world = JSON.parse(readFileSync(path('../src/world/saskatoon.json'), 'utf8'));
const vite = await createServer({ root: path('..'), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const { buildStreetLaneGraph } = await vite.ssrLoadModule('/src/world/streetLaneGraph.ts');
const { buildStreetSurface } = await vite.ssrLoadModule('/src/world/streetSurface.ts');
const surface = buildStreetSurface(world, buildStreetLaneGraph(world));
await vite.close();

const deg = (r) => (r * 180) / Math.PI;
const turnAt = (a, b, c) => { let d = Math.atan2(c[0] - b[0], -(c[1] - b[1])) - Math.atan2(b[0] - a[0], -(b[1] - a[1])); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const toSeg = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)); return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t); };
const toLoop = (p, loop) => { let d = Infinity; for (let i = 0; i < loop.length; i++) d = Math.min(d, toSeg(p, loop[i], loop[(i + 1) % loop.length])); return d; };
const cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b) && o(a, b, c) !== 0 && o(c, d, a) !== 0; };

const inside = (p, poly) => { let c = false; for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) { const a = poly[i], b = poly[k]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
// Paved over by a patch (a blunted nose, or the ground between two mouths that overlap): nothing to see there.
const patched = (p, j) => j.patches.some((q) => toLoop(p, q) < 0.08 || inside(p, q));
const found = [];
const note = (kind, where, at, size, text) => found.push({ kind, where, x: +at[0].toFixed(1), z: +at[1].toFixed(1), size: +size.toFixed(2), text });

// --- Streets: each edge of the asphalt, station to station.
for (const strip of surface.roads) {
  const st = strip.stations;
  for (const side of ['l', 'r']) {
    for (let i = 1; i < st.length; i++) {
      const a = st[i - 1], b = st[i];
      const along = [b.p[0] - a.p[0], b.p[1] - a.p[1]], edge = [b[side][0] - a[side][0], b[side][1] - a[side][1]];
      const len = Math.hypot(...along);
      // The edge runs backward while the street runs forward: the inside of a bend tighter than the road is wide.
      if (len > 0.05 && (along[0] * edge[0] + along[1] * edge[1]) / len < -0.02) note('fold', strip.street, b[side], Math.hypot(...edge), `the ${side === 'l' ? 'left' : 'right'} edge folds back on itself (inside of a bend tighter than the half width ${b.hw.toFixed(1)} m)`);
    }
    for (let i = 1; i < st.length - 1; i++) {
      const a = st[i - 1][side], b = st[i][side], c = st[i + 1][side];
      if (dist(a, b) < 0.3 || dist(b, c) < 0.3) continue;
      const t = Math.abs(deg(turnAt(a, b, c)));
      if (t > 22) note('kink', strip.street, b, t, `the ${side === 'l' ? 'left' : 'right'} edge turns ${t.toFixed(0)} degrees at one point`);
    }
  }
  // Width that jumps between two stations close together.
  for (let i = 1; i < st.length; i++) {
    const d = dist(st[i].p, st[i - 1].p), dw = Math.abs(st[i].hw - st[i - 1].hw) * 2;
    if (dw > 0.6 && dw / Math.max(d, 0.01) > 0.5) note('step', strip.street, st[i].p, dw, `the width changes ${dw.toFixed(1)} m over ${d.toFixed(1)} m`);
  }
}

// --- Junctions: the outline.
const byId = new Map(surface.junctions.map((j) => [j.id, j]));
for (const j of surface.junctions) {
  const o = j.outline, n = o.length;
  for (let i = 0; i < n; i++) for (let k = i + 2; k < n; k++) { if (i === 0 && k === n - 1) continue; if (cross(o[i], o[(i + 1) % n], o[k], o[(k + 1) % n])) note('crossing', j.id, o[i], 1, 'the outline crosses itself'); }
  for (let i = 0; i < n; i++) {
    const a = o[(i + n - 1) % n], b = o[i], c = o[(i + 1) % n];
    const la = dist(a, b), lc = dist(b, c);
    if (la < 0.05 || lc < 0.05) continue;
    const t = deg(turnAt(a, b, c));   // clockwise outline: a right turn (positive) is a convex corner
    if (Math.abs(t) > 150) note('spike', j.id, b, Math.abs(t), `the outline doubles back (${t.toFixed(0)} degrees) at one point`);
    // A corner of the curb that is one sharp angle instead of a curve: a convex turn of 50 degrees or more
    // between two sides both over a metre and a half long. (The mouth of a street meets the curb at a concave
    // corner, which is right.)
    else if (t < -50 && la > 1.5 && lc > 1.5 && !patched(b, j)) note('squared', j.id, b, -t, `a corner of ${(-t).toFixed(0)} degrees with no curve (sides ${la.toFixed(1)} and ${lc.toFixed(1)} m)`);
  }
}

// --- Where a street meets its junction: both corners of the street's end lie on the junction's outline.
for (const s of world.streets) {
  const strip = surface.roads.find((r) => r.street === s.id);
  if (!strip) continue;
  for (const [end, st] of [['a', strip.stations[0]], ['b', strip.stations[strip.stations.length - 1]]]) {
    const e = s[end];
    if (!e.junction) continue;
    const j = byId.get(e.junction);
    if (!j) { note('gap', s.id, st.p, 99, `no surface for junction ${e.junction}`); continue; }
    for (const side of ['l', 'r']) {
      const d = toLoop(st[side], j.outline);
      if (d > 0.08 && !patched(st[side], j) && !inside(st[side], j.outline)) note('gap', `${s.id} at ${e.junction}`, st[side], d, `the ${side === 'l' ? 'left' : 'right'} corner of the street's end is ${d.toFixed(2)} m from the junction's outline`);
    }
  }
}

// --- Curbs: a sharp turn at one point, between two pieces both over half a metre.
for (const c of surface.curbs) {
  for (let i = 1; i < c.length - 1; i++) {
    if (dist(c[i - 1], c[i]) < 0.5 || dist(c[i], c[i + 1]) < 0.5) continue;
    const t = Math.abs(deg(turnAt(c[i - 1], c[i], c[i + 1])));
    if (t > 40) note('curb', 'curb', c[i], t, `the curb turns ${t.toFixed(0)} degrees at one point`);
  }
}
for (const p of surface.problems) found.push({ kind: 'builder', where: '', x: 0, z: 0, size: 0, text: p });

const count = {};
for (const f of found) count[f.kind] = (count[f.kind] ?? 0) + 1;
console.log(`${surface.roads.length} streets, ${surface.junctions.length} junctions, ${surface.curbs.length} curbs: ${found.length} found ${JSON.stringify(count)}`);
for (const kind of Object.keys(count)) {
  const list = found.filter((f) => f.kind === kind).sort((a, b) => b.size - a.size);
  console.log(`\n${kind} (${list.length})`);
  for (const f of list.slice(0, 14)) console.log(`  ${f.where} at ${f.x},${f.z}: ${f.text}`);
}
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(found, null, 1));
