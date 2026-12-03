// Photographs every candidate car from every viewpoint of the interior comparison page.
// Needs the dev server running (npm run dev). Usage: node scripts/interior-compare/shoot.mjs [out folder] [base URL]
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const out = process.argv[2] ?? 'docs/shots/r2-interior-compare';
const base = process.argv[3] ?? 'http://localhost:5173';
// `lift` lightens the cabin trim: the Kiri's own trim texture is close to black, so it is shown both ways.
const cars = [{ car: 'kiri', lift: 1, tag: 'kiri' }, { car: 'kiri', lift: 4, tag: 'kiri-trim-lightened' }, { car: 'sedan', lift: 1, tag: 'sedan' }];
const views = ['driver', 'passenger', 'right', 'binnacle', 'wheel', 'front', 'rear'];

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (err) => console.error(`page error: ${err.message}`));
for (const { car, lift, tag } of cars) {
  for (const view of views) {
    await page.goto(`${base}/scripts/interior-compare/index.html?car=${car}&view=${view}&lift=${lift}`);
    await page.waitForSelector('body[data-ready]', { timeout: 120_000 });
    const info = await page.evaluate(() => globalThis.__compare);
    await page.screenshot({ path: `${out}/${tag}-${view}.png` });
    console.log(`${tag} ${view}: ${info.triangles} triangles, ${info.drawCalls} draw calls as downloaded, eye ${info.eye.map((v) => v.toFixed(2))}`);
  }
}
await browser.close();
