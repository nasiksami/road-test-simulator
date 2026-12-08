import { expect, test } from '@playwright/test';
import { STREET_BOOKMARKS } from '../src/render/bookmarks';

/* R8 stage (e): traffic on the real map, frozen and repeatable. Each scene is a moment of the seeded sim (Busy, the
   player's car standing on the verge beside one of the bookmark places), found by searching the sim and photographed
   from a camera of its own.
     SHOT_SET=r8e npx playwright test e2e/traffic.spec.ts   writes docs/shots/r8e/traffic-*.png; otherwise artifacts/. */

const set = process.env.SHOT_SET;
const target = (name: string) => (set ? `docs/shots/${set}/traffic-${name}.png` : `artifacts/traffic-${name}.png`);

/** The bookmark places, each moved 8 m to the right of its lane: on the verge, out of every lane (as in the soak). */
const verge = (place: number): string => {
  const c = STREET_BOOKMARKS[place]!.car;
  return `${c.x + Math.cos(c.h) * 8},${c.z + Math.sin(c.h) * 8},${(c.h * 180) / Math.PI}`;
};

// place, tick of the sim, camera (x, y, z, look x, look y, look z, field of view)
const SCENES: Array<[name: string, place: number, tick: number, cam: string]> = [
  // 3rd Ave N at Lauriston St and the link to Warman Rd: arms 27 degrees off square.
  ['skewed-junction', 3, 6241, '165,28,-630,135,0,-595,50'],
  // 2nd Ave N by the exam centre: each side of the median is a one-way of two lanes.
  ['one-way', 0, 5061, '25,14,25,42,0,-10,50'],
  // 2nd Ave N downtown: a car half way from the left lane to the right, signal on.
  ['lane-change', 1, 12181, '-83,3.5,433,-73,0.8,412,45'],
  // 1st Ave N at 25th St E, a signal driven as an all-way stop until stage (f): a queue waiting its turn.
  ['downtown-queue', 1, 6401, '-225,16,440,-203,0,392,50'],
  // City Park, 9th Ave N at Princess St, no signs: the westbound car waits for the one coming from its right (southbound).
  ['yield-to-right', 2, 16541, '795,9,-189,765,0,-193,50'],
];

test.describe.configure({ mode: 'parallel' });

for (const [name, place, tick, cam] of SCENES) {
  test(`traffic: ${name}`, async ({ page }) => {
    test.setTimeout(300_000);
    // (The bookmark settles for 30 ticks after its pre-roll.)
    await page.goto(`/?shot=${101 + place}&difficulty=busy&player=${verge(place)}&pre=${tick - 30}&cam=${cam}`);
    await page.waitForFunction(() => document.body.dataset.shot === 'ready', null, { timeout: 280_000 });
    expect(await page.evaluate(() => window.__rts!.sim.ai.length)).toBeGreaterThan(5);
    await page.screenshot({ path: target(name) });
  });
}
