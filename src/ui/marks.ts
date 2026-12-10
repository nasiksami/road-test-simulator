/* "Mark this spot" (map polish pack A1): while driving, M pauses, asks for a short note and saves where the car is,
   which way it faces, the camera and the note. The list is kept in this browser, shown in the F1 panel to copy, and
   in dev mode (`npm run dev`) also written to artifacts/marks.json. The arithmetic and the text are here, apart
   from the page, so they can be tested. */

export interface Mark {
  n: number;
  /** 'saskatoon' or 'practice'. */
  world: string;
  x: number;
  z: number;
  /** Degrees, 0 = north, clockwise, -180 to 180. */
  headingDeg: number;
  kmh: number;
  camera: string;
  street: string;
  seed: number;
  /** Seconds into the drive. */
  t: number;
  note: string;
  /** When it was made (ISO, to the minute). */
  when: string;
}

const KEY = 'rts.marks.v1';
const r1 = (v: number): number => Math.round(v * 10) / 10;

export function makeMark(n: number, world: string, car: { x: number; z: number; h: number; v: number }, camera: string, street: string, seed: number, t: number, note: string, when: string): Mark {
  const deg = (car.h * 180) / Math.PI;
  return { n, world, x: r1(car.x), z: r1(car.z), headingDeg: Math.round(((deg + 540) % 360) - 180), kmh: Math.round(Math.abs(car.v) * 3.6), camera, street, seed, t: r1(t), note: note.trim().replace(/\s+/g, ' ').slice(0, 200), when };
}

/** One mark as one line of text: readable, and enough to put the car back there. `link` opens the game with the
    car in the same place (a frozen view, for a screenshot). */
export function formatMark(m: Mark): string {
  const link = m.world === 'saskatoon' ? `?shot=101&player=${m.x},${m.z},${m.headingDeg}${m.camera === 'cockpit' ? '' : `&view=${m.camera}`}` : '';
  return `#${m.n} [${m.world}] x=${m.x} z=${m.z} heading=${m.headingDeg} ${m.kmh} km/h, ${m.camera}${m.street ? `, on ${m.street}` : ''}, seed ${m.seed}, t=${m.t}s${link ? `, ${link}` : ''} :: ${m.note || '(no note)'}`;
}

export function formatMarks(marks: readonly Mark[]): string {
  return marks.map(formatMark).join('\n');
}

export function loadMarks(): Mark[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(saved) ? (saved as Mark[]) : [];
  } catch {
    return [];
  }
}

/** Keep the list in this browser and, in dev mode, hand it to the dev server to write to artifacts/marks.json. */
export function saveMarks(marks: readonly Mark[]): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(marks)); } catch { /* storage is a convenience */ }
  if (import.meta.env.DEV) void fetch('/__marks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(marks, null, 1) }).catch(() => { /* the file is a convenience too */ });
}
