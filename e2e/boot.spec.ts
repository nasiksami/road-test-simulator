import { expect, test, type Page } from '@playwright/test';

/* Boots the production build, runs a short scripted drive with real key presses,
   saves screenshots to artifacts/, and fails on any console error or uncaught exception.
   Screenshots are for a person (or Claude) to open and look at: this test cannot judge looks. */

const shot = (page: Page, name: string) => page.screenshot({ path: `artifacts/${name}.png` });

interface SimProbe {
  phase: string;
  z: number;
  kmh: number;
  signal: number;
  points: number;
  events: string[];
  aiCars: number;
}

const probe = (page: Page): Promise<SimProbe> =>
  page.evaluate(() => {
    const sim = window.__rts!.sim;
    return {
      phase: sim.phase,
      z: sim.car.z,
      kmh: Math.abs(sim.car.v) * 3.6,
      signal: sim.signal,
      points: sim.points,
      events: sim.events.map((e) => e.ruleId),
      aiCars: sim.ai.length,
    };
  });

/** Wait for simulated seconds, not wall-clock: headless software rendering can run the sim slower than real time. */
const simWait = async (page: Page, seconds: number): Promise<void> => {
  const until = (await page.evaluate(() => window.__rts!.sim.t)) + seconds;
  await page.waitForFunction((t) => window.__rts!.sim.t >= t, until, { timeout: 60_000 });
};

test('boots, drives a scripted route start, and shows the score sheet', async ({ page }) => {
  test.setTimeout(240_000);   // software rendering runs the sim well below real time now that the car is a real model
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));

  // A fixed seed makes the traffic and pedestrian the same on every run.
  await page.goto('/?seed=1');
  await expect(page.locator('#startCard')).toBeVisible();
  await expect(page.locator('#loadError')).toBeHidden();
  await expect(page.locator('#startBtn')).toBeEnabled();
  await expect(page.locator('#loading')).toBeHidden();      // sky, textures and models are in
  await expect(page.locator('#startCard')).toContainText('not affiliated with SGI');
  // First run: the preset is chosen from the graphics adapter. Headless Chromium draws in software, so Low.
  await expect(page.locator('#quality')).toHaveValue('0');
  expect(await page.evaluate(() => window.__rts!.quality)).toMatchObject({ preset: 0, shadows: 1, ambientOcclusion: 0, bloom: 0 });
  await page.waitForTimeout(500);
  await shot(page, '01-menu');

  await page.locator('#startBtn').click();
  await expect(page.locator('#hud')).toBeVisible();
  await expect(page.locator('#startCard')).toBeHidden();
  expect((await probe(page)).phase).toBe('driving');

  // The car starts in Park and stays put, even with the gas pressed.
  await expect(page.locator('#gear')).toHaveText('P');
  await expect(page.locator('#hint')).toContainText('Hold the brake');
  await page.keyboard.down('KeyW');
  await simWait(page, 1);
  await page.keyboard.up('KeyW');
  expect((await probe(page)).z).toBe(120);
  await page.keyboard.press('KeyX');               // refused: the brake is not held
  await expect(page.locator('#gear')).toHaveText('P');

  // Hold the brake, select Drive, then pull out properly: left signal and a held left shoulder check.
  await page.keyboard.down('KeyS');
  await simWait(page, 0.5);
  await page.keyboard.press('KeyX');
  await expect(page.locator('#gear')).toHaveText('D1');
  await page.keyboard.press('KeyZ');
  await page.keyboard.down('KeyQ');
  await simWait(page, 0.7);
  await shot(page, '02-shoulder-check-left');
  await page.keyboard.up('KeyQ');
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyW');
  await simWait(page, 3.5);
  await page.keyboard.up('KeyW');

  const driving = await probe(page);
  expect(driving.phase).toBe('driving');
  expect(driving.z).toBeLessThan(115);         // started at z = 120 and drove north
  expect(driving.kmh).toBeGreaterThan(10);
  expect(driving.events).toEqual([]);          // signalled and checked, so no pull-out errors
  expect(driving.points).toBe(0);
  await expect(page.locator('#kmh')).not.toHaveText('0');
  await shot(page, '03-cockpit-driving');

  // Far chase camera (key 5), coasting toward the stop sign.
  await page.keyboard.press('Digit5');
  await simWait(page, 2.5);
  await shot(page, '04-chase-camera');

  // Brake to a stop and hold the brake.
  await page.keyboard.down('KeyS');
  await simWait(page, 3);
  expect((await probe(page)).kmh).toBe(0);

  // The tuning panel opens with F1, shows a frame rate, and does not steal the driving keys:
  // with the car held on the brake, the steering key still turns the wheels.
  await page.keyboard.press('F1');
  const panel = page.locator('.debug');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Keyboard steering at standstill: lock to lock');
  await expect(panel.getByRole('button', { name: 'Benchmark' })).toBeVisible();
  await expect(panel).toContainText('Shadow distance (cascades)');
  await expect(panel.locator('.debugFps strong')).not.toHaveText('0');
  await page.keyboard.down('KeyA');
  await simWait(page, 0.5);
  const steering = await page.evaluate(() => window.__rts!.sim.car.steer);
  expect(steering).toBeLessThan(-0.2);
  await shot(page, '05-debug-panel');
  await page.keyboard.up('KeyA');
  await page.keyboard.press('F1');
  await expect(panel).toBeHidden();
  await page.keyboard.up('KeyS');

  // End the test early: the sheet must say the route was not completed.
  await page.locator('#endBtn').click();
  await expect(page.locator('#report')).toBeVisible();
  await expect(page.locator('#verdict')).toHaveText('Incomplete');
  await expect(page.locator('#sheet')).toContainText('No errors recorded.');
  await shot(page, '06-score-sheet');

  expect(problems, problems.join('\n')).toEqual([]);
});
