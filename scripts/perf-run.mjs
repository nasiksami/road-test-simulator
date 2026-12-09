/* Performance run on the real map (`npm run perf`): opens Chrome on one graphics adapter, stands at three places
   and drives the test route, and writes what every frame cost.

     node scripts/perf-run.mjs --gpu rtx --quality medium --label before
     node scripts/perf-run.mjs --gpu amd --quality low --label after --no-drive

   --gpu amd|rtx     which adapter Chrome is pinned to (by its LUID, read from the registry at run time)
   --quality         low | medium | high
   --label           goes into the output file name: artifacts/perf/<label>-<gpu>-<quality>.json
   --no-drive        stand at the three places only
   --drive-only      skip the standing measurements
   --kmh 50          cruising speed of the route follower
   --traffic busy    easy | normal | busy (default busy): how much traffic is on the streets
   --world town      the practice town instead of the real map (stands at its start only)
   --profile         also record a script profile while standing at the first place, and print where the page's
                     own code spends its time (top functions by self time)
   --trace           record a browser trace of the drive and list what every process was doing in each long frame
   --drive-seconds   stop the drive after this long
   --headless        bundled headless Chromium (software rendering): only to test this script
   --url             the game's address (default http://localhost:4173, i.e. `npm run build && npm run preview`)

   Chrome is the installed program with a fresh temporary profile that Playwright deletes on close: never the
   user's own profile. The window is visible, so ask the user before running this (CLAUDE.md, "Browsers"). */
/* global document, window, HTMLButtonElement, setTimeout */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

/** The events of a browser trace that `keep` wants. A whole-route trace is over 512 MB, more than one string can
    hold, so the buffer is walked object by object instead of parsed whole. */
function traceEvents(buf, keep) {
  const out = [];
  let i = buf.indexOf('[', buf.indexOf('"traceEvents"')) + 1, depth = 0, start = -1, inString = false;
  for (; i < buf.length; i++) {
    const c = buf[i];
    if (inString) { if (c === 92) i++; else if (c === 34) inString = false; continue; }
    if (c === 34) inString = true;
    else if (c === 123) { if (depth++ === 0) start = i; }
    else if (c === 125) { if (--depth === 0) { const e = JSON.parse(buf.toString('utf8', start, i + 1)); if (keep(e)) out.push(e); } }
    else if (c === 93 && depth === 0) break;
  }
  return out;
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const gpu = value('gpu', 'rtx'), quality = value('quality', 'medium'), label = value('label', 'run');
const traffic = value('traffic', 'busy');
const url = value('url', 'http://localhost:4173'), kmh = Number(value('kmh', '50')), headless = flag('headless');
const town = value('world', 'saskatoon') === 'town';
const SETTLE_MS = headless ? 500 : 4000, STAND_MS = headless ? 1500 : 10000, SPIKE_MS = Number(value('spike', '25'));

/** Where to stand: the stage (c) bookmarks' poses (src/render/bookmarks.ts). */
const PLACES = town ? [{ name: 'practice-town-start', pose: null }] : [
  { name: 'exam-centre', pose: [27.21, 7.49, -2.8728] },
  { name: 'city-park', pose: [719.98, -190.56, 1.5719] },
  { name: '33rd-warman', pose: [204.56, -676.75, -1.6661] },
];
const WANT = { amd: /radeon\(tm\) graphics|radeon graphics/i, rtx: /nvidia|rtx/i };

/** Each adapter's LUID as Windows lists it now (it changes when a driver restarts). */
function adapters() {
  const ps = "Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\DirectX' | ForEach-Object { $p = Get-ItemProperty $_.PSPath; if ($p.Description) { '{0}|{1}' -f $p.Description, [uint64]$p.AdapterLuid } }";
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean).map((line) => { const [name, luid] = line.split('|'); return { name, luid: BigInt(luid) }; });
}

/** `--use-adapter-luid` wants "high,low". Chrome has read both decimal and hex in different versions: try each. */
function luidForms(luid) {
  const high = Number(luid >> 32n), low = Number(luid & 0xffffffffn);
  return [`${high},${low}`, `${high.toString(16)},${low.toString(16)}`];
}

const percentile = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;

function summarise(rec) {
  const n = rec.frames, labels = Object.keys(rec.parts);
  const perFrame = (key) => Array.from({ length: n }, (_, i) => labels.reduce((s, l) => s + rec.parts[l][key][i], 0));
  const calls = perFrame('calls'), triangles = perFrame('triangles'), gpuTotal = perFrame('gpuMs');
  const total = rec.frameMs.reduce((a, b) => a + b, 0);
  const spikes = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    t += rec.frameMs[i];
    if (rec.frameMs[i] < SPIKE_MS || i === 0) continue;
    const cpu = Object.fromEntries(labels.map((l) => [l, rec.parts[l].cpuMs[i]]).filter(([, v]) => v >= 0.5));
    spikes.push({
      atS: r1(t / 1000), frameMs: rec.frameMs[i], jsMs: rec.jsMs[i], cpu, gpuMs: r2(gpuTotal[i]),
      heapMb: r1(rec.heapMb[i] - rec.heapMb[i - 1]), programs: rec.programs[i] - rec.programs[i - 1],
      textures: rec.textures[i] - rec.textures[i - 1], geometries: rec.geometries[i] - rec.geometries[i - 1],
      calls: calls[i], x: rec.x[i], z: rec.z[i],
    });
  }
  return {
    frames: n, seconds: r1(total / 1000), fps: r1((1000 * n) / total), p95Ms: r1(percentile(rec.frameMs, 0.95)), p99Ms: r1(percentile(rec.frameMs, 0.99)),
    worstMs: r1(Math.max(...rec.frameMs)), over16: r2(rec.frameMs.filter((v) => v > 16.7).length / n), over25: rec.frameMs.filter((v) => v > 25).length,
    calls: Math.round(mean(calls)), callsMax: Math.max(...calls), triangles: Math.round(mean(triangles)),
    jsMs: r2(mean(rec.jsMs)), jsP95: r2(percentile(rec.jsMs, 0.95)),
    gpuMs: r2(mean(gpuTotal)), gpuP95: r2(percentile(gpuTotal, 0.95)),
    parts: Object.fromEntries(labels.map((l) => [l, { gpuMs: r2(mean(rec.parts[l].gpuMs)), cpuMs: r2(mean(rec.parts[l].cpuMs)), calls: r1(mean(rec.parts[l].calls)), triangles: Math.round(mean(rec.parts[l].triangles)) }])),
    gpuMissing: rec.gpuMissing, spikes,
  };
}

function line(name, s) {
  const parts = Object.entries(s.parts).map(([l, p]) => `${l} ${p.gpuMs}`).join(', ');
  return `${name.padEnd(20)} ${String(s.fps).padStart(6)} fps  p95 ${String(s.p95Ms).padStart(5)} ms  worst ${String(s.worstMs).padStart(6)} ms  >25ms ${String(s.over25).padStart(3)}  calls ${s.calls} (max ${s.callsMax})  tris ${(s.triangles / 1e6).toFixed(2)} M  js ${s.jsMs} ms  GPU ${s.gpuMs} ms (p95 ${s.gpuP95}): ${parts}`;
}

async function open(luidForm) {
  const browser = await chromium.launch({
    headless,
    ...(headless ? {} : { channel: 'chrome' }),
    args: [
      ...(luidForm ? [`--use-adapter-luid=${luidForm}`] : []),
      '--enable-precise-memory-info', '--start-maximized',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
    ],
  });
  const context = await browser.newContext({ viewport: headless ? { width: 1280, height: 720 } : null });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.log(`page error: ${err.message}`));
  await page.goto(`${url}/?${town ? '' : 'world=saskatoon&'}quality=${quality}&difficulty=${traffic}&perf=1&seed=1`);
  await page.waitForFunction(() => { const b = document.getElementById('startBtn'); return b instanceof HTMLButtonElement && !b.disabled && window.__rts?.perf; }, null, { timeout: 180_000 });
  return { browser, page };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  let session = null, adapter = 'bundled headless Chromium';
  if (headless) session = await open(null);
  else {
    const found = adapters().find((a) => WANT[gpu].test(a.name));
    if (!found) throw new Error(`No adapter matches "${gpu}"`);
    for (const form of luidForms(found.luid)) {
      const s = await open(form);
      adapter = await s.page.evaluate(() => window.__rts.perf.gpu);
      if (WANT[gpu].test(adapter)) { session = s; break; }
      console.log(`--use-adapter-luid=${form} gave "${adapter}": not the ${gpu} adapter, trying the other form`);
      await s.browser.close();
    }
    if (!session) throw new Error(`Chrome would not start on the ${gpu} adapter`);
  }
  const { browser, page } = session;
  try {
    const resolution = await page.evaluate(() => window.__rts.perf.resolution());
    console.log(`Drawing on: ${adapter}. Preset ${quality}. Buffer ${JSON.stringify(resolution)}`);
    await page.click('#startBtn');
    const record = async (ms, until) => {
      await page.evaluate(() => window.__rts.perf.start());
      if (until) await until(); else await wait(ms);
      await wait(300);   // the last frames' GPU timers come back a few frames late
      return summariseWithRaw(await page.evaluate(() => window.__rts.perf.stop()));
    };
    const raw = {};
    const summariseWithRaw = (rec) => { const s = summarise(rec); raw[Object.keys(raw).length] = rec; return s; };
    const results = {};
    if (flag('profile')) {
      if (PLACES[0].pose) await page.evaluate(([x, z, h]) => window.__rts.perf.place(x, z, h), PLACES[0].pose);
      await wait(SETTLE_MS);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
      await cdp.send('Profiler.start');
      await page.evaluate(() => window.__rts.perf.start());
      await wait(6000);
      const frames = (await page.evaluate(() => window.__rts.perf.stop())).frames;
      const { profile } = await cdp.send('Profiler.stop');
      const self = new Map();
      const dt = profile.timeDeltas, ids = profile.samples, byId = new Map(profile.nodes.map((n) => [n.id, n]));
      for (let i = 0; i < ids.length; i++) {
        const f = byId.get(ids[i]).callFrame, key = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber}`;
        self.set(key, (self.get(key) ?? 0) + dt[i] / 1000);
      }
      console.log(`Script profile over ${frames} frames, ms per frame by function (self time):`);
      for (const [key, ms] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 32)) console.log(`  ${(ms / frames).toFixed(3).padStart(7)}  ${key}`);
    }
    if (!flag('drive-only')) {
      for (const place of PLACES) {
        if (place.pose) await page.evaluate(([x, z, h]) => window.__rts.perf.place(x, z, h), place.pose);
        await wait(SETTLE_MS);
        results[`stand ${place.name}`] = await record(STAND_MS);
        console.log(line(`stand ${place.name}`, results[`stand ${place.name}`]));
      }
    }
    if (!flag('no-drive') && !town) {
      await page.evaluate(([x, z, h]) => window.__rts.perf.place(x, z, h), PLACES[0].pose);
      await wait(SETTLE_MS);
      await page.evaluate((v) => window.__rts.perf.drive(v), kmh);
      if (flag('trace')) await browser.startTracing(page, { categories: ['toplevel', 'blink.user_timing', 'disabled-by-default-v8.gc'] });
      results['drive route'] = await record(0, async () => {
        const limit = Date.now() + (headless ? 3000 : Number(value('drive-seconds', '900')) * 1000);
        while (Date.now() < limit && await page.evaluate(() => window.__rts.perf.driving)) await wait(1000);
      });
      if (flag('trace')) {
        const events = traceEvents(await browser.stopTracing(), (e) => e.ph === 'M' || (e.ph === 'X' && e.dur >= 4000) || (e.cat?.includes('blink.user_timing') && e.name?.startsWith('long-frame')));
        const names = new Map();
        for (const e of events) if (e.ph === 'M' && (e.name === 'process_name' || e.name === 'thread_name')) names.set(e.name === 'process_name' ? `p${e.pid}` : `t${e.pid}/${e.tid}`, e.args.name);
        const marks = events.filter((e) => e.cat?.includes('blink.user_timing') && e.name?.startsWith('long-frame'));
        const slices = events.filter((e) => e.ph === 'X' && e.dur >= 4000);
        for (const m of marks) {
          const ms = Number(m.name.split(' ')[1]) * 1000, from = m.ts - ms - 8000;
          console.log(`  ${m.name}: slices of 4 ms or more in the ${Math.round((m.ts - from) / 1000)} ms before it`);
          for (const e of slices.filter((x) => x.ts < m.ts && x.ts + x.dur > from).sort((a, b) => b.dur - a.dur).slice(0, 10)) {
            console.log(`    ${(e.dur / 1000).toFixed(1).padStart(6)} ms  ${names.get(`p${e.pid}`) ?? e.pid} / ${names.get(`t${e.pid}/${e.tid}`) ?? e.tid}: ${e.name}${e.args?.src_func ? ` (${e.args.src_func})` : ''}${e.args?.task_queue_name ? ` [${e.args.task_queue_name}]` : ''}`);
          }
        }
      }
      results['drive route'].travelledM = Math.round(await page.evaluate(() => window.__rts.perf.travelled));
      console.log(line('drive route', results['drive route']));
      for (const s of results['drive route'].spikes.slice(0, 60)) console.log(`  spike ${JSON.stringify(s)}`);
    }
    mkdirSync('artifacts/perf', { recursive: true });
    const file = `artifacts/perf/${label}-${gpu}-${quality}${town ? '-town' : ''}.json`;
    writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), adapter, quality, traffic, resolution, kmh, results }, null, 1));
    writeFileSync(file.replace('.json', '.raw.json'), JSON.stringify(raw));
    console.log(`Wrote ${file}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
