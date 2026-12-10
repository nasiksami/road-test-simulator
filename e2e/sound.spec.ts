import { expect, test, type Page } from '@playwright/test';
import { driveInLane, simWait } from './drive';

/* Sound (R4). A test cannot hear: this checks that the sound starts only after a click, that the engine's note
   follows the revs, that something reaches the speakers, that the indicator ticks with the lamp, that music plays
   in the menu and on the score screen and never while driving, and that the sliders and mute work. */

const audio = (page: Page) => page.evaluate(() => window.__rts!.audio);
/** Loudest reading of the output over about a second (the meter reads one short block at a time). */
async function loudness(page: Page): Promise<number> {
  let peak = 0;
  for (let i = 0; i < 8; i++) { peak = Math.max(peak, (await audio(page)).rms); await page.waitForTimeout(120); }
  return peak;
}

test('sound: starts on a click, follows the engine, music only off the road', async ({ page }) => {
  test.setTimeout(600_000);
  const problems: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error' || /Sound is off/.test(msg.text())) problems.push(msg.text()); });
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));

  await page.goto('/?seed=1');
  await expect(page.locator('#startBtn')).toBeEnabled({ timeout: 120_000 });
  // Nothing before the first click.
  expect((await audio(page)).state).toBe('locked');
  // The sliders are in the menu, at their starting values.
  await expect(page.locator('#volMaster')).toHaveValue('0.8');
  await expect(page.locator('#volMusic')).toHaveValue('0.5');

  // A click anywhere in the menu starts the sound, and the menu has music.
  await page.locator('#startTitle').click();
  await expect.poll(async () => (await audio(page)).state).toBe('running');
  expect((await audio(page)).music).toBe(true);
  await page.waitForTimeout(2500);      // the first chord swells in
  expect(await loudness(page)).toBeGreaterThan(0.001);

  // Music slider to zero: silence in the menu.
  await page.locator('#volMusic').fill('0');
  await page.waitForTimeout(1200);
  expect(await loudness(page)).toBeLessThan(0.0005);
  await page.locator('#volMusic').fill('0.5');

  // Start: the music stops, the engine idles.
  await page.locator('#startBtn').click();
  await page.evaluate(() => window.__rts!.manual(true));
  let a = await audio(page);
  expect(a.scene).toBe('driving');
  expect(a.music).toBe(false);
  await simWait(page, 0.5);
  await page.waitForTimeout(1500);
  a = await audio(page);
  const idleHz = a.engineHz;
  expect(idleHz).toBeGreaterThan(20);
  expect(idleHz).toBeLessThan(40);                    // about 800 rpm
  expect(await loudness(page)).toBeGreaterThan(0.002);

  // Signal: the relay ticks each time the lamp switches.
  await page.keyboard.down('KeyS');
  await simWait(page, 0.3);
  await page.keyboard.press('KeyX');
  await page.keyboard.press('KeyZ');
  await page.keyboard.down('KeyQ');
  await simWait(page, 1.5);
  await page.keyboard.up('KeyQ');
  await page.keyboard.up('KeyS');
  a = await audio(page);
  const clicks = await page.evaluate(() => window.__rts!.relayClicks);
  expect(clicks).toBeGreaterThan(1);
  expect(a.oneShots.tick).toBe(clicks);

  // Pull out and accelerate: the note rises with the revs, the tyres start to roll.
  await driveInLane(page, 4);
  await page.waitForTimeout(600);
  a = await audio(page);
  expect(a.engineHz).toBeGreaterThan(idleHz * 1.5);
  expect(a.roll).toBeGreaterThan(0.1);
  expect(a.music).toBe(false);
  const driving = await loudness(page);
  expect(driving).toBeGreaterThan(0.005);
  console.log(`sound: idle ${idleHz.toFixed(1)} Hz, driving ${a.engineHz.toFixed(1)} Hz, output ${driving.toFixed(4)}, frame cost ${a.frameMs.toFixed(3)} ms, voices ${a.voices}`);

  // Mute (M): nothing reaches the speakers; M again brings it back.
  await page.keyboard.press('KeyN');
  await page.waitForTimeout(800);
  expect(await loudness(page)).toBeLessThan(0.0005);
  await page.keyboard.press('KeyN');
  await page.waitForTimeout(800);
  expect(await loudness(page)).toBeGreaterThan(0.003);

  // Pause: the driving sounds stop, and there is no music either.
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(1200);
  a = await audio(page);
  expect(a.scene).toBe('paused');
  expect(a.music).toBe(false);
  expect(await loudness(page)).toBeLessThan(0.001);
  await page.keyboard.press('KeyP');
  expect((await audio(page)).scene).toBe('driving');

  // End the test: the score screen has music, the engine is gone.
  await page.locator('#endBtn').click();
  await expect(page.locator('#againBtn')).toBeVisible();
  a = await audio(page);
  expect(a.scene).toBe('score');
  expect(a.music).toBe(true);

  expect(problems, problems.join('\n')).toEqual([]);
});
