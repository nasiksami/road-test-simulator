import { expect, test } from '@playwright/test';

/* Map polish pack A1: the places photographed before and after.
     SHOT_SET=r8-a1 SHOT_TAG=before npx playwright test e2e/polish.spec.ts
   writes docs/shots/r8-a1/<name>-before.png; without SHOT_SET, artifacts/polish-<name>.png.
   ONLY=name,name limits the run to those scenes. */

const set = process.env.SHOT_SET, tag = process.env.SHOT_TAG ?? 'after';
const only = process.env.ONLY?.split(',');
const target = (name: string) => (set ? `docs/shots/${set}/${name}-${tag}.png` : `artifacts/polish-${name}.png`);

export const SCENES: Array<[name: string, query: string]> = [
  // The edge of the map: four streets that lead out of it.
  ['boundary-7th-ave-north', 'shot=101&cam=549.9,2.6,-668,549.5,1,-730,60&player=552.7,-694,0'],
  ['boundary-25th-st-west', 'shot=101&cam=-205,2.6,427.5,-262,1,415.8,60&player=-232,421.5,-80'],
  ['boundary-university-bridge', 'shot=101&cam=590,2.6,686.5,640,1,729,60&player=605,699.5,131'],
  ['boundary-spadina-north', 'shot=101&cam=1166,2.6,-674,1186,1,-726,60&player=1177.5,-700.5,21'],
  // Street-name signs: an all-way stop in City Park and a signalised corner on 2nd Ave N.
  ['names-queen-at-7th', 'shot=101&cam=536,2.0,131,552,2.6,112,55&player=520,119.6,90'],
  ['names-2nd-at-king', 'shot=101&cam=30,2.2,-20,52,2.8,-42,55'],
  // Street lights and poles: an arterial downtown, a collector, a residential street, a back lane.
  ['lamps-2nd-ave', 'shot=101&cam=30,9,-40,-40,0,250,50'],
  ['lamps-33rd-st', 'shot=101&cam=204,8,-676,600,0,-688,50&player=230,-675,90'],
  ['lamps-princess-st', 'shot=108'],
  ['lamps-back-lane', 'shot=101&cam=601.8,3,60,601.6,1.5,-100,55&player=601.8,30,0'],
  // The HUD: the street-name banner and the minimap's names.
  ['hud-city-park', 'shot=108&difficulty=busy&minimap=1'],
  ['hud-turning', 'shot=108&minimap=1&player=744,-190.6,90&go=330&steer=0.8&steerAfter=215'],
  ['hud-downtown', 'shot=107&difficulty=busy&minimap=1'],
  // Curves and corners the audit (scripts/curve-audit.mjs) found: two tight bends, and two points between streets.
  ['curve-warburton-bend', 'shot=101&cam=882,9,-612,864,0,-634,55'],
  ['curve-king-cres-bend', 'shot=101&cam=790,8,-34,808,0,-17,55'],
  ['curve-25th-at-4th-nose', 'shot=101&cam=132,7,540,108,0,530,55'],
  ['curve-spadina-noses', 'shot=101&cam=662,10,440,652,0,468,55'],
];

for (const [name, query] of SCENES) {
  if (only && !only.includes(name)) continue;
  test(`polish: ${name}`, async ({ page }) => {
    test.setTimeout(420_000);
    const problems: string[] = [];
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
    await page.goto(`/?${query}`);
    await page.waitForFunction(() => document.body.dataset.shot === 'ready', null, { timeout: 400_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: target(name) });
    if (query.includes('minimap=1')) await page.locator('#minimap').screenshot({ path: target(`${name}-minimap`) });
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
