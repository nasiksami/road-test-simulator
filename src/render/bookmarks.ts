/* The five fixed camera bookmarks used for before/after screenshots (docs/shots/).
   Pure data: the page builds each one from `?shot=<id>`, and the e2e suite photographs them.
   Every bookmark uses seed 1 and a fixed number of sim ticks, so the same shot is repeatable.

   Do not move a bookmark casually: before/after comparisons across milestones depend on them.
   R5 stage (a) widened the road to 11 m between curbs and moved the stop line back 4.3 m: bookmark 1's car moved to
   the new start curb (x 4.3), bookmark 3's car back behind the new stop line, and bookmark 5's car and camera 1.85 m
   east together, to the new curb, so its framing is unchanged. Cameras are otherwise as they were.
   R6 stage (c2), at the user's request: bookmark 3's moment moved from 1680 to 1110 ticks, so cross traffic is in
   view again with the denser (c2) traffic (two cars on PRAIRIE ST, one each side of the box). Camera and car unchanged. */

import type { CameraMode } from './rig';

export type Vec3 = readonly [x: number, y: number, z: number];

export interface Bookmark {
  id: number;
  /** File name stem, e.g. docs/shots/r1/1-drivers-seat-after.png */
  name: string;
  title: string;
  /** Where the player's car sits (metres, heading in radians: 0 = north). */
  car: { x: number; z: number; h: number };
  /** A game camera by name, or a fixed camera. */
  camera: CameraMode | { position: Vec3; lookAt: Vec3; fov: number };
  /** Sim ticks to run with the car held at the start, so traffic is in a known place. */
  preRollTicks: number;
  /** Sim ticks to run after the car is placed, e.g. to let the pedestrian step out. */
  settleTicks: number;
}

export const BOOKMARK_SEED = 1;

export const BOOKMARKS: readonly Bookmark[] = [
  {
    id: 1,
    name: '1-drivers-seat',
    title: "Driver's seat at the start curb",
    car: { x: 4.3, z: 120, h: 0 },
    camera: 'cockpit',
    preRollTicks: 60,
    settleTicks: 0,
  },
  {
    id: 2,
    name: '2-chase-stop-sign',
    title: 'Chase view approaching the stop sign',
    car: { x: 1.75, z: 30, h: 0 },
    camera: 'chaseFar',
    preRollTicks: 900,
    settleTicks: 200,
  },
  {
    id: 3,
    name: '3-intersection-corner',
    title: 'Raised corner view of the intersection with cross traffic',
    car: { x: 1.75, z: 15, h: 0 },
    camera: { position: [15, 9, 18], lookAt: [0, 0.5, -1], fov: 55 },
    preRollTicks: 1110,
    settleTicks: 0,
  },
  {
    id: 4,
    name: '4-school-zone',
    title: 'Street level in the school zone, facing the school and sign',
    car: { x: 1.75, z: -52, h: 0 },
    camera: { position: [0.6, 1.5, -29], lookAt: [-9, 2.6, -70], fov: 60 },
    preRollTicks: 60,
    settleTicks: 0,
  },
  {
    id: 5,
    name: '5-car-three-quarter',
    title: 'Low three-quarter view of the car at the pull-over marker',
    car: { x: 4.3, z: -135, h: 0 },
    camera: { position: [-0.75, 1.0, -141.5], lookAt: [4.05, 0.75, -134.8], fov: 50 },
    preRollTicks: 60,
    settleTicks: 0,
  },
];

export function findBookmark(id: number): Bookmark | undefined {
  return BOOKMARKS.find((b) => b.id === id);
}
