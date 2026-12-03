import { expect, test, type Page } from '@playwright/test';

/* R3 stage (c): the pause screen and its orbit camera, plus the compact HUD in the chase views, in the real game.
     SHOT_SET=r3c npx playwright test e2e/pause.spec.ts   writes docs/shots/r3c/extra-*.png; otherwise artifacts/. */

const set = process.env.SHOT_SET;
const shot = (page: Page, name: string) =>
  page.screenshot({ path: set ? `docs/shots/${set}/extra-${name}.png` : `artifacts/pause-${name}.png` });
const simT = (page: Page): Promise<number> => page.evaluate(() => window.__rts!.sim.t);
const simWait = async (page: Page, seconds: number): Promise<void> => {
  const until = (await simT(page)) + seconds;
  await page.waitForFunction((t) => window.__rts!.sim.t >= t, until, { timeout: 60_000 });
};

test('pause freezes the test, shows keys, quality and resume, and orbits the car', async ({ page }) => {
  test.setTimeout(600_000);   // High preset in software rendering: a few frames a second
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  await page.goto('/?seed=1&quality=high');
  await expect(page.locator('#startBtn')).toBeEnabled({ timeout: 120_000 });
  await page.locator('#startBtn').click();
  await page.keyboard.down('KeyS');
  await simWait(page, 0.3);
  await page.keyboard.press('KeyX');
  await page.keyboard.press('KeyZ');
  await page.keyboard.down('KeyQ');
  await simWait(page, 0.7);
  await page.keyboard.up('KeyQ');
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyW');
  await simWait(page, 2.5);
  await page.keyboard.up('KeyW');

  // Bonnet view, fixed to the body: cruising, then braking hard (the nose dips, so the horizon rises in the picture).
  await page.keyboard.press('Digit2');
  await simWait(page, 0.6);
  await shot(page, 'bonnet-cruise');
  await page.keyboard.down('Space');
  await simWait(page, 0.5);
  await shot(page, 'bonnet-braking');
  await page.keyboard.up('Space');
  await page.keyboard.down('KeyW');
  await simWait(page, 2.5);
  await page.keyboard.up('KeyW');

  // Near chase with the compact HUD, straight ahead and during a right shoulder check.
  await page.keyboard.press('Digit4');
  await simWait(page, 1);
  await shot(page, 'hud-chase-near');
  await page.keyboard.down('KeyE');
  await simWait(page, 0.8);
  await shot(page, 'hud-chase-near-e');
  await page.keyboard.up('KeyE');
  await page.keyboard.press('Digit6');
  await simWait(page, 0.5);
  await shot(page, 'hud-top-down');

  // Pause: the sim stops.
  await page.keyboard.press('KeyP');
  await expect(page.locator('#pauseCard')).toBeVisible();
  await expect(page.locator('#hud')).toBeHidden();
  const frozen = await simT(page);
  await page.waitForTimeout(1500);
  expect(await simT(page)).toBe(frozen);
  await expect(page.locator('#pauseKeys')).toContainText('Shoulder check');
  await expect(page.locator('#pauseQuality')).toHaveValue('2');
  await shot(page, 'pause');

  // Drag to orbit and zoom in, then let it turn on its own.
  const box = (await page.locator('#view').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75 - 300, box.y + box.height * 0.5 + 60, { steps: 10 });
  await page.mouse.up();
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(400);
  await shot(page, 'pause-orbit-dragged');
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 100);
  await page.waitForTimeout(400);
  await shot(page, 'pause-orbit-far');

  // The preset can be changed here, and stays in step with the F1 panel's value.
  await page.locator('#pauseQuality').selectOption('1');
  expect(await page.evaluate(() => window.__rts!.quality.preset)).toBe(1);
  await page.locator('#pauseQuality').selectOption('2');
  expect(await simT(page)).toBe(frozen);

  // Resume: the test goes on from where it stopped.
  await page.locator('#resumeBtn').click();
  await expect(page.locator('#pauseCard')).toBeHidden();
  await expect(page.locator('#hud')).toBeVisible();
  await simWait(page, 0.5);
  expect(await simT(page)).toBeGreaterThan(frozen);

  // P pauses and resumes too.
  await page.keyboard.press('KeyP');
  await expect(page.locator('#pauseCard')).toBeVisible();
  await page.keyboard.press('KeyP');
  await expect(page.locator('#pauseCard')).toBeHidden();
  expect(problems).toEqual([]);
});
