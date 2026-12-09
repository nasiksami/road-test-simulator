import { expect, test } from '@playwright/test';
import { STREET_BOOKMARKS } from '../src/render/bookmarks';
import { simWait } from './drive';

/* The real map (R8 stage (c)): photographs its bookmarks, reports what each costs to draw on every preset, and
   drives off from the exam centre. By default pictures go to artifacts/; to record a set for docs/shots/:
     SHOT_SET=r8c SHOT_LABEL=after npx playwright test e2e/saskatoon.spec.ts */

const set = process.env.SHOT_SET;
const label = process.env.SHOT_LABEL;
const target = (name: string): string => (set && label ? `docs/shots/${set}/${name}-${label}.png` : `artifacts/saskatoon-${name}.png`);
const PRESETS = ['low', 'medium', 'high'] as const;

for (const bookmark of STREET_BOOKMARKS) {
  test(`Saskatoon bookmark ${bookmark.id}: ${bookmark.title}`, async ({ page }) => {
    test.setTimeout(400_000);
    const problems: string[] = [];
    page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`); });
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
    const costs: string[] = [];
    // High last: that is the picture that is kept.
    for (const preset of PRESETS) {
      await page.goto(`/?shot=${bookmark.id}&quality=${preset}`);
      await expect(page.locator('body')).toHaveAttribute('data-shot', 'ready', { timeout: 120_000 });
      await expect(page.locator('#loadError')).toBeHidden();
      const frame = await page.evaluate(() => ({ ...window.__rts!.draw, street: window.__rts!.street }));
      expect(frame.street).not.toBeNull();
      expect(frame.calls).toBeLessThan(300);
      costs.push(`${preset} ${frame.calls} calls, ${frame.triangles} triangles (${frame.shadowTriangles} in shadow maps)`);
      if (preset === 'high') {
        await page.screenshot({ path: target(bookmark.name) });
        costs.push(`built: ${frame.street!.tiles} tiles, ${frame.street!.meshes} meshes, ${frame.street!.triangles} triangles in all`);
      }
    }
    console.log(`Saskatoon bookmark ${bookmark.id} (${bookmark.name}): ${costs.join('; ')}`);
    expect(problems, problems.join('\n')).toEqual([]);
  });
}

test('the real map can be driven: Start, Drive, pull away from the exam centre', async ({ page }) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`); });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  await page.goto('/?world=saskatoon&quality=low&seed=1');
  await expect(page.locator('#startBtn')).toBeEnabled({ timeout: 120_000 });
  await expect(page.locator('#startTitle')).toContainText('real streets');
  await page.click('#startBtn');
  await page.evaluate(() => window.__rts!.manual(true));
  const before = await page.evaluate(() => ({ x: window.__rts!.sim.car.x, z: window.__rts!.sim.car.z }));
  await page.keyboard.down('KeyS');
  await simWait(page, 0.5);
  await page.keyboard.press('KeyX');   // Park to Drive, with the brake held
  await simWait(page, 0.3);
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyW');
  await simWait(page, 6);
  await page.keyboard.up('KeyW');
  const after = await page.evaluate(() => { const s = window.__rts!.sim; return { x: s.car.x, z: s.car.z, phase: s.phase, points: s.points, ai: s.ai.length, events: s.events.length }; });
  // It moved a good way, nothing scored it, and there is traffic on the streets round it.
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(20);
  expect(after).toMatchObject({ phase: 'driving', points: 0, events: 0 });
  expect(after.ai).toBeGreaterThan(3);
  await page.screenshot({ path: 'artifacts/saskatoon-drive.png' });
  expect(problems, problems.join('\n')).toEqual([]);
});
