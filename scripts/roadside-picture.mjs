// Draws where the street lights, back-lane poles, name signs and road-closed barriers stand on the Saskatoon map.
//   node scripts/roadside-picture.mjs <out.png> [title]
// Everything comes from the game's own placement (src/world/streetScenery.ts), loaded through Vite. Prints the counts.

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = process.argv[2] ?? path('../artifacts/roadside.png');
const title = process.argv[3] ?? '';
mkdirSync(dirname(out), { recursive: true });
const world = JSON.parse(readFileSync(path('../src/world/saskatoon.json'), 'utf8'));
const vite = await createServer({ root: path('..'), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const { buildStreetLaneGraph } = await vite.ssrLoadModule('/src/world/streetLaneGraph.ts');
const { buildStreetSurface } = await vite.ssrLoadModule('/src/world/streetSurface.ts');
const { streetFurnitureOf } = await vite.ssrLoadModule('/src/world/streetScenery.ts');
const { phase0World } = await vite.ssrLoadModule('/src/world/index.ts');
const surface = buildStreetSurface(world, buildStreetLaneGraph(world));
const f = streetFurnitureOf(world, surface, phase0World.furniturePlan);
await vite.close();

const xs = world.outline.map((p) => p[0]), zs = world.outline.map((p) => p[1]);
const x0 = Math.min(...xs) - 80, x1 = Math.max(...xs) + 80, z0 = Math.min(...zs) - 80, z1 = Math.max(...zs) + 80;
const S = 1.1, PAD = 20, TOP = 64, W = Math.round((x1 - x0) * S) + PAD * 2, H = Math.round((z1 - z0) * S) + TOP + PAD;
const px = (x) => (PAD + (x - x0) * S).toFixed(1), pz = (z) => (TOP + (z - z0) * S).toFixed(1);
const d = (line, close) => line.map((p, i) => `${i ? 'L' : 'M'}${px(p[0])} ${pz(p[1])}`).join('') + (close ? 'Z' : '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const major = (c) => c.startsWith('primary') || c.startsWith('secondary');
let g = `<rect width="${W}" height="${H}" fill="#f4f1ea"/>`;
const counts = { lights: f.lights.length, 'back-lane poles': f.poles.length, 'name signs': f.nameSigns?.length ?? 0, barriers: f.barriers?.length ?? 0, hydrants: f.hydrants.length };
g += `<text x="${PAD}" y="28" font-family="sans-serif" font-size="20" font-weight="700" fill="#222">Street lights, poles, name signs and barriers${title ? ': ' + esc(title) : ''}</text>`;
g += `<text x="${PAD}" y="50" font-family="sans-serif" font-size="13" fill="#444">${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}. Yellow: street light. Brown: back-lane pole. Blue: name sign. Red: barrier. Black line: the wall. © OpenStreetMap contributors</text>`;
for (const l of world.water) g += `<path d="${d(l)}" fill="none" stroke="#a9c8e6" stroke-width="3"/>`;
for (const b of world.buildings) g += `<path d="${d(b.poly, true)}" fill="${b.kind === 'block' ? '#d3cdbf' : '#e2ddd2'}"/>`;
for (const s of world.backLanes) g += `<path d="${d(s.line)}" fill="none" stroke="#dcd9d0" stroke-width="${5 * S}"/>`;
for (const s of world.streets) g += `<path d="${d(s.line)}" fill="none" stroke="${major(s.cls) ? '#9a9da4' : s.cls.startsWith('tertiary') ? '#b0b3b9' : '#c6c8cc'}" stroke-width="${Math.max(2, s.pieces[0].width * S)}" stroke-linecap="butt"/>`;
if (world.boundary) g += `<path d="${d(world.boundary, true)}" fill="none" stroke="#111" stroke-width="1.5" stroke-dasharray="8 5"/>`;
for (const p of f.poles) g += `<circle cx="${px(p.x)}" cy="${pz(p.z)}" r="2" fill="#7a5a3a"/>`;
for (const p of f.lights) g += `<circle cx="${px(p.x)}" cy="${pz(p.z)}" r="${p.height > 9.5 ? 3.4 : p.height < 8.5 ? 2.2 : 2.8}" fill="#f5b400" stroke="#7a5a00" stroke-width="0.6"/>`;
for (const p of f.nameSigns ?? []) g += `<rect x="${px(p.x) - 2.5}" y="${pz(p.z) - 2.5}" width="5" height="5" fill="#1d4f9e"/>`;
for (const b of f.barriers ?? []) { const c = Math.cos(b.facing), s = Math.sin(b.facing), h = b.width / 2; g += `<path d="${d([[b.x - c * h, b.z - s * h], [b.x + c * h, b.z + s * h]])}" stroke="#d81b1b" stroke-width="4"/>`; }
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${g}</svg>`)).png().toFile(out);
console.log(JSON.stringify(counts));
