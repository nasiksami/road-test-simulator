import type { StreetSurface } from './streetSurface';
import type { StreetWorld } from './streetWorld';

/* Street names on the real map (map polish pack A1): the short form drivers read ("2nd Ave N"), which street a point
   is on, where the name signs stand at each intersection, and where the minimap writes the names of the larger
   streets. Pure: no Three.js, no DOM. The names are OpenStreetMap's. */

type P2 = [number, number];

const WORDS: Record<string, string> = {
  Avenue: 'Ave', Street: 'St', Crescent: 'Cres', Drive: 'Dr', Road: 'Rd', Place: 'Pl', Boulevard: 'Blvd', Lane: 'Ln', Court: 'Crt', Terrace: 'Terr', Highway: 'Hwy',
  North: 'N', South: 'S', East: 'E', West: 'W',
};

/** "2nd Avenue North" as a sign has it: "2nd Ave N". A street the map has no name for gives ''. The first word is
    never shortened ("North Park" stays). */
export function shortStreetName(name: string): string {
  if (!name || name.startsWith('(')) return '';
  return name.split(' ').map((w, i) => (i > 0 && WORDS[w] ? WORDS[w] : w)).join(' ');
}

/** Colours of the name blades. Saskatoon's are white lettering on blue; no crest or logo is drawn. */
export const NAME_SIGN = { blade: '#1d4f9e', text: '#ffffff', post: '#9ea4a7', height: 2.75, bladeHeight: 0.26, bladeLength: 1.2, gap: 0.04 } as const;

export interface NameIndex {
  /** Short name of the street whose asphalt the point is on, '' if that street has none, null when the point is
      not on a street (in an intersection, in a back lane, on the grass). */
  at(x: number, z: number): string | null;
}

const CELL = 48;

export function streetNameIndex(world: StreetWorld, surface: StreetSurface): NameIndex {
  const names = new Map(world.streets.map((s) => [s.id, shortStreetName(s.name)]));
  const cells = new Map<string, { a: P2; b: P2; hwA: number; hwB: number; name: string }[]>();
  for (const strip of surface.roads) {
    const name = names.get(strip.street) ?? '';
    for (let i = 1; i < strip.stations.length; i++) {
      const s0 = strip.stations[i - 1]!, s1 = strip.stations[i]!;
      const seg = { a: s0.p, b: s1.p, hwA: s0.hw, hwB: s1.hw, name };
      const pad = Math.max(s0.hw, s1.hw);
      for (let cx = Math.floor((Math.min(s0.p[0], s1.p[0]) - pad) / CELL); cx <= Math.floor((Math.max(s0.p[0], s1.p[0]) + pad) / CELL); cx++) {
        for (let cz = Math.floor((Math.min(s0.p[1], s1.p[1]) - pad) / CELL); cz <= Math.floor((Math.max(s0.p[1], s1.p[1]) + pad) / CELL); cz++) {
          const k = `${cx},${cz}`, list = cells.get(k);
          if (list) list.push(seg); else cells.set(k, [seg]);
        }
      }
    }
  }
  return {
    at(x, z) {
      let best: string | null = null, bd = Infinity;
      for (const seg of cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
        const dx = seg.b[0] - seg.a[0], dz = seg.b[1] - seg.a[1], len2 = dx * dx + dz * dz;
        const t = len2 > 0 ? ((x - seg.a[0]) * dx + (z - seg.a[1]) * dz) / len2 : 0;
        if (t < 0 || t > 1) continue;
        const d = Math.hypot(x - seg.a[0] - dx * t, z - seg.a[1] - dz * t);
        if (d <= seg.hwA + (seg.hwB - seg.hwA) * t && d < bd) { bd = d; best = seg.name; }
      }
      return best;
    },
  };
}

export interface NameSign {
  x: number;
  z: number;
  junction: string;
  /** One blade per street: its short name and the bearing (radians, 0 = north, clockwise) the blade runs along. */
  blades: { name: string; along: number }[];
}

const RAD = Math.PI / 180;
const turnBetween = (a: number, b: number): number => ((b - a + 360) % 360);

/** A post with crossed name blades at the corners of every intersection of two named streets: one corner where three
    roads meet, two opposite corners where four or more do. A post stands on the boulevard, `setback` m behind the
    curb, on the line that halves the corner. */
export function streetNameSigns(world: StreetWorld, surface: StreetSurface, setback = 1.5): NameSign[] {
  const out: NameSign[] = [];
  const clear = (p: P2): boolean => !surface.inRoad(p, 0.6) && !surface.drivable(p);
  for (const j of world.junctions) {
    if (j.control === 'none') continue;
    // One arm per road: the two sides of a divided road arrive within a few degrees of each other.
    const arms: { bearing: number; name: string }[] = [];
    for (const a of [...j.arms].sort((p, q) => p.bearing - q.bearing)) {
      const name = shortStreetName(a.name);
      const same = arms.find((b) => b.name === name && Math.min(turnBetween(a.bearing, b.bearing), turnBetween(b.bearing, a.bearing)) < 25);
      if (!same) arms.push({ bearing: a.bearing, name });
    }
    if (new Set(arms.map((a) => a.name).filter(Boolean)).size < 2) continue;
    // Corners: between each arm and the next one clockwise, where the two carry different names.
    const corners: { p: P2; mid: number; blades: NameSign['blades'] }[] = [];
    arms.forEach((a, i) => {
      const b = arms[(i + 1) % arms.length]!;
      const gap = turnBetween(a.bearing, b.bearing);
      if (!a.name || !b.name || a.name === b.name || gap < 40 || gap > 200) return;
      const mid = (a.bearing + gap / 2) % 360, dx = Math.sin(mid * RAD), dz = -Math.cos(mid * RAD);
      for (let r = 3; r <= 70; r += 0.5) {
        const edge: P2 = [j.x + dx * r, j.z + dz * r];
        if (!clear(edge)) continue;
        const p: P2 = [edge[0] + dx * setback, edge[1] + dz * setback];
        if (clear(p)) corners.push({ p, mid, blades: [{ name: a.name, along: a.bearing * RAD }, { name: b.name, along: b.bearing * RAD }] });
        break;
      }
    });
    if (!corners.length) continue;
    // The corner nearest north-east first (the same choice everywhere), then the one most nearly opposite it.
    const off = (deg: number, from: number): number => Math.min(turnBetween(deg, from), turnBetween(from, deg));
    const first = corners.reduce((best, c) => (off(c.mid, 45) < off(best.mid, 45) ? c : best));
    const picked = [first];
    if (j.legs >= 4 && corners.length > 1) {
      const second = corners.filter((c) => c !== first).reduce((best, c) => (off(c.mid, first.mid) > off(best.mid, first.mid) ? c : best));
      if (off(second.mid, first.mid) >= 120) picked.push(second);
    }
    for (const c of picked) out.push({ x: c.p[0], z: c.p[1], junction: j.id, blades: c.blades });
  }
  return out;
}

/** Where the minimap writes street names: along the larger streets (not the residential ones), one label about every
    `spacing` metres of each name, so one is always near. */
export function streetNameLabels(world: StreetWorld, spacing = 260): { name: string; x: number; z: number }[] {
  const out: { name: string; x: number; z: number }[] = [];
  const major = (cls: string): boolean => cls === 'primary' || cls === 'secondary' || cls === 'tertiary';
  const carried = new Map<string, number>();
  for (const s of world.streets) {
    const name = shortStreetName(s.name);
    if (!name || !major(s.cls)) continue;
    // A divided road is two streets of one name side by side: both feed the same count, so it is labelled once.
    let m = carried.get(name) ?? spacing / 2;
    for (let i = 1; i < s.line.length; i++) {
      const a = s.line[i - 1]!, b = s.line[i]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; m < len; m += spacing) {
        const p = { name, x: a[0] + ((b[0] - a[0]) * m) / len, z: a[1] + ((b[1] - a[1]) * m) / len };
        if (!out.some((o) => o.name === name && Math.hypot(o.x - p.x, o.z - p.z) < spacing * 0.6)) out.push(p);
      }
      m -= len;
    }
    carried.set(name, m);
  }
  return out;
}
