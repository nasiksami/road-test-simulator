import type { P2 } from '../world/sight';
import { offsetLine, pointAt } from '../world/streetLaneGraph';
import { triangulate, type Marking, type Station, type StreetSurface } from '../world/streetSurface';
import type { StreetWorld } from '../world/streetWorld';
import { Builder, type AsphaltData, type Decal, type MeshData, type Vec3 } from './streetGeometry';

/* Meshes for the road surface of a street-and-junction world (R8 stage (c)): the shapes from
   world/streetSurface.ts turned into triangles, in square ground tiles so the renderer can leave out what is behind
   the camera. Pure: plain arrays, no Three.js, so the counts can be tested.

   Heights: the road is at 0. A curb rises `curbHeight`; the ground beside a road is level with the curb top, then
   falls to the open ground. Sidewalks, paths and back lanes lie on whatever ground is under them. */

export interface StreetTile {
  /** Tile column and row (east, south). */
  ix: number;
  iz: number;
  asphalt: AsphaltData;
  concrete: MeshData;
  grass: MeshData;
  decals: Decal[];
}

/** Asphalt that is not a lane (junctions, back lanes): no wheel tracks. */
const NO_WEAR: [number, number] = [99, 0];
/** Wear is measured from a made-up centre this far left of the lane's own centre, so the shader's "distance from the
    centre line minus the lane's offset" comes out as the distance from the lane centre, on either side of the road. */
const WEAR_BASE = 10;
/** Width of a backdrop street by class (m); others 9. */
const BACKDROP_WIDTH: Record<string, number> = { primary: 14, secondary: 13, tertiary: 12 };
/** Length of the ramp at a curb cut (m). */
const RAMP = 1.2;
/** Metres of line the worn-paint strip in the decal atlas stands for (as in streetGeometry.ts). */
const PAINT_STRIP = 12;
/** Sidewalks and back lanes sit this far above the ground under them. */
const LIFT = 0.015;

const len = (a: P2, b: P2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lineLength = (pts: P2[]): number => pts.reduce((s, p, i) => (i ? s + len(pts[i - 1]!, p) : 0), 0);
/** A line with a point at least every `step` metres. */
function resample(pts: P2[], step: number): P2[] {
  const out: P2[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, n = Math.max(1, Math.ceil(len(a, b) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** The lanes and edge strips across one cross-section: each from offset o0 to o1 (to the right of the centre line),
    worn round `centre`; `side` is 1 where "toward the curb" is to the right, -1 where it is to the left. */
function cells(s: Station, oneway: boolean): { o0: number; o1: number; centre: number; side: 1 | -1 }[] {
  const half = s.laneWidth / 2, clamp = (o: number): number => Math.max(-s.hw, Math.min(s.hw, o));
  const lanes = [...s.back.map((c) => ({ c, side: -1 as const })), ...s.fwd.map((c) => ({ c, side: 1 as const }))].sort((a, b) => a.c - b.c);
  if (!lanes.length) return [];
  const out = lanes.map((l) => ({ o0: clamp(l.c - half), o1: clamp(l.c + half), centre: l.c, side: l.side }));
  const first = lanes[0]!, last = lanes[lanes.length - 1]!;
  // The parking lane or gutter each side: worn as the edge of the nearest lane.
  out.unshift({ o0: -s.hw, o1: clamp(first.c - half), centre: first.c, side: -1 });
  out.push({ o0: clamp(last.c + half), o1: s.hw, centre: last.c, side: 1 });
  // On a one-way street the left-most lane's left side is an edge too, whichever way `side` says.
  if (oneway) out[1]!.side = 1;
  return out;
}

export function realStreetGeometry(world: StreetWorld, surface: StreetSurface): StreetTile[] {
  const plan = world.surfacePlan, T = plan.tile;
  const tiles = new Map<string, { ix: number; iz: number; asphalt: Builder; concrete: Builder; grass: Builder; decals: Decal[] }>();
  const tile = (p: P2) => {
    const ix = Math.floor(p[0] / T), iz = Math.floor(p[1] / T), k = `${ix},${iz}`;
    let t = tiles.get(k);
    if (!t) { t = { ix, iz, asphalt: new Builder(), concrete: new Builder(), grass: new Builder(), decals: [] }; tiles.set(k, t); }
    return t;
  };
  const v = (p: P2, y: number): Vec3 => [p[0], y, p[1]];

  // --- Streets: a strip of asphalt per lane, cross-section to cross-section.
  for (const road of surface.roads) {
    const st = road.stations;
    for (let i = 1; i < st.length; i++) {
      const a = st[i - 1]!, b = st[i]!, ca = cells(a, road.oneway), cb = cells(b, road.oneway);
      const at = (s: Station, o: number): P2 => { const f = (o + s.hw) / (2 * s.hw); return [s.l[0] + (s.r[0] - s.l[0]) * f, s.l[1] + (s.r[1] - s.l[1]) * f]; };
      const target = tile(a.p).asphalt;
      if (!ca.length || ca.length !== cb.length) { target.quad(v(a.l, 0), v(a.r, 0), v(b.r, 0), v(b.l, 0), undefined, [NO_WEAR, NO_WEAR, NO_WEAR, NO_WEAR]); continue; }
      ca.forEach((c, k) => {
        const d = cb[k]!;
        if (c.o1 - c.o0 < 0.02 && d.o1 - d.o0 < 0.02) return;
        const w = (cell: typeof c, o: number): [number, number] => [WEAR_BASE + cell.side * (o - cell.centre), WEAR_BASE];
        target.quad(v(at(a, c.o0), 0), v(at(a, c.o1), 0), v(at(b, d.o1), 0), v(at(b, d.o0), 0), undefined, [w(c, c.o0), w(c, c.o1), w(d, d.o1), w(d, d.o0)]);
      });
    }
  }

  // --- Junctions: the outline, cut into triangles.
  for (const j of surface.junctions) {
    for (const poly of [j.outline, ...j.patches]) {
      if (poly.length < 3) continue;
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length, cz = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      const target = tile([cx, cz]).asphalt, tri = triangulate(poly);
      for (let i = 0; i < tri.length; i += 3) target.polygon([v(poly[tri[i]!]!, 0), v(poly[tri[i + 1]!]!, 0), v(poly[tri[i + 2]!]!, 0)], undefined, [NO_WEAR, NO_WEAR, NO_WEAR]);
    }
  }

  // --- Curbs and the ground beside them. Each curb line has the road on its left, so "out" is to its right.
  const h = plan.curbHeight;
  for (const raw of surface.curbs) {
    const line = resample(raw, 6);
    const outer = offsetLine(line, line.map(() => 1));
    const profile = line.map((p, i) => {
      const n: P2 = [outer[i]![0] - p[0], outer[i]![1] - p[1]];
      const reach = surface.shoulderReach(p, n);
      const full = reach >= plan.shoulder + plan.shoulderSlope - 1e-6;
      const flat = full ? plan.shoulder : reach;
      const along = (t: number): P2 => [p[0] + n[0] * t, p[1] + n[1] * t];
      return { p, top: along(plan.curbTop), flat: along(Math.max(plan.curbTop, flat)), foot: along(full ? plan.shoulder + plan.shoulderSlope : Math.max(plan.curbTop, flat)), footY: full ? plan.groundY : h, n };
    });
    for (let i = 1; i < profile.length; i++) {
      const a = profile[i - 1]!, b = profile[i]!, t = tile(a.p);
      // The face toward the road, the top, the level ground behind, and the fall to the open ground.
      t.concrete.quad(v(a.p, 0), v(b.p, 0), v(b.p, h), v(a.p, h), [-a.n[0], 0, -a.n[1]]);
      t.concrete.quad(v(a.p, h), v(b.p, h), v(b.top, h), v(a.top, h));
      t.grass.quad(v(a.top, h), v(b.top, h), v(b.flat, h), v(a.flat, h));
      if (a.footY < h || b.footY < h) t.grass.quad(v(a.flat, h), v(b.flat, h), v(b.foot, b.footY), v(a.foot, a.footY));
    }
  }

  // --- Sidewalks, paths and back lanes: ribbons lying on the ground.
  // --- Curb cuts: asphalt that climbs from the road to the curb top over RAMP metres, then runs level to meet the
  //     back lane or driveway.
  for (const o of surface.openings) {
    const t = tile(o.a), out = (p: P2, d: number): P2 => [p[0] + o.n[0] * d, p[1] + o.n[1] * d];
    const wear: [[number, number], [number, number], [number, number], [number, number]] = [NO_WEAR, NO_WEAR, NO_WEAR, NO_WEAR];
    t.asphalt.quad(v(o.a, LIFT), v(o.b, LIFT), v(out(o.b, RAMP), h + LIFT * 1.5), v(out(o.a, RAMP), h + LIFT * 1.5), undefined, wear);
    t.asphalt.quad(v(out(o.a, RAMP), h + LIFT * 1.5), v(out(o.b, RAMP), h + LIFT * 1.5), v(out(o.b, RAMP + 3.5), h + LIFT * 1.5), v(out(o.a, RAMP + 3.5), h + LIFT * 1.5), undefined, wear);
  }

  const ribbon = (pts: P2[], width: number, pick: 'concrete' | 'asphalt', lift: number): void => {
    if (pts.length < 2 || lineLength(pts) < 0.2) return;
    const line = resample(pts, 3);
    const l = offsetLine(line, line.map(() => -width / 2)), r = offsetLine(line, line.map(() => width / 2));
    const y = line.map((p) => surface.groundHeight(p) + lift);
    // A drive stops short of the road: the curb cut's ramp carries it down.
    const on = line.map((p) => surface.inRoad(p, pick === 'asphalt' ? RAMP + 0.3 : 0));
    for (let i = 1; i < line.length; i++) {
      if (pick === 'asphalt' ? on[i - 1] || on[i] : on[i - 1] && on[i]) continue;   // never over the road
      const t = tile(line[i - 1]!);
      const corners: [Vec3, Vec3, Vec3, Vec3] = [v(l[i - 1]!, y[i - 1]!), v(r[i - 1]!, y[i - 1]!), v(r[i]!, y[i]!), v(l[i]!, y[i]!)];
      if (pick === 'asphalt') t.asphalt.quad(...corners, undefined, [NO_WEAR, NO_WEAR, NO_WEAR, NO_WEAR]);
      else t.concrete.quad(...corners);
    }
  };
  for (const lane of surface.backLanes) ribbon(lane, plan.backLaneWidth, 'asphalt', LIFT);
  // Streets outside the driveable core (the backdrop): flat asphalt, no curbs, lanes or paint.
  for (const road of world.backdropRoads) ribbon(road.line.map((p): P2 => [p[0], p[1]]), BACKDROP_WIDTH[road.cls] ?? 9, 'asphalt', LIFT);
  for (const w of surface.walks) ribbon(w.pts, w.width, 'concrete', LIFT * 2);

  // --- Painted lines.
  let seed = 12345;
  const rand = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const paint = (m: Marking, a: P2, b: P2): void => {
    const L = len(a, b);
    if (L < 0.05) return;
    const d: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: P2 = [-d[1] * (m.width / 2), d[0] * (m.width / 2)];
    // Long lines in pieces no longer than the worn-paint strip, each taking its own slice of it.
    const pieces = Math.max(1, Math.ceil(L / PAINT_STRIP));
    for (let k = 0; k < pieces; k++) {
      const p: P2 = [a[0] + (d[0] * L * k) / pieces, a[1] + (d[1] * L * k) / pieces], q: P2 = [a[0] + (d[0] * L * (k + 1)) / pieces, a[1] + (d[1] * L * (k + 1)) / pieces];
      const share = Math.min(1, L / pieces / PAINT_STRIP), s0 = rand() * (1 - share);
      tile(p).decals.push({
        kind: m.kind === 'stop' ? 'stopLine' : m.kind === 'crosswalk' ? 'crosswalk' : 'centreLine',
        region: m.colour,
        corners: [v([p[0] - n[0], p[1] - n[1]], 0), v([p[0] + n[0], p[1] + n[1]], 0), v([q[0] + n[0], q[1] + n[1]], 0), v([q[0] - n[0], q[1] - n[1]], 0)],
        span: [s0, s0 + share],
      });
    }
  };
  for (const m of surface.markings) {
    if (!m.dashed) { for (let i = 1; i < m.pts.length; i++) paint(m, m.pts[i - 1]!, m.pts[i]!); continue; }
    const L = lineLength(m.pts);
    for (let s = plan.gap / 2; s + plan.dash <= L; s += plan.dash + plan.gap) paint(m, pointAt(m.pts, s).p, pointAt(m.pts, s + plan.dash).p);
  }

  return [...tiles.values()].sort((a, b) => a.iz - b.iz || a.ix - b.ix).map((t) => ({
    ix: t.ix, iz: t.iz,
    asphalt: { ...t.asphalt.mesh(), wear: t.asphalt.wear },
    concrete: t.concrete.mesh(),
    grass: t.grass.mesh(),
    decals: t.decals,
  }));
}

/** Triangles in a set of tiles, by material (decals: two per quad). */
export function tileTriangles(tiles: StreetTile[]): { asphalt: number; concrete: number; grass: number; decals: number; total: number } {
  const count = { asphalt: 0, concrete: 0, grass: 0, decals: 0, total: 0 };
  for (const t of tiles) {
    count.asphalt += t.asphalt.indices.length / 3;
    count.concrete += t.concrete.indices.length / 3;
    count.grass += t.grass.indices.length / 3;
    count.decals += t.decals.length * 2;
  }
  count.total = count.asphalt + count.concrete + count.grass + count.decals;
  return count;
}
