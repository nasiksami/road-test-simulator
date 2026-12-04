import { beforeAll, describe, expect, it } from 'vitest';
import { buildStreetGeometry, type MeshData, type StreetGeometry } from '../src/render/streetGeometry';
import { phase0World as W } from '../src/world';
import { propertyOffset } from '../src/world/curbs';

/* R5 stage (a): the road mesh generator. It reads only the world JSON. These tests look straight down at the
   generated surfaces the way a player would see them: at every point there must be exactly one surface (two at the
   same spot would flicker), of the right kind, at the right height. */

const H = W.road.halfWidth;
const C = W.road.curb;
const P = H + propertyOffset(W);
const SIDEWALK_MID = H + C.top + W.road.boulevard + W.road.sidewalk / 2;

type Surface = 'asphalt' | 'concrete' | 'grass';
interface Hit { surface: Surface; y: number }

/** Upward-facing triangles of one mesh, binned on a 4 m grid so a point lookup is quick. */
class TopIndex {
  private bins = new Map<string, number[]>();
  constructor(private readonly mesh: MeshData) {
    const p = mesh.positions, idx = mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3;
      // Normal from the winding: only faces whose front is up count, as only those can be seen from above.
      const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
      const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
      const ny = uz * vx - ux * vz;
      const len = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
      if (len < 1e-9 || ny / len < 0.5) continue;
      const x0 = Math.min(p[a]!, p[b]!, p[c]!), x1 = Math.max(p[a]!, p[b]!, p[c]!);
      const z0 = Math.min(p[a + 2]!, p[b + 2]!, p[c + 2]!), z1 = Math.max(p[a + 2]!, p[b + 2]!, p[c + 2]!);
      for (let i = Math.floor(x0 / 4); i <= Math.floor(x1 / 4); i++) {
        for (let j = Math.floor(z0 / 4); j <= Math.floor(z1 / 4); j++) {
          const key = `${i},${j}`;
          const list = this.bins.get(key) ?? [];
          list.push(t);
          this.bins.set(key, list);
        }
      }
    }
  }

  /** Heights of every upward-facing triangle over the point. */
  heights(x: number, z: number): number[] {
    const p = this.mesh.positions, idx = this.mesh.indices;
    const out: number[] = [];
    for (const t of this.bins.get(`${Math.floor(x / 4)},${Math.floor(z / 4)}`) ?? []) {
      const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3;
      const ax = p[a]!, az = p[a + 2]!, bx = p[b]!, bz = p[b + 2]!, cx = p[c]!, cz = p[c + 2]!;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-12) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      out.push(l1 * p[a + 1]! + l2 * p[b + 1]! + l3 * p[c + 1]!);
    }
    return out;
  }
}

let street: StreetGeometry;
let index: Record<Surface, TopIndex>;
/** Every surface over a point. Two triangles of the same surface at the same height (a point on an edge they share)
    count once: they cannot flicker against each other. */
const hits = (x: number, z: number): Hit[] => {
  const all = (Object.keys(index) as Surface[]).flatMap((surface) => index[surface].heights(x, z).map((y) => ({ surface, y })));
  return all.filter((h, i) => all.findIndex((o) => o.surface === h.surface && Math.abs(o.y - h.y) < 1e-6) === i);
};
const only = (x: number, z: number): Hit => {
  const h = hits(x, z);
  expect(h, `surfaces at ${x.toFixed(2)}, ${z.toFixed(2)}`).toHaveLength(1);
  return h[0]!;
};

/** A spot on the east side of the south leg with no driveway within 3 m, for the plain cross-section. */
function plainZ(): number {
  for (let z = 30; z < 150; z += 0.5) {
    const near = W.lots.some((lot) => lot.faces === 'west' && lot.driveway && z > lot.driveway.from - 3 && z < lot.driveway.to + 3);
    if (!near && Math.abs(z - W.start.z) > 10) return z;
  }
  throw new Error('no plain stretch of curb');
}

beforeAll(() => {
  street = buildStreetGeometry(W);
  index = { asphalt: new TopIndex(street.asphalt), concrete: new TopIndex(street.concrete), grass: new TopIndex(street.grass) };
});

describe('cross-section along a plain stretch of curb', () => {
  it('goes road, gutter, curb, boulevard, sidewalk, yard, each at its height', () => {
    const z = plainZ() + 0.137;
    expect(only(0.31, z)).toEqual({ surface: 'asphalt', y: 0 });
    expect(only(H - 0.31, z)).toEqual({ surface: 'asphalt', y: 0 });
    const gutter = only(H - C.gutter / 2, z);
    expect(gutter.surface).toBe('concrete');
    expect(gutter.y).toBeCloseTo(0, 6);
    const curb = only(H + C.top / 2, z);
    expect(curb.surface).toBe('concrete');
    expect(curb.y).toBeCloseTo(C.height, 6);
    const boulevard = only(H + C.top + W.road.boulevard / 2, z);
    expect(boulevard.surface).toBe('grass');
    expect(boulevard.y).toBeCloseTo(W.road.grassHeight, 6);
    const sidewalk = only(SIDEWALK_MID, z);
    expect(sidewalk.surface).toBe('concrete');
    expect(sidewalk.y).toBeCloseTo(C.height, 6);
    const yard = only(P + 3.1, z);
    expect(yard.surface).toBe('grass');
    expect(yard.y).toBeCloseTo(W.road.grassHeight, 6);
  });

  it('has the curb face as a wall from the gutter to the bevel, facing the road', () => {
    const z = plainZ();
    const p = street.concrete.positions, n = street.concrete.normals, idx = street.concrete.indices;
    let found = false;
    for (let t = 0; t < idx.length; t += 3) {
      const v = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
      if (!v.every((i) => Math.abs(p[i * 3]! - H) < 1e-6)) continue;
      const zs = v.map((i) => p[i * 3 + 2]!), ys = v.map((i) => p[i * 3 + 1]!);
      if (Math.min(...zs) <= z && Math.max(...zs) >= z && Math.min(...ys) === 0 && Math.abs(Math.max(...ys) - (C.height - C.bevel)) < 1e-6) {
        expect(n[v[0]! * 3]).toBeCloseTo(-1, 6);   // the road is to the west of the east curb
        found = true;
      }
    }
    expect(found).toBe(true);
  });
});

describe('driveways', () => {
  const lot = () => W.lots.find((l) => l.faces === 'west' && l.driveway && l.z0 > 0 && l.garage === 'front')!;

  it('run on to a detached garage at the back of the lot, and no further', () => {
    const l = W.lots.find((o) => o.faces === 'west' && o.garage === 'drive' && o.garageRect && o.z0 > 0)!;
    const g = l.garageRect!, d = l.driveway!;
    const z = (d.from + d.to) / 2 + 0.111;
    expect(only(P + W.lotPlan.setback + 3.1, z)).toMatchObject({ surface: 'concrete', y: C.height });
    expect(only(g.x0 - 0.3, z)).toMatchObject({ surface: 'concrete', y: C.height });
    // Beside the driveway, the yard is still grass.
    expect(only(P + W.lotPlan.setback + 3.1, d.from - 0.6)).toMatchObject({ surface: 'grass' });
    // The garage stands on the lot, lined up with the driveway.
    expect(g.z0).toBeLessThanOrEqual(d.from + 1e-6);
    expect(g.z1).toBeGreaterThanOrEqual(d.to - 1e-6);
    expect(g.z0).toBeGreaterThanOrEqual(l.z0);
    expect(g.z1).toBeLessThanOrEqual(l.z1);
  });

  it('give a lane garage a concrete apron from the lane to its door', () => {
    const l = W.lots.find((o) => o.garage === 'lane' && o.garageRect)!;
    const g = l.garageRect!;
    const z = (g.z0 + g.z1) / 2 + 0.07;
    // East-side lots back onto the lane at x1: the apron fills the gap between the garage and the lane.
    expect(l.faces).toBe('west');
    expect(only((g.x1 + l.x1) / 2, z)).toMatchObject({ surface: 'concrete', y: C.height });
    expect(only(l.x1 - 0.05, g.z0 - 0.4)).toMatchObject({ surface: 'grass' });
  });

  it('drop the curb, pave the boulevard and run into the lot to the setback', () => {
    const d = lot().driveway!;
    const z = (d.from + d.to) / 2 + 0.111;
    const curb = only(H + C.top / 2, z);
    expect(curb.surface).toBe('concrete');
    expect(curb.y).toBeLessThanOrEqual(C.drop + 1e-6);
    const apron = only(H + C.top + W.road.boulevard / 2, z);
    expect(apron.surface).toBe('concrete');
    expect(apron.y).toBeGreaterThan(C.drop - 1e-6);
    expect(apron.y).toBeLessThan(C.height + 1e-6);
    expect(only(SIDEWALK_MID, z)).toMatchObject({ surface: 'concrete' });
    const drive = only(P + W.lotPlan.setback / 2, z);
    expect(drive.surface).toBe('concrete');
    expect(drive.y).toBeCloseTo(C.height, 6);
    expect(only(P + W.lotPlan.setback + 2.1, z)).toMatchObject({ surface: 'grass' });
  });

  it('leave the curb at full height beside them', () => {
    const d = lot().driveway!;
    const z = d.from - 1.6;
    expect(only(H + C.top / 2, z).y).toBeCloseTo(C.height, 6);
  });
});

describe('corners, crosswalks and the back lane', () => {
  it('rounds the curb at the corner and keeps the corner of the two roads paved', () => {
    expect(only(H + 0.4, H + 0.4)).toMatchObject({ surface: 'asphalt', y: 0 });
  });

  it('ramps the curb down where each crosswalk meets it', () => {
    const c = H + W.road.cornerRadius;
    const z = (W.crosswalk.nearZ + W.crosswalk.farZ) / 2;
    const rr = W.road.cornerRadius - C.top / 2;
    const x = c - Math.sqrt(rr * rr - (c - z) * (c - z));   // on the curb top, on the corner arc
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      expect(only(sx * x, sz * z).y, `corner ${sx}, ${sz}`).toBeLessThanOrEqual(C.drop + 1e-6);
    }
  });

  it('paves the back lane and its entry across the boulevard and sidewalk', () => {
    const lane = W.lanes[0]!;
    const x = (lane.x0 + lane.x1) / 2 + 0.07;
    const z = lane.z0 > 0 ? 80.3 : -80.3;
    expect(only(x, z)).toMatchObject({ surface: 'asphalt' });
    const entryZ = Math.sign(z) * (H + C.top + W.road.boulevard / 2);
    expect(only(x, entryZ).surface).not.toBe('grass');
  });

  it('covers every point of the street area with exactly one surface', () => {
    for (let x = -70 + 0.123; x < 70; x += 0.713) {
      for (let z = -70 + 0.217; z < 70; z += 0.691) {
        expect(hits(x, z), `${x.toFixed(3)}, ${z.toFixed(3)}`).toHaveLength(1);
      }
    }
  });
});

describe('road markings and decals', () => {
  it('lie on the surface under them, not above or below it', () => {
    for (const decal of street.decals) {
      const cx = decal.corners.reduce((s, c) => s + c[0], 0) / 4;
      const cy = decal.corners.reduce((s, c) => s + c[1], 0) / 4;
      const cz = decal.corners.reduce((s, c) => s + c[2], 0) / 4;
      const under = hits(cx, cz).map((h) => h.y);
      expect(under.some((y) => Math.abs(y - cy) < 0.004), `${decal.kind} at ${cx.toFixed(2)}, ${cz.toFixed(2)}`).toBe(true);
    }
  });

  it('dash the centre line on both roads, never inside the intersection', () => {
    const dashes = street.decals.filter((d) => d.kind === 'centreLine');
    expect(dashes.length).toBeGreaterThan(40);
    const box = H + W.road.cornerRadius;
    for (const d of dashes) {
      const cx = d.corners.reduce((s, c) => s + c[0], 0) / 4, cz = d.corners.reduce((s, c) => s + c[2], 0) / 4;
      expect(Math.abs(cx) < 0.2 || Math.abs(cz) < 0.2).toBe(true);
      expect(Math.abs(cx) > box || Math.abs(cz) > box).toBe(true);
    }
    // Northbound, the line starts behind the stop line.
    const south = dashes.filter((d) => d.corners[0]![2] > 0 && Math.abs(d.corners[0]![0]) < 0.2);
    expect(Math.min(...south.flatMap((d) => d.corners.map((c) => c[2])))).toBeGreaterThanOrEqual(W.stopLineZ - 1e-6);
  });

  it('draws the stop line across the whole approach, from the centre line to the gutter', () => {
    const lines = street.decals.filter((d) => d.kind === 'stopLine');
    expect(lines).toHaveLength(2);
    const north = lines.find((d) => d.corners[0]![2] > 0)!;
    const xs = north.corners.map((c) => c[0]), zs = north.corners.map((c) => c[2]);
    expect(Math.min(...xs)).toBeLessThan(0.3);
    expect(Math.max(...xs)).toBeCloseTo(H - C.gutter, 6);
    expect(Math.max(...zs)).toBeCloseTo(W.stopLineZ, 6);
  });

  it('marks the crosswalk across the road where the rules expect it', () => {
    const bars = street.decals.filter((d) => d.kind === 'crosswalk' && d.corners[0]![2] > 0);
    expect(bars.length).toBeGreaterThan(4);
    const zs = bars.flatMap((d) => d.corners.map((c) => c[2]));
    expect(Math.min(...zs)).toBeCloseTo(W.crosswalk.farZ, 6);
    expect(Math.max(...zs)).toBeCloseTo(W.crosswalk.nearZ, 6);
  });

  it('is built the same every time (seeded wear)', () => {
    const again = buildStreetGeometry(W);
    expect(again.decals).toEqual(street.decals);
    expect(again.asphalt.positions).toEqual(street.asphalt.positions);
  });
});
