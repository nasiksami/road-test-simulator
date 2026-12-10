// Plan pictures of places on the road surface, close up, for the curve audit: asphalt, junction outlines (blue),
// curbs (black), and what scripts/curve-audit.mjs found there (red rings).
//   node scripts/curve-picture.mjs <out.png> <audit.json> "name:x,z[,span]" ...
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const world = JSON.parse(readFileSync(path('../src/world/saskatoon.json'), 'utf8'));
const [out, auditFile, ...places] = process.argv.slice(2);
const audit = JSON.parse(readFileSync(auditFile, 'utf8'));
const vite = await createServer({ root: path('..'), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const { buildStreetLaneGraph } = await vite.ssrLoadModule('/src/world/streetLaneGraph.ts');
const { buildStreetSurface } = await vite.ssrLoadModule('/src/world/streetSurface.ts');
const surface = buildStreetSurface(world, buildStreetLaneGraph(world));
await vite.close();

const W = 640, cols = Math.min(4, places.length), rows = Math.ceil(places.length / cols), parts = [];
for (let n = 0; n < places.length; n++) {
  const [name, rest] = places[n].split(':'), [cx, cz, span = 44] = rest.split(',').map(Number);
  const k = W / span, X = (x) => ((x - cx) * k + W / 2).toFixed(1), Z = (z) => ((z - cz) * k + W / 2).toFixed(1);
  const pts = (list) => list.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ');
  const near = (p) => Math.abs(p[0] - cx) < span && Math.abs(p[1] - cz) < span;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${W}"><rect width="100%" height="100%" fill="#9fb58c"/>`;
  for (const r of surface.roads) if (r.stations.some((s) => near(s.p))) svg += `<polygon points="${pts([...r.stations.map((s) => s.l), ...r.stations.map((s) => s.r).reverse()])}" fill="#5a5d61" fill-opacity="0.85" stroke="#2f3133" stroke-width="0.6"/>`;
  for (const j of surface.junctions) if (j.outline.some(near)) {
    svg += `<polygon points="${pts(j.outline)}" fill="#6f7378" fill-opacity="0.8" stroke="#2f6fd6" stroke-width="1.6"/>`;
    for (const p of j.patches) svg += `<polygon points="${pts(p)}" fill="#8a6fb0" fill-opacity="0.6"/>`;
  }
  for (const c of surface.curbs) if (c.some(near)) svg += `<polyline points="${pts(c)}" fill="none" stroke="#000" stroke-width="2"/>`;
  for (const f of audit) if (near([f.x, f.z])) svg += `<circle cx="${X(f.x)}" cy="${Z(f.z)}" r="11" fill="none" stroke="#e02020" stroke-width="2.5"/><text x="${+X(f.x) + 13}" y="${+Z(f.z) + 4}" font-family="Arial" font-size="13" font-weight="700" fill="#b00000">${f.kind}</text>`;
  svg += `<rect x="0" y="0" width="${W}" height="24" fill="#000" fill-opacity="0.7"/><text x="6" y="17" font-family="Arial" font-size="14" fill="#fff">${n + 1}. ${name} (${cx}, ${cz}), ${span} m across</text><line x1="10" y1="${W - 12}" x2="${10 + 10 * k}" y2="${W - 12}" stroke="#000" stroke-width="3"/><text x="${14 + 10 * k}" y="${W - 8}" font-family="Arial" font-size="12">10 m</text></svg>`;
  parts.push({ input: await sharp(Buffer.from(svg)).png().toBuffer(), left: (n % cols) * (W + 6), top: Math.floor(n / cols) * (W + 6) });
}
await sharp({ create: { width: cols * (W + 6), height: rows * (W + 6), channels: 3, background: '#222' } }).composite(parts).png().toFile(out);
console.log(out);
