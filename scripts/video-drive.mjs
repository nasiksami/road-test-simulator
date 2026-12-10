/* global window, document, requestAnimationFrame */
// Film a stretch of the Saskatoon test route frame by frame, headless (no window), for the time-lapse video.
//   node scripts/video-drive.mjs <outDir> [key=value ...]
//   width=1920 height=1080 fps=30 seconds=9 from=300 kmh=40 warm=25 seed=7 quality=high difficulty=busy
//   cockpitAt=5 (seconds into the clip the view changes from chase to cockpit)  every=1 (keep each Nth frame)
// The game is served by its own dev server on a spare port (dist/ and the preview on 4173 are not touched), and
// drawn by Playwright's own Chromium with a fresh temporary profile.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const [outDir, ...rest] = process.argv.slice(2);
const o = { width: 1920, height: 1080, fps: 30, seconds: 9, from: 300, kmh: 40, warm: 25, seed: 7, quality: 'high', difficulty: 'busy', cockpitAt: 5, every: 1, gpu: 1 };
for (const pair of rest) { const [k, v] = pair.split('='); o[k] = Number.isNaN(Number(v)) ? v : Number(v); }
mkdirSync(outDir, { recursive: true });

const server = await createServer({ server: { port: 5199, strictPort: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ headless: true, args: o.gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] : [] });
try {
  const page = await browser.newPage({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  const t0 = Date.now();
  await page.goto(`${base}?world=saskatoon&film=1&seed=${o.seed}&quality=${o.quality}&difficulty=${o.difficulty}&view=chaseNear`);
  await page.waitForFunction(() => { const b = document.querySelector('#startBtn'); return b && !b.disabled; }, null, { timeout: 600_000 });
  await page.click('#startBtn');
  // The examiner's card is left out: the car is carried along the route, so the card would still show its first line.
  await page.addStyleTag({ content: '.panel.examiner { visibility: hidden !important; }' });
  await page.waitForFunction(() => window.__rts?.sim.phase === 'driving', null, { timeout: 120_000 });
  const gpu = await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); const ext = gl?.getExtension('WEBGL_debug_renderer_info'); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
  console.log(`loaded in ${((Date.now() - t0) / 1000).toFixed(0)} s; drawn by: ${gpu}`);
  const tick = Math.round(60 / o.fps);
  // The car is put `warm` seconds of driving before the clip, and the sim runs up to it undrawn: so the traffic
  // round the car is what a drive to there would have found.
  const lead = (o.kmh / 3.6) * o.warm;
  await page.evaluate(([kmh, from]) => window.__rts.film.drive(kmh, from), [o.kmh, Math.max(0, o.from - lead)]);
  await page.evaluate((n) => { window.__rts.film.frame(n, 'chaseNear', false); }, Math.round(o.warm * 60));
  const frames = Math.round(o.seconds * o.fps), log = [];
  let kept = 0;
  for (let i = 0; i < frames; i++) {
    const keep = i % o.every === 0;
    const mode = i / o.fps >= o.cockpitAt ? 'cockpit' : (o.chase ?? 'chaseNear');
    const state = await page.evaluate(([n, m, d]) => window.__rts.film.frame(n, m, d), [tick, mode, keep]);
    log.push({ i, mode, ...state });
    if (!keep) continue;
    // Two animation frames, so the page has shown what was just drawn.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.screenshot({ path: join(outDir, `f${String(kept++).padStart(5, '0')}.png`) });
    if (kept % 30 === 0) console.log(`${kept} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  writeFileSync(join(outDir, 'drive.json'), JSON.stringify({ options: o, gpu, frames: log }, null, 1));
  const v = log.map((f) => f.v * 3.6);
  console.log(`${kept} frames in ${outDir}; speed ${Math.min(...v).toFixed(1)} to ${Math.max(...v).toFixed(1)} km/h; marks on the sheet ${log[log.length - 1].events}; phase ${log[log.length - 1].phase}`);
} finally {
  await browser.close();
  await server.close();
}
