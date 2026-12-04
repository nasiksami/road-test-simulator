import { expect, test } from '@playwright/test';
import { BOOKMARKS } from '../src/render/bookmarks';

/* Photographs the five camera bookmarks.
   By default the pictures go to artifacts/ (scratch). To record a before/after set for docs/shots/:
     SHOT_SET=r1 SHOT_LABEL=before npm run shots
   which writes docs/shots/r1/<bookmark>-before.png. */

const set = process.env.SHOT_SET;
const label = process.env.SHOT_LABEL;
const target = (name: string): string =>
  set && label ? `docs/shots/${set}/${name}-${label}.png` : `artifacts/bookmark-${name}.png`;

for (const bookmark of BOOKMARKS) {
  test(`bookmark ${bookmark.id}: ${bookmark.title}`, async ({ page }) => {
    test.setTimeout(300_000);   // High quality on a software renderer is slow (1200+ trees at boot)
    const problems: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
    });
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));

    await page.goto(`/?shot=${bookmark.id}`);
    await expect(page.locator('body')).toHaveAttribute('data-shot', 'ready', { timeout: 280_000 });
    await expect(page.locator('#loadError')).toBeHidden();
    // Bookmarks are always photographed on the High preset, and High has a draw-call budget (CLAUDE.md).
    const frame = await page.evaluate(() => ({ preset: window.__rts!.quality.preset, ...window.__rts!.draw }));
    expect(frame.preset).toBe(2);
    expect(frame.calls).toBeLessThan(300);
    await page.screenshot({ path: target(bookmark.name) });
    // What the player's car alone costs: the same frame drawn again without it.
    await page.evaluate(() => window.__rts!.showCar(false));
    await page.waitForTimeout(1500);
    const without = await page.evaluate(() => window.__rts!.draw);
    console.log(`bookmark ${bookmark.id}: ${frame.calls} draw calls, ${frame.triangles} triangles (${frame.shadowTriangles} of them in shadow maps); ` +
      `the player's car is ${frame.calls - without.calls} calls and ${frame.triangles - without.triangles} triangles of that; ` +
      `mirrors (driver's seat only) rear ${frame.mirrors.rear}, left ${frame.mirrors.left}, right ${frame.mirrors.right}`);
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
