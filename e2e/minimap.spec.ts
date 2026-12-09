import { expect, test } from '@playwright/test';

/* The minimap (fix pack after R8 stage (e)): bookmarks photographed with the HUD and the minimap on.
     SHOT_SET=r8-fix1 npx playwright test e2e/minimap.spec.ts   writes docs/shots/r8-fix1/minimap-*.png; otherwise artifacts/. */

const set = process.env.SHOT_SET;
const target = (name: string) => (set ? `docs/shots/${set}/minimap-${name}.png` : `artifacts/minimap-${name}.png`);

const SCENES: Array<[name: string, query: string]> = [
  // Downtown, 2nd Ave N at 25th St E, chase view, Busy.
  ['downtown', 'shot=107&difficulty=busy&minimap=1'],
  // City Park, Princess St at 9th Ave N.
  ['city-park', 'shot=108&difficulty=busy&minimap=1'],
  // Turning right from Princess St into 9th Ave N: the map turns with the car, north moves round the rim.
  ['turning', 'shot=108&minimap=1&player=744,-190.6,90&go=330&steer=0.8&steerAfter=215'],
  // At speed along Spadina Cres: the view has widened.
  ['at-speed', 'shot=110&minimap=1&go=420'],
  // The practice town, at its stop sign.
  ['practice-town', 'shot=2&minimap=1'],
];

test.describe.configure({ mode: 'parallel' });

for (const [name, query] of SCENES) {
  test(`minimap: ${name}`, async ({ page }) => {
    test.setTimeout(300_000);
    const problems: string[] = [];
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
    await page.goto(`/?${query}`);
    await page.waitForFunction(() => document.body.dataset.shot === 'ready', null, { timeout: 280_000 });
    await page.waitForTimeout(500);
    await expect(page.locator('#minimap')).toBeVisible();
    await page.screenshot({ path: target(name) });
    // The minimap alone, enlarged, for a close look.
    await page.locator('#minimap').screenshot({ path: target(`${name}-close`) });
    // The same frame with the minimap switched off: the "before" of this change.
    await page.locator('#minimap').evaluate((el) => { (el as HTMLCanvasElement).style.visibility = 'hidden'; });
    await page.screenshot({ path: target(`${name}-before`) });
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
