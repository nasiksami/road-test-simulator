/* What each sound should be doing, as numbers, worked out from the sim's state (R4). Pure arithmetic with no Web
   Audio in it, so it runs and is tested in Node; `gameAudio.ts` only copies these numbers onto audio nodes.
   Levels are 0 to 1 before the volume sliders. Frequencies are Hz. */

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const SPEED_OF_SOUND = 343;
export const CYLINDERS = 4;

export interface EngineSound {
  /** One engine cycle (two turns of the crank) per second: the pitch of the lowest partial. */
  cycleHz: number;
  /** Cylinder firings per second: the note the ear hears. */
  firingHz: number;
  /** Level of the tone, and of the breathy intake and exhaust noise on top of it. */
  tone: number;
  noise: number;
  /** Low-pass cutoff: an open throttle is brighter. */
  cutoffHz: number;
}

/** A four-stroke engine: each cylinder fires once every two turns. Level and brightness rise with rpm and, more,
    with load (the throttle after the engine's own lag); a torque cut in a gear change drops the load to nothing. */
export function engineSound(rpm: number, throttle: number, cutting: boolean): EngineSound {
  const load = cutting ? 0 : clamp01(throttle);
  const revs = clamp01((rpm - 700) / 5300);
  const cycleHz = Math.max(4, rpm / 120);
  return {
    cycleHz,
    firingHz: cycleHz * CYLINDERS,
    tone: 0.22 + 0.2 * revs + 0.5 * load * (0.55 + 0.45 * revs),
    noise: 0.03 + 0.1 * revs + 0.3 * load * revs,
    cutoffHz: 260 + 900 * revs + 2600 * load * (0.35 + 0.65 * revs),
  };
}

export type Surface = 'road' | 'offRoad';

export interface TyreSound {
  /** Rolling noise: level, and the centre of its band. Off the road it is louder, lower and rougher. */
  roll: number;
  rollHz: number;
  /** Squeal, 0 to 1, and its pitch. */
  squeal: number;
  squealHz: number;
}

/** Rolling noise grows with speed (barely there at walking pace, full by about 100 km/h). Squeal comes in as the
    tyres near the limit: from 80 % of the grip sideways, or from a locked-up stop; never below 12 km/h. */
export function tyreSound(speed: number, ax: number, ay: number, grip: number, surface: Surface): TyreSound {
  const v = Math.abs(speed), limit = Math.max(1, grip * 9.81);
  const used = Math.hypot(ay, Math.min(0, ax) * 0.9) / limit;
  const rollBase = Math.pow(clamp01(v / 28), 1.2);
  return {
    roll: surface === 'offRoad' ? Math.min(1, 0.25 * smooth(0.3, 3, v) + rollBase * 1.3) : rollBase,
    rollHz: surface === 'offRoad' ? 140 + v * 9 : 420 + v * 26,
    squeal: surface === 'offRoad' ? 0 : smooth(0.8, 1.02, used) * smooth(3.3, 6, v),
    squealHz: 880 + 220 * clamp01(v / 25) + 90 * clamp01(used - 0.8),
  };
}

/** Wind round the car: nothing in town traffic, clear from about 50 km/h, growing with the square of speed. */
export function windSound(speed: number): { level: number; hz: number } {
  const v = Math.abs(speed);
  return { level: clamp01(Math.pow(v / 33, 2)) * smooth(6, 14, v), hz: 300 + v * 22 };
}

export interface PassBy {
  /** Level of the other car's tyre and engine noise at the listener. */
  level: number;
  /** Pitch ratio from its motion toward (above 1) or away from (below 1) the listener. */
  doppler: number;
  /** Where it is from the listener: metres to the right, and ahead. */
  right: number;
  ahead: number;
  /** Its own speed, for the character of the noise. */
  speed: number;
}

export interface Mover { x: number; z: number; h: number; v: number }

/** How a moving car sounds from the listener's place. Louder when faster and nearer (inverse distance beyond 6 m,
    silent beyond `reach`); a car standing still idles faintly. Axes: x east, z south, heading 0 = north, clockwise. */
export function passBy(listener: Mover, car: Mover, reach = 70): PassBy {
  const dx = car.x - listener.x, dz = car.z - listener.z, dist = Math.hypot(dx, dz);
  const fx = Math.sin(listener.h), fz = -Math.cos(listener.h);
  const ux = dist > 1e-6 ? dx / dist : 0, uz = dist > 1e-6 ? dz / dist : 0;
  // Speed at which the two close on each other along the line between them.
  const cv = { x: Math.sin(car.h) * car.v, z: -Math.cos(car.h) * car.v }, lv = { x: fx * listener.v, z: fz * listener.v };
  const closing = -((cv.x - lv.x) * ux + (cv.z - lv.z) * uz);
  const source = 0.12 + 0.88 * Math.pow(clamp01(Math.abs(car.v) / 20), 1.3);
  return {
    level: source * (6 / Math.max(6, dist)) * (1 - smooth(reach * 0.6, reach, dist)),
    doppler: Math.max(0.7, Math.min(1.4, SPEED_OF_SOUND / (SPEED_OF_SOUND - Math.max(-60, Math.min(60, closing))))),
    right: dx * -fz + dz * fx,
    ahead: dx * fx + dz * fz,
    speed: Math.abs(car.v),
  };
}

/** Which cars get a voice: the `voices` loudest, keeping a car on the voice it already has so it never jumps from
    one to another. `held[i]` is the id on voice i (or -1). Returns the new id for each voice. */
export function assignVoices(held: readonly number[], cars: readonly { id: number; level: number }[], floor = 0.004): number[] {
  const want = cars.filter((c) => c.level > floor).sort((a, b) => b.level - a.level || a.id - b.id).slice(0, held.length).map((c) => c.id);
  const next = held.map((id) => (want.includes(id) ? id : -1));
  for (const id of want) {
    if (next.includes(id)) continue;
    next[next.indexOf(-1)] = id;
  }
  return next;
}

/** The hit of a collision: 0 at a touch, full from about 40 km/h. */
export const impactLevel = (speed: number): number => 0.25 + 0.75 * clamp01(Math.abs(speed) / 11);

/** Scraping along something solid, or with a wheel dragging on a curb: level by speed. */
export const scrapeLevel = (speed: number): number => smooth(0.2, 8, Math.abs(speed)) * 0.9 + (Math.abs(speed) > 0.2 ? 0.1 : 0);

export interface AmbienceMap {
  cell: number;
  /** Per cell: how built-up (0 to 1) and how much park (0 to 1). */
  city: Map<string, number>;
  park: Map<string, number>;
}

type Pt = readonly [number, number];

function polyArea(poly: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j]![0] * poly[i]![1] - poly[i]![0] * poly[j]![1];
  return Math.abs(a) / 2;
}

function pointIn(x: number, z: number, poly: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

/** Where the town is busy and where it is green, from the world's own data: the floor area of big buildings
    ("blocks": offices, shops, apartments) per cell, and the cells whose middle lies in a park. */
export function buildAmbienceMap(blocks: readonly (readonly Pt[])[], parks: readonly (readonly Pt[])[], cell = 80): AmbienceMap {
  const city = new Map<string, number>(), park = new Map<string, number>();
  for (const b of blocks) {
    if (b.length < 3) continue;
    const cx = b.reduce((n, p) => n + p[0], 0) / b.length, cz = b.reduce((n, p) => n + p[1], 0) / b.length;
    const k = `${Math.floor(cx / cell)},${Math.floor(cz / cell)}`;
    // A cell a quarter covered by big buildings is as built-up as it gets.
    city.set(k, Math.min(1, (city.get(k) ?? 0) + polyArea(b) / (cell * cell * 0.25)));
  }
  for (const p of parks) {
    if (p.length < 3) continue;
    const xs = p.map((q) => q[0]), zs = p.map((q) => q[1]);
    for (let i = Math.floor(Math.min(...xs) / cell); i <= Math.floor(Math.max(...xs) / cell); i++) {
      for (let j = Math.floor(Math.min(...zs) / cell); j <= Math.floor(Math.max(...zs) / cell); j++) {
        if (pointIn((i + 0.5) * cell, (j + 0.5) * cell, p)) park.set(`${i},${j}`, 1);
      }
    }
  }
  return { cell, city, park };
}

/** The two beds at a place: city hum and park quiet, each 0 to 1, blended smoothly between cell middles. A plain
    residential street has a little of the first and some of the second. */
export function ambienceAt(map: AmbienceMap, x: number, z: number): { city: number; park: number } {
  const gx = x / map.cell - 0.5, gz = z / map.cell - 0.5, i0 = Math.floor(gx), j0 = Math.floor(gz), tx = gx - i0, tz = gz - j0;
  const sample = (m: Map<string, number>): number => {
    // The cell and its neighbours, so one building does not switch the sound on at a line.
    let sum = 0;
    for (const [i, j, w] of [[i0, j0, (1 - tx) * (1 - tz)], [i0 + 1, j0, tx * (1 - tz)], [i0, j0 + 1, (1 - tx) * tz], [i0 + 1, j0 + 1, tx * tz]] as const) {
      let near = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) near += (m.get(`${i + a},${j + b}`) ?? 0) * (a === 0 && b === 0 ? 0.4 : 0.075);
      sum += near * w;
    }
    return clamp01(sum);
  };
  const city = sample(map.city), park = sample(map.park);
  return { city: lerp(0.18, 1, city) * (1 - 0.6 * park), park: lerp(0.3, 1, park) * (1 - 0.7 * city) };
}

/** A slider's 0 to 1 as a gain: square law, so the lower half of the slider is useful. */
export const sliderGain = (x: number): number => clamp01(x) * clamp01(x);
