import { defaultTuning, type Tuning } from '../src/config/tuning';
import { FIXED_DT } from '../src/sim';
import { FRONT_OFFSET, newCar, stepVehicle } from '../src/sim/vehicle';
import { KeyboardEasing } from '../src/ui/inputMapping';
import { phase0World } from '../src/world';

/* Steering measurements for the keyboard (fix pack after R8 stage (e)): the turning circle, and whether a driver
   using only the arrow keys can make a tight turn without leaving the lane. The key driver presses one key from a
   chosen point until a chosen heading and lets go; to hold less than full lock it taps (key down only while the
   eased steering is under a chosen level). Every combination is tried and the best is reported with the room it
   leaves. No analogue steering: if the keys and the wheel rate are too slow, nothing fits. */

const KMH = 3.6;
const STRAIGHT_AFTER = 3;
const NO_KEYS = { left: false, right: false, gas: false, brake: false, hardBrake: false };
const LENGTH = phase0World.vehicle.length, WIDTH = phase0World.vehicle.width;

/** The car's four corners (front right, front left, rear left, rear right). */
function corners(x: number, z: number, h: number): [number, number][] {
  const fx = Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = Math.sin(h);
  const front = FRONT_OFFSET, rear = FRONT_OFFSET - LENGTH, half = WIDTH / 2;
  return [[front, half], [front, -half], [rear, -half], [rear, half]].map(([a, s]) => [x + fx * a! + rx * s!, z + fz * a! + rz * s!]);
}

/** Curb-to-curb turning circle (m): the diameter swept by the outer front wheel at full lock, walking pace. */
export function turningCircle(t: Tuning = defaultTuning()): number {
  const c = newCar(0, 0, 0);
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < 40 / FIXED_DT; i++) {
    c.v = 5 / KMH;
    stepVehicle(c, { throttle: 0, brake: 0, steer: 1, headYaw: 0, headPitch: 0 }, t.vehicle, FIXED_DT);
    c.v = 5 / KMH;
    if (i * FIXED_DT < 5) continue;
    // Outer (left) front wheel: on the front axle, half a track out.
    const fx = Math.sin(c.h), rx = Math.cos(c.h);
    const wx = c.x + fx * t.vehicle.cgToFront - rx * (WIDTH / 2 - 0.1);
    minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
  }
  return maxX - minX;
}

export interface TurnResult {
  fits: boolean;
  /** Least distance from any corner of the car to the lane's edge or the curb over the best turn (m; negative: over). */
  room: number;
  /** Where the key went down, metres before the corner, how long it was down in all (s), and the steering level the
      taps held (1 = the key held down throughout). */
  keyAt: number; held: number; level: number;
  /** Sharpest path radius reached (m) and the distance travelled while the wheels went from centre to their most (m). */
  radius: number;
}

/** Signed room (m, positive inside) of a point for a right turn: approach lane x in [-lane, 0] heading north (-z),
    exit lane z in [-lane, 0] heading east, the curb corner a fillet of `radius` round (radius, radius). */
function rightRoom(x: number, z: number, lane: number, radius: number): number {
  let room = Infinity;
  // The curb: straight along x = 0 before the corner and along z = 0 after it, and between them the fillet.
  if (z >= radius) room = -x;
  else if (x >= radius) room = -z;
  else if (x > 0 || z > 0) room = Math.hypot(x - radius, z - radius) - radius;
  // The lane's left edge: before the junction, and after it.
  if (z > radius) room = Math.min(room, x + lane);
  if (x > radius) room = Math.min(room, z + lane);
  return room;
}

/** A left turn out of a two-way street of two `lane`-wide lanes into the same: approach lane x in [0, lane] heading
    north, exit lane z in [-lane, 0] heading west; the junction is the square between. */
function leftRoom(x: number, z: number, lane: number): number {
  let room = Infinity;
  if (z > lane) room = Math.min(room, x, lane - x);              // own lane, before the junction
  if (x < -lane) room = Math.min(room, -z, z + lane);            // the lane it turns into, after it
  room = Math.min(room, z + lane, lane - x);                     // the far curb, and the curb on its own right
  return room;
}

function tryTurn(t: Tuning, kmh: number, side: 1 | -1, startX: number, keyAt: number, untilHeading: number, level: number, room: (x: number, z: number) => number): { room: number; held: number; radius: number; ok: boolean } {
  const c = newCar(startX, 30, 0);
  const keys = new KeyboardEasing();
  const v = kmh / KMH;
  let least = Infinity, held = 0, radius = Infinity, released = false, after = 0;
  for (let i = 0; i < 30 / FIXED_DT; i++) {
    const turned = side * c.h;
    const turning = !released && c.z <= keyAt && turned < untilHeading;
    if (c.z <= keyAt && !turning) released = true;
    const down = turning && (level >= 1 || Math.abs(keys.steer) < level);
    if (down) held += FIXED_DT;
    keys.update({ ...NO_KEYS, right: down && side === 1, left: down && side === -1 }, kmh, t.input, FIXED_DT);
    c.v = v;
    stepVehicle(c, { throttle: 0, brake: 0, steer: keys.steer, headYaw: 0, headPitch: 0 }, t.vehicle, FIXED_DT);
    c.v = v;
    if (Math.abs(c.r) > 1e-3) radius = Math.min(radius, v / Math.abs(c.r));
    for (const [x, z] of corners(c.x, c.z, c.h)) least = Math.min(least, room(x, z));
    if (least < -1) break;
    if (released && Math.abs(c.steer) < 0.01) { after += v * FIXED_DT; if (after > STRAIGHT_AFTER) break; }
  }
  // It must end the turn pointing along the new street (within 3 degrees), not merely miss the curb. (The room is
  // watched for a few metres after the wheel is straight; from there on a driver corrects as on any straight.)
  return { room: least, held, radius, ok: after > STRAIGHT_AFTER && Math.abs(side * c.h - Math.PI / 2) < (3 * Math.PI) / 180 };
}

function best(t: Tuning, kmh: number, side: 1 | -1, startX: number, room: (x: number, z: number) => number, fine: boolean): TurnResult {
  let top: TurnResult = { fits: false, room: -Infinity, keyAt: 0, held: 0, level: 1, radius: Infinity };
  for (let keyAt = fine ? 12 : 8; keyAt >= (fine ? -2 : 0); keyAt -= fine ? 0.5 : 1) {
    for (const level of fine ? [0.5, 0.6, 0.7, 0.8, 0.9, 1] : [0.7, 0.85, 1]) {
      for (let deg = fine ? 30 : 60; deg <= 88; deg += fine ? 1 : 2) {
        const r = tryTurn(t, kmh, side, startX, keyAt, (deg * Math.PI) / 180, level, room);
        if (r.ok && r.room > top.room) top = { fits: r.room >= 0, room: r.room, keyAt, held: r.held, level, radius: r.radius };
      }
    }
  }
  return top;
}

/** A 90 degree right turn from the curb lane into the curb lane, keys only. */
export function rightTurn(t: Tuning, kmh = 15, lane = 3.3, radius = 5, fine = false): TurnResult {
  return best(t, kmh, 1, -lane / 2, (x, z) => rightRoom(x, z, lane, radius), fine);
}

/** A left turn from one residential street into another, keys only. */
export function leftTurn(t: Tuning, kmh = 15, lane = 3.3, fine = false): TurnResult {
  return best(t, kmh, -1, lane / 2, (x, z) => leftRoom(x, z, lane), fine);
}

export interface Swerve { peakLatAccel: number; peakSlipDeg: number; peakYawDeg: number; settles: boolean }

/** Full key for `hold` seconds at `kmh`, then let go: what the car does. */
export function swerve(t: Tuning, kmh: number, hold = 1.0): Swerve {
  const c = newCar(0, 0, 0);
  const keys = new KeyboardEasing();
  const v = kmh / KMH;
  c.v = v;
  let lat = 0, slip = 0, yaw = 0;
  for (let i = 0; i < 6 / FIXED_DT; i++) {
    keys.update({ ...NO_KEYS, right: i * FIXED_DT < hold }, kmh, t.input, FIXED_DT);
    c.v = v;
    stepVehicle(c, { throttle: 0, brake: 0, steer: keys.steer, headYaw: 0, headPitch: 0 }, t.vehicle, FIXED_DT);
    lat = Math.max(lat, Math.abs(c.ay)); slip = Math.max(slip, Math.abs(Math.atan2(c.vy, Math.max(c.v, 0.1)))); yaw = Math.max(yaw, Math.abs(c.r));
  }
  return { peakLatAccel: lat, peakSlipDeg: (slip * 180) / Math.PI, peakYawDeg: (yaw * 180) / Math.PI, settles: Math.abs(c.r) < 0.01 && Math.abs(c.vy) < 0.05 };
}
