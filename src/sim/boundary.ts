/* The edge of the test area (map polish pack A1). The world gives one closed line round the built streets; the
   player's car may not cross it. Pure arithmetic on that line, so it is the same in Node and in the browser.

   The line is long (about 200 corners) and is asked about every tick, so the area is cut into square cells once:
   a cell well inside or well outside answers at once, and only a cell near the line looks at the line itself. */

type P2 = readonly [number, number];

const CELL = 32;
/** How far from the line a distance is still worked out (m): further in, the answer is "far". */
const REACH = 96;
const FAR_IN = 1, FAR_OUT = 2, NEAR = 3;

export interface Boundary {
  poly: readonly P2[];
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  /** One of FAR_IN, FAR_OUT, NEAR per cell. */
  kind: Uint8Array;
}

function segmentDistance(px: number, pz: number, a: P2, b: P2): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2)) : 0;
  return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t);
}

function insidePoly(px: number, pz: number, poly: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a[1] > pz) !== (b[1] > pz) && px < ((b[0] - a[0]) * (pz - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function lineDistance(px: number, pz: number, poly: readonly P2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segmentDistance(px, pz, poly[i]!, poly[(i + 1) % poly.length]!));
  return d;
}

export function makeBoundary(poly: readonly P2[]): Boundary {
  if (poly.length < 3) throw new Error('boundary: the line needs three corners');
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  const x0 = Math.floor(Math.min(...xs) / CELL) * CELL - CELL, z0 = Math.floor(Math.min(...zs) / CELL) * CELL - CELL;
  const nx = Math.ceil((Math.max(...xs) - x0) / CELL) + 1, nz = Math.ceil((Math.max(...zs) - z0) / CELL) + 1;
  const kind = new Uint8Array(nx * nz);
  const half = (CELL * Math.SQRT2) / 2;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const cx = x0 + (i + 0.5) * CELL, cz = z0 + (j + 0.5) * CELL;
      kind[i * nz + j] = lineDistance(cx, cz, poly) <= half + REACH ? NEAR : insidePoly(cx, cz, poly) ? FAR_IN : FAR_OUT;
    }
  }
  return { poly, x0, z0, nx, nz, kind };
}

function cellKind(b: Boundary, x: number, z: number): number {
  const i = Math.floor((x - b.x0) / CELL), j = Math.floor((z - b.z0) / CELL);
  return i < 0 || j < 0 || i >= b.nx || j >= b.nz ? FAR_OUT : b.kind[i * b.nz + j]!;
}

/** Is the point beyond the line? */
export function outsideBoundary(b: Boundary, x: number, z: number): boolean {
  const k = cellKind(b, x, z);
  return k === FAR_OUT || (k === NEAR && !insidePoly(x, z, b.poly));
}

/** Metres from a point inside the area to the line: exact up to REACH, `Infinity` further in, 0 outside. */
export function boundaryDistance(b: Boundary, x: number, z: number): number {
  const k = cellKind(b, x, z);
  if (k === FAR_IN) return Infinity;
  if (k === FAR_OUT || !insidePoly(x, z, b.poly)) return 0;
  const d = lineDistance(x, z, b.poly);
  return d > REACH ? Infinity : d;
}
