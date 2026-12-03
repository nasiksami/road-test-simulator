import { expect, test, type Page } from '@playwright/test';

/* R3: every game camera, and the shoulder checks with a car parked in each blind spot. Uses the bookmark page with
   its screenshot extras (&view, &head, &player, &prop), so every picture is frozen and repeatable.
     SHOT_SET=r3b npx playwright test e2e/views.spec.ts   writes docs/shots/r3b/extra-*.png; otherwise artifacts/. */

const set = process.env.SHOT_SET;
const target = (name: string) => (set ? `docs/shots/${set}/extra-${name}.png` : `artifacts/views-${name}.png`);

async function photograph(page: Page, query: string, name: string, tuning?: object): Promise<void> {
  if (tuning) {
    await page.addInitScript((saved) => window.localStorage.setItem('rts.tuning.v1', saved), JSON.stringify(tuning));
  }
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => document.body.dataset.shot === 'ready', null, { timeout: 120_000 });
  await page.screenshot({ path: target(name) });
}

// The car in the near lane heading north, a traffic car with its nose level with our rear door on the checked side.
// Our car sits in whichever lane leaves the other lane free for the blind-spot car.
const LEFT = 'player=1.75,60,0&prop=-1.75,63.6,0';
const RIGHT = 'player=-1.75,60,0&prop=1.75,63.6,0';
const NO_LEAN = { camera: { leanForward: 0, leanSide: 0 } };

test.describe.configure({ mode: 'parallel' });

for (const [side, place, sign] of [['left', LEFT, -1], ['right', RIGHT, 1]] as const) {
  test(`blind spot ${side}: before (75°, no lean)`, async ({ page }) => {
    test.setTimeout(180_000);
    await photograph(page, `shot=1&view=cockpit&head=${sign * 75}&${place}`, `blindspot-${side}-before`, NO_LEAN);
  });
  test(`blind spot ${side}: after (105°, leaning)`, async ({ page }) => {
    test.setTimeout(180_000);
    await photograph(page, `shot=1&view=cockpit&head=${sign * 105}&${place}`, `blindspot-${side}-after`);
    expect(await page.evaluate(() => window.__rts!.sim.look)).toBe(sign);
  });
}

// Every view from the same spot: bookmark 2, approaching the stop sign.
for (const view of ['cockpit', 'bonnet', 'bumper', 'chaseNear', 'chaseFar', 'topDown']) {
  test(`view ${view}`, async ({ page }) => {
    test.setTimeout(180_000);
    await photograph(page, `shot=2&view=${view}`, `view-${view}`);
  });
}

// The checks in the outside views: a car in the right blind spot, head turned right (E) and back (B).
for (const [view, head] of [['chaseNear', 105], ['chaseFar', -105], ['chaseNear', 160], ['bonnet', 105], ['topDown', 160]] as const) {
  test(`view ${view}, head ${head}°`, async ({ page }) => {
    test.setTimeout(180_000);
    await photograph(page, `shot=1&view=${view}&head=${head}&${head < 0 ? LEFT : RIGHT}`, `view-${view}-head${head}`);
  });
}
