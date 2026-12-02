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
    const problems: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
    });
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));

    await page.goto(`/?shot=${bookmark.id}`);
    await expect(page.locator('body')).toHaveAttribute('data-shot', 'ready', { timeout: 60_000 });
    await expect(page.locator('#loadError')).toBeHidden();
    await page.screenshot({ path: target(bookmark.name) });
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
