// Close-up pictures of the game for checking work: node scripts/look.mjs <name>=<shot>:<cam> ...
// where <cam> is x,y,z,lookX,lookY,lookZ,fov (see ?cam= in src/main.ts). Needs the dev server. Writes artifacts/look-<name>.png.
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (err) => console.error(`page error: ${err.message}`));
for (const arg of process.argv.slice(2)) {
  const [name, rest] = arg.split('=');
  const [shot, cam] = rest.split(':');
  await page.goto(`http://localhost:5173/?shot=${shot}${cam ? `&cam=${cam}` : ''}`);
  await page.waitForSelector('body[data-shot=ready]', { timeout: 180_000 });
  await page.screenshot({ path: `artifacts/look-${name}.png` });
  console.log(name, JSON.stringify(await page.evaluate(() => globalThis.__rts.draw)));
}
await browser.close();
