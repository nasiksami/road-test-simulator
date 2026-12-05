import type { Page } from '@playwright/test';

/* Shared driving helpers for the e2e specs. After Start, a spec turns on __rts.manual(true): the frame loop keeps drawing
   but stops stepping the sim, and only __rts.advance moves it. So a drive takes exactly the sim time it asks for between
   its key presses, however slowly headless software rendering draws (a frame every few seconds here). */

/** Run the sim forward by simulated seconds, with the keys held as they are. */
export async function simWait(page: Page, seconds: number): Promise<void> {
  await page.evaluate((s) => window.__rts!.advance(s), seconds);
}

/** Step the sim and read the car back in one call: each call to the page waits behind a frame, which takes seconds on
    the High preset in software rendering. */
const stepAndRead = (page: Page, seconds: number): Promise<{ x: number; h: number; steer: number }> =>
  page.evaluate((s) => {
    const r = window.__rts!;
    if (s > 0) r.advance(s);
    return { x: r.sim.car.x, h: r.sim.car.h, steer: r.sim.car.steer };
  }, seconds);

/** For `seconds` of sim time, steer with the A and D keys toward the travel lane (x = laneX, heading north), holding the
    throttle unless `gas` is false (coasting, or braking with another key held). The way a driver pulls out from the
    curb and keeps the lane: since R5 (d) a car is parked about 18 m ahead of the start, and a car left rolling with
    nobody steering drifts onto a curb. */
export async function driveInLane(page: Page, seconds: number, { gas = true, laneX = 1.75, stepS = 0.25 } = {}): Promise<void> {
  if (gas) await page.keyboard.down('KeyW');
  let held: 'KeyA' | 'KeyD' | null = null;
  let car = await stepAndRead(page, 0);
  for (let t = 0; t < seconds - 1e-9; t += stepS) {
    // The wheel position the lane wants, then A or D until the wheel is there (keyboard steering eases the wheel in
    // and out, so switching on the car's position alone overshoots).
    const want = Math.max(-0.3, Math.min(0.3, (laneX - car.x) * 0.25 - car.h * 2));
    const key = car.steer > want + 0.04 ? 'KeyA' : car.steer < want - 0.04 ? 'KeyD' : null;
    if (key !== held) {
      if (held) await page.keyboard.up(held);
      if (key) await page.keyboard.down(key);
      held = key;
    }
    car = await stepAndRead(page, Math.min(stepS, seconds - t));
  }
  if (held) await page.keyboard.up(held);
  if (gas) await page.keyboard.up('KeyW');
}

/** Keep the lane without the throttle (the car coasts, or brakes if a brake key is held). */
export const keepLane = (page: Page, seconds: number): Promise<void> => driveInLane(page, seconds, { gas: false });
