import type { Rect, World } from './types';

/* Lines of sight and clear-vision triangles that trees, poles and other furniture must keep out of.
   Pure: used by the tree layout (render) and the furniture layout (world). */

export type P2 = [number, number];

/** A straight line of sight on the ground plan. */
export interface SightLine {
  a: P2;
  b: P2;
  label: string;
  /** Trunks and posts must keep off it too (signs); otherwise only things below eye level (cross traffic). */
  trunks: boolean;
}

export function distToSegment(x: number, z: number, [ax, az]: P2, [bx, bz]: P2): number {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - (ax + t * dx), z - (az + t * dz));
}

export function distToRect(x: number, z: number, r: Rect): number {
  const dx = Math.max(r.x0 - x, 0, x - r.x1), dz = Math.max(r.z0 - z, 0, z - r.z1);
  return Math.hypot(dx, dz);
}

/** The lines of sight to keep clear: from each stop line along the cross road both ways, and from each sign's
    approach lane to the sign. (The four-way layout: signs stand beside the north-south road.) No-parking signs face
    the road along the curb and are read by people parking, so they have no approach line. */
export function sightLines(world: World): SightLine[] {
  const s = world.treePlan.sight, lane = world.road.laneOffset;
  const lines: SightLine[] = [];
  for (const sign of world.signs) {
    if (sign.kind === 'noParking') continue;
    // A sign facing south is read by northbound drivers, who come from +z in the lane at +laneOffset.
    const dir = sign.faceSouth ? 1 : -1;
    const eyeX = dir * lane;
    for (let d = s.signRange[0]; d <= s.signRange[1] + 1e-9; d += 5) {
      lines.push({ a: [eyeX, sign.z + dir * d], b: [sign.x, sign.z], label: `${sign.kind} sign at z ${sign.z} from ${d} m`, trunks: true });
    }
    if (sign.kind !== 'stop') continue;
    // The stop line is just in front of the sign; the driver's eye sits `eyeBack` behind it.
    const eye: P2 = [eyeX, sign.z - dir * 0.6 + dir * s.eyeBack];
    for (let d = 10; d <= s.crossRange + 1e-9; d += 5) {
      for (const side of [-1, 1]) for (const l of [-lane, lane]) lines.push({ a: eye, b: [side * d, l], label: `cross traffic from the stop at z ${sign.z}, ${side * d} m`, trunks: false });
    }
  }
  return lines;
}

/** Inside a corner's clear-vision triangle (a disc of radius r touching it counts). */
export function inCornerTriangle(world: World, x: number, z: number, r: number): boolean {
  const H = world.road.halfWidth, L = world.treePlan.cornerLeg;
  const u = Math.abs(x) - H, v = Math.abs(z) - H;
  return u > -r && v > -r && u + v < L + r * Math.SQRT2;
}

/** The first sign line (one trunks must keep off) a post of radius `r` at x, z is within `clear` of, or null. */
export function blocksSignLine(lines: SightLine[], x: number, z: number, r: number, clear: number): SightLine | null {
  for (const line of lines) if (line.trunks && distToSegment(x, z, line.a, line.b) < r + clear) return line;
  return null;
}
