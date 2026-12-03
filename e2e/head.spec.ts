import { expect, test, type Page } from '@playwright/test';

/* R3: the driver's head in the real game. Holds Q in the driver's seat, looks at each mirror with mouse look, and
   holds E in the chase view, photographing each with the HUD's check pills.
     SHOT_SET=r3a npm run e2e -- head   writes docs/shots/r3a/extra-*.png; otherwise artifacts/head-*.png. */

const set = process.env.SHOT_SET;
const shot = (page: Page, name: string) =>
  page.screenshot({ path: set ? `docs/shots/${set}/extra-${name}.png` : `artifacts/head-${name}.png` });

const simWait = async (page: Page, seconds: number): Promise<void> => {
  const until = (await page.evaluate(() => window.__rts!.sim.t)) + seconds;
  await page.waitForFunction((t) => window.__rts!.sim.t >= t, until, { timeout: 60_000 });
};
const checks = (page: Page): Promise<string[]> => page.evaluate(() => window.__rts!.sim.checks.map((c) => c.kind));

test('head turns: shoulder checks, mirror checks, chase swing', async ({ page }) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  // Mouse look normally recentres after 0.6 s without movement; hold it longer so a still picture can be taken.
  await page.addInitScript(() => {
    window.localStorage.setItem('rts.tuning.v1', JSON.stringify({ input: { headRecentreDelayS: 3 } }));
  });
  await page.goto('/?seed=1&quality=high');
  await expect(page.locator('#startBtn')).toBeEnabled({ timeout: 120_000 });
  await page.locator('#startBtn').click();
  await page.keyboard.down('KeyS');
  await simWait(page, 0.3);
  await page.keyboard.press('KeyX');

  // Left shoulder check with Q.
  await page.keyboard.press('KeyZ');
  await page.keyboard.down('KeyQ');
  await simWait(page, 0.7);
  expect(await checks(page)).toContain('shoulderLeft');
  await shot(page, 'cockpit-q-left-shoulder');
  await page.keyboard.up('KeyQ');
  await simWait(page, 0.5);

  // Each mirror, by mouse look: the head turn that looks at it, from the tuning config.
  const d = await page.evaluate(() => window.__rts!.tuning.driver);
  const perPx = await page.evaluate(() => window.__rts!.tuning.input.mouseLookDegPerPx);
  for (const [name, yaw, pitch, kind] of [
    ['rear', d.mirrorRearYawDeg, d.mirrorRearPitchDeg, 'mirrorRear'],
    ['left', d.mirrorLeftYawDeg, d.mirrorLeftPitchDeg, 'mirrorLeft'],
    ['right', d.mirrorRightYawDeg, d.mirrorRightPitchDeg, 'mirrorRight'],
  ] as const) {
    await page.evaluate(([dx, dy]) => window.__rts!.mouseLook(dx, dy), [yaw / perPx, -pitch / perPx] as const);
    await simWait(page, 0.45);
    expect(await checks(page)).toContain(kind);
    await shot(page, `cockpit-mirror-${name}`);
    await page.evaluate(() => window.__rts!.recentre());
    await simWait(page, 0.2);
  }

  // Look back over the right shoulder (B).
  await page.keyboard.down('KeyB');
  await simWait(page, 0.8);
  await shot(page, 'cockpit-b-look-back');
  await page.keyboard.up('KeyB');

  // Near chase view (key 4): E swings the camera round the car; the check still counts.
  await page.keyboard.press('Digit4');
  await simWait(page, 0.3);
  await shot(page, 'chase-ahead');
  await page.keyboard.down('KeyE');
  await simWait(page, 0.7);
  expect(await checks(page)).toContain('shoulderRight');
  await shot(page, 'chase-e-right-shoulder');
  await page.keyboard.up('KeyE');
  expect(problems).toEqual([]);
});
