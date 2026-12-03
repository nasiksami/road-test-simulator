import { test, type Page } from '@playwright/test';

/* R5: close-ups of the street, frozen and repeatable (the bookmark page with a moved camera, &cam=, or a game view).
     SHOT_SET=r5a npx playwright test e2e/street.spec.ts   writes docs/shots/r5a/extra-*.png; otherwise artifacts/. */

const set = process.env.SHOT_SET;
const target = (name: string) => (set ? `docs/shots/${set}/extra-${name}.png` : `artifacts/street-${name}.png`);

async function photograph(page: Page, query: string, name: string): Promise<void> {
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => document.body.dataset.shot === 'ready', null, { timeout: 240_000 });
  await page.screenshot({ path: target(name) });
}

// cam = x, y, z, look x, look y, look z, field of view
const VIEWS: Array<[name: string, query: string]> = [
  // Kerb-side at a driveway on the east side of the south leg (lot S-E-02): gutter, lowered curb, apron, sidewalk.
  ['curb-driveway', 'shot=5&cam=3.6,1.3,34,6.8,0.1,27,55'],
  // The south-east corner: curb arc, crosswalk ramps, stop sign, ladder crosswalk.
  ['corner-ramps', 'shot=5&cam=1.5,1.7,19,8.5,0,8.5,60'],
  // Where the back lane east of the north leg meets the east-west road.
  ['back-lane', 'shot=5&cam=36,3.2,4,48.6,0,-16,55'],
  // Overhead of the intersection and the first lots.
  ['overhead', 'shot=5&cam=0.1,70,45,0,0,-2,50'],
  // The driver's seat stopped at the stop line: the paint as the player sees it.
  ['drivers-seat-stop-line', 'shot=3&view=cockpit'],
];

test.describe.configure({ mode: 'parallel' });

for (const [name, query] of VIEWS) {
  test(`street: ${name}`, async ({ page }) => {
    test.setTimeout(300_000);
    await photograph(page, query, name);
  });
}
