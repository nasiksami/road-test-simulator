import { record } from '../rules/scoring';
import type { RuleId } from '../rules/types';
import { rectanglesOverlap } from '../world/parking';
import { outsideBoundary } from './boundary';
import { aiObb, obbOverlap, type Obb } from './traffic';
import type { SimState } from './types';

/* Solid things (fix pack after R8 stage (e)): buildings, poles, signs, tree trunks, fences, parked cars and traffic
   stop the player's car. Curbs are not here: they stay mountable (src/sim/curb.ts).

   A solid is a circle (a pole, a trunk) or a polygon (a building's footprint, a fence panel, a parked car). They are
   kept in a grid of cells so that a tick looks at the few near the car. Everything is plain arithmetic on the world's
   data: deterministic, and the same in Node and in the browser.

   Hitting one: the car is put back to where it last stood clear, as near the thing as a few centimetres, and stops
   dead. It does not bounce and it does not slide along. It may back away or steer off: a move is refused only if it
   makes a contact that was not there before. The contact is marked once under the rule pack's collision rule. */

/** `barrier`: a road-closed barrier at the edge of the map. Solid, but touching it is not a collision to mark. */
export type SolidKind = 'building' | 'pole' | 'sign' | 'tree' | 'fence' | 'parked' | 'barrier';
type P2 = [number, number];

export interface Solid {
  kind: SolidKind;
  /** A circle: centre and radius. */
  x: number; z: number; r: number;
  /** A polygon instead (corners in order, not closed); `x, z, r` are then the circle round it. */
  poly?: P2[];
}

export interface SolidIndex { cell: number; cells: Map<number, Solid[]>; count: number }

const CELL = 16;
const key = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768);

export const circleSolid = (kind: SolidKind, x: number, z: number, r: number): Solid => ({ kind, x, z, r });

export function polygonSolid(kind: SolidKind, poly: P2[]): Solid {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  x /= poly.length; z /= poly.length;
  return { kind, x, z, r: Math.max(...poly.map((p) => Math.hypot(p[0] - x, p[1] - z))), poly };
}

/** A rectangle given as a car is: centre, heading (0 = north, clockwise), length along it and width across. */
export function boxSolid(kind: SolidKind, x: number, z: number, heading: number, length: number, width: number): Solid {
  const fx = Math.sin(heading), fz = -Math.cos(heading), rx = -fz, rz = fx;
  const hl = length / 2, hw = width / 2;
  return polygonSolid(kind, [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]): P2 => [x + fx * hl * a! + rx * hw * b!, z + fz * hl * a! + rz * hw * b!]));
}

export function indexSolids(list: readonly Solid[]): SolidIndex {
  const cells = new Map<number, Solid[]>();
  for (const s of list) {
    for (let i = Math.floor((s.x - s.r) / CELL); i <= Math.floor((s.x + s.r) / CELL); i++) {
      for (let j = Math.floor((s.z - s.r) / CELL); j <= Math.floor((s.z + s.r) / CELL); j++) {
        const k = key(i, j);
        const c = cells.get(k);
        if (c) c.push(s); else cells.set(k, [s]);
      }
    }
  }
  return { cell: CELL, cells, count: list.length };
}

function corners(o: Obb): P2[] {
  const fx = Math.sin(o.h), fz = -Math.cos(o.h), rx = -fz, rz = fx;
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]): P2 => [o.x + fx * o.hl * a! + rx * o.hw * b!, o.z + fz * o.hl * a! + rz * o.hw * b!]);
}

function pointInObb(px: number, pz: number, o: Obb): boolean {
  const fx = Math.sin(o.h), fz = -Math.cos(o.h), dx = px - o.x, dz = pz - o.z;
  return Math.abs(dx * fx + dz * fz) <= o.hl && Math.abs(dx * -fz + dz * fx) <= o.hw;
}

function pointObb(px: number, pz: number, o: Obb): number {
  const fx = Math.sin(o.h), fz = -Math.cos(o.h), dx = px - o.x, dz = pz - o.z;
  return Math.hypot(Math.max(0, Math.abs(dx * fx + dz * fz) - o.hl), Math.max(0, Math.abs(dx * -fz + dz * fx) - o.hw));
}

function pointInPoly(px: number, pz: number, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a[1] > pz) !== (b[1] > pz) && px < ((b[0] - a[0]) * (pz - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function segmentsCross(a: P2, b: P2, c: P2, d: P2): boolean {
  const o = (p: P2, q: P2, r: P2): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** True if the box touches the solid. */
export function touches(o: Obb, s: Solid): boolean {
  const reach = Math.hypot(o.hl, o.hw) + s.r;
  if (Math.abs(s.x - o.x) > reach || Math.abs(s.z - o.z) > reach) return false;
  if (!s.poly) return pointObb(s.x, s.z, o) <= s.r;
  const box = corners(o), poly = s.poly;
  if (pointInPoly(o.x, o.z, poly) || poly.some((p) => pointInObb(p[0], p[1], o))) return true;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < poly.length; j++) if (segmentsCross(box[i]!, box[(i + 1) % 4]!, poly[j]!, poly[(j + 1) % poly.length]!)) return true;
  }
  return false;
}

/** The first solid of the index the box touches, or null. */
export function solidAt(index: SolidIndex, o: Obb): Solid | null {
  const reach = Math.hypot(o.hl, o.hw);
  for (let i = Math.floor((o.x - reach) / index.cell); i <= Math.floor((o.x + reach) / index.cell); i++) {
    for (let j = Math.floor((o.z - reach) / index.cell); j <= Math.floor((o.z + reach) / index.cell); j++) {
      const cell = index.cells.get(key(i, j));
      if (!cell) continue;
      for (const s of cell) if (touches(o, s)) return s;
    }
  }
  return null;
}

const RULE: Partial<Record<SolidKind | 'vehicle' | 'boundary', RuleId>> = {
  building: 'collision.object', pole: 'collision.object', sign: 'collision.object', tree: 'collision.object', fence: 'collision.object',
  parked: 'collision.parked', vehicle: 'collision.vehicle',
};
/** A contact is one contact until the car has been clear of everything for this long (s). */
const CONTACT_OVER = 1.0;
/** Nearer than this (m) to something, the car has not left it. */
const STILL_AT_IT = 0.3;
/** Halvings of the tick's move when looking for the last clear place: 5 puts the car within 3 % of the move. */
const REFINE = 5;

interface Pose { x: number; z: number; h: number }

/** What the player's car would touch standing at `p`: a fixed solid, a parked car, a traffic car; or null. */
function contactAt(s: SimState, p: Pose, margin = 0): SolidKind | 'vehicle' | 'boundary' | null {
  const o: Obb = { x: p.x, z: p.z, h: p.h, hl: s.world.vehicle.length / 2 + margin, hw: s.world.vehicle.width / 2 + margin };
  // The edge of the test area: no corner of the car may be beyond it. It is a wall nobody sees, so it is checked
  // last of the fixed things: a barrier standing in front of it is what the car is said to have met.
  if (s.solids) {
    const hit = solidAt(s.solids, o);
    if (hit) return hit.kind;
  }
  if (s.boundary && margin === 0 && corners(o).some((q) => outsideBoundary(s.boundary!, q[0], q[1]))) return 'boundary';
  const me = { x: p.x, z: p.z, heading: p.h, length: s.world.vehicle.length + margin * 2, width: s.world.vehicle.width + margin * 2 };
  for (const c of s.parked) {
    if (Math.abs(c.x - p.x) < 6 && Math.abs(c.z - p.z) < 6 && rectanglesOverlap(me, c)) return 'parked';
  }
  for (const c of s.ai) {
    if (Math.abs(c.x - p.x) < 8 && Math.abs(c.z - p.z) < 8 && obbOverlap(o, aiObb(c))) return c.mode === 'drive' ? 'vehicle' : 'parked';
  }
  return null;
}

/** Yaw toward the line of a scrape, rad/s: the car straightens along what it slides on. */
const SCRAPE_YAW = 0.7;
const SCRAPE_STEP_DEG = 5;

/** After the car has moved this tick from `before`: if the move ran it into something solid, either slide it along
    the thing (a shallow touch: the travel turned by less than `scrapeMaxDeg` is clear) at a reduced speed, or put
    it back to the last clear place on the way and stop it. Either way the collision is marked, once per contact. */
export function stopAtSolids(s: SimState, before: Pose, dt: number): void {
  const c = s.car;
  const hit = c.x === before.x && c.z === before.z && c.h === before.h ? null : contactAt(s, c);
  // Already touching before the move (a car drove up against it, or it was put down there): let it get away.
  s.scrapeV = 0;
  if (!hit || contactAt(s, before)) {
    // The contact is over once the car has been well clear of everything for a second: a car sliding along a wall
    // a hand's width off it is still at the same contact.
    if (s.contactT > 0 && !contactAt(s, c, STILL_AT_IT)) s.contactT = Math.max(0, s.contactT - dt);
    return;
  }
  const speed = Math.hypot(c.v, c.vy);
  // The edge of the map and its barriers stop the car but are not a collision to mark; the unseen wall is silent too.
  const rule = RULE[hit];
  if (s.contactT <= 0) { if (rule) record(s, rule); if (hit !== 'boundary') { s.hitN++; s.hitV = speed; } }
  s.contactT = CONTACT_OVER;
  const dh = Math.atan2(Math.sin(c.h - before.h), Math.cos(c.h - before.h));
  const at = (f: number): Pose => ({ x: before.x + (c.x - before.x) * f, z: before.z + (c.z - before.z) * f, h: before.h + dh * f });
  let clear = 0, step = 0.5;
  for (let i = 0; i < REFINE; i++, step /= 2) if (!contactAt(s, at(clear + step))) clear += step;
  const p = at(clear);
  // A shallow touch: from the last clear place, the same move turned a little to one side is clear. The smallest
  // turn wins.
  const mx = c.x - before.x, mz = c.z - before.z, moved = Math.hypot(mx, mz);
  const maxDeg = s.tuning.vehicle.scrapeMaxDeg;
  if (moved > 1e-6) {
    for (let deg = SCRAPE_STEP_DEG; deg <= maxDeg + 1e-9; deg += SCRAPE_STEP_DEG) {
      for (const side of [1, -1]) {
        const a = (side * deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
        // The part of the move that lies along the new line.
        const x = p.x + (mx * cos - mz * sin) * cos, z = p.z + (mx * sin + mz * cos) * cos;
        if (contactAt(s, { x, z, h: p.h })) continue;
        // Straighten along it if there is room to; otherwise keep the heading.
        const yaw = side * Math.min(Math.abs(a), SCRAPE_YAW * dt);
        const h = contactAt(s, { x, z, h: p.h + yaw }) ? p.h : p.h + yaw;
        const after = Math.max(0, speed * cos - s.tuning.vehicle.scrapeDecel * dt);
        // The speed that is left, along the new line, in the car's own axes.
        const tx = (mx * cos - mz * sin) / moved, tz = (mx * sin + mz * cos) / moved;
        const fx = Math.sin(h), fz = -Math.cos(h);
        c.x = x; c.z = z; c.h = h;
        c.v = after * (tx * fx + tz * fz); c.vy = after * (tx * -fz + tz * fx); c.r = 0;
        s.scrapeV = hit === 'boundary' ? 0 : after;
        return;
      }
    }
  }
  c.x = p.x; c.z = p.z; c.h = p.h;
  c.v = 0; c.vy = 0; c.r = 0; c.ax = 0; c.ay = 0;
}
