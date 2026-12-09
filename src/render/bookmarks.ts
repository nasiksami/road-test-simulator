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
  /** Which world it is in: the grid town unless it says the real map. */
  world?: 'saskatoon';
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

/** The real map (R8): five places along the test route, each from the driver's seat and from the chase view, and
    the whole core from above. The car sits in a lane of the lane graph at each (poses printed from the graph).
    Ids 101 to 105 are the driver's seat, 106 to 110 the same places from behind the car, 111 the view from above. */
const STREET_PLACES: readonly { name: string; title: string; car: Bookmark['car'] }[] = [
  { name: 'exam-centre', title: 'The start at the exam centre, 2nd Ave N', car: { x: 27.21, z: 7.49, h: -2.8728 } },
  { name: 'downtown-signal', title: 'Downtown: 2nd Ave N at the 25th St E signal', car: { x: -91.73, z: 425.79, h: -2.8624 } },
  { name: 'city-park', title: 'City Park: Princess St at 9th Ave N', car: { x: 719.98, z: -190.56, h: 1.5719 } },
  { name: '33rd-warman', title: '33rd St E at Warman Rd', car: { x: 204.56, z: -676.75, h: -1.6661 } },
  { name: 'spadina-river', title: 'Spadina Cres by the river', car: { x: 1030.06, z: -244.01, h: 0.2387 } },
];
/** Ticks the traffic has to gather round the car before a real-map bookmark is photographed (20 s). */
const STREET_PRE_ROLL = 1200;
export const STREET_BOOKMARKS: readonly Bookmark[] = [
  ...STREET_PLACES.map((p, i): Bookmark => ({ id: 101 + i, name: `${i + 1}-${p.name}-seat`, title: `${p.title}, driver's seat`, car: p.car, camera: 'cockpit', preRollTicks: STREET_PRE_ROLL, settleTicks: 30, world: 'saskatoon' })),
  ...STREET_PLACES.map((p, i): Bookmark => ({ id: 106 + i, name: `${i + 1}-${p.name}-chase`, title: `${p.title}, chase view`, car: p.car, camera: 'chaseFar', preRollTicks: STREET_PRE_ROLL, settleTicks: 30, world: 'saskatoon' })),
  { id: 111, name: '6-core-from-above', title: 'The whole core from above', car: STREET_PLACES[0]!.car, camera: { position: [450, 1850, 80], lookAt: [450, 0, 30], fov: 50 }, preRollTicks: STREET_PRE_ROLL, settleTicks: 30, world: 'saskatoon' },
];

export function findBookmark(id: number): Bookmark | undefined {
  return BOOKMARKS.find((b) => b.id === id) ?? STREET_BOOKMARKS.find((b) => b.id === id);
}
