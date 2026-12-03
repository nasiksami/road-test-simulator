import { describe, expect, it } from 'vitest';
import { phase0World as W } from '../src/world';
import { curbClearance, propertyOffset, type Rect } from '../src/world/curbs';

/* R5 stage (a): the street's layout data. The curb line is one shared shape: the rules measure curb strikes and the
   pull-over gap against it, and the road mesh is built along it, so a curb you can see is where a curb strike is
   marked. Lots, back lanes and the rest of each block are rectangles in the world JSON, written by
   `npm run world` (scripts/world-lots.mjs) and committed. */

const H = W.road.halfWidth;
const r = W.road.cornerRadius;
const P = H + propertyOffset(W);   // distance from a road's centre line to the property line

describe('curb line', () => {
  it('is the straight curb face along each road, in every quadrant', () => {
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      expect(curbClearance(W, sx * (H - 0.5), sz * 60)).toBeCloseTo(0.5, 6);
      expect(curbClearance(W, sx * 60, sz * (H - 1.2))).toBeCloseTo(1.2, 6);
      expect(curbClearance(W, sx * (H + 2), sz * 60)).toBeCloseTo(-2, 6);
    }
  });

  it('rounds each corner with the corner radius', () => {
    const c = H + r;
    // On the corner arc's line from its centre at 45°: the curb is r from the centre.
    const onCurb = c - r / Math.SQRT2;
    expect(curbClearance(W, onCurb, onCurb)).toBeCloseTo(0, 6);
    expect(curbClearance(W, onCurb - 1, onCurb - 1)).toBeCloseTo(Math.SQRT2, 6);
    // The square corner of the two roads' edges is road, not curb.
    expect(curbClearance(W, H, H)).toBeGreaterThan(2);
  });

  it('is measured from the middle of the road the same way', () => {
    expect(curbClearance(W, 0, 60)).toBeCloseTo(H, 6);
    expect(curbClearance(W, 60, 0)).toBeCloseTo(H, 6);
    expect(curbClearance(W, 0, 0)).toBeGreaterThan(H);
  });
});

describe('cross-section', () => {
  it('leaves a parking lane beside the driving lane, so the scripted drives keep their lane', () => {
    expect(W.road.laneOffset).toBe(1.75);
    expect(H - W.road.laneOffset - 1.75).toBeGreaterThanOrEqual(1.8);   // driving lane 3.5 m, the rest is parking
  });

  it('starts the car parked at the curb, and puts the stop line before the crosswalk', () => {
    const gap = H - (W.start.x + W.vehicle.width / 2);
    expect(gap).toBeGreaterThan(0.1);
    expect(gap).toBeLessThan(0.5);
    expect(W.stopLineZ).toBeGreaterThan(W.crosswalk.nearZ + 0.8);
    expect(W.crosswalk.farZ).toBeGreaterThan(H);    // the crosswalk is across the side road, not in the cross street
  });

  it('stands every sign on the boulevard, clear of the road and the sidewalk', () => {
    for (const sign of W.signs) {
      const clear = curbClearance(W, sign.x, sign.z);
      expect(clear).toBeLessThan(-0.6);
      expect(clear).toBeGreaterThan(-(W.road.curb.top + W.road.boulevard) + 0.3);
    }
  });
});

const inside = (rect: Rect, x: number, z: number): boolean => x > rect.x0 && x < rect.x1 && z > rect.z0 && z < rect.z1;
const overlap = (a: Rect, b: Rect): boolean =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6 && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 1e-6;

describe('lots, back lanes and block fill', () => {
  const rects: Rect[] = [...W.lots, ...W.lanes, ...W.fills];

  it('do not overlap', () => {
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) expect(overlap(rects[i]!, rects[j]!), `${i} and ${j}`).toBe(false);
    }
  });

  it('cover every block from the property line to the end of the roads, once', () => {
    const L = W.road.legLength;
    for (let x = -L + 0.731; x < L; x += 2.37) {
      for (let z = -L + 0.517; z < L; z += 2.41) {
        if (curbClearance(W, x, z) > -propertyOffset(W)) continue;   // road, curb, boulevard or sidewalk
        const n = rects.filter((rect) => inside(rect, x, z)).length;
        expect(n, `point ${x.toFixed(2)}, ${z.toFixed(2)}`).toBe(1);
      }
    }
  });

  it('front each lot on its street at the property line', () => {
    expect(W.lots.length).toBeGreaterThan(50);
    for (const lot of W.lots) {
      // Faces west: the lot is east of the north-south road and its front edge is x0 = P. Faces south: the lot is north
      // of the east-west road (z < 0) and its front edge is z1 = -P. And so on.
      const edge = lot.faces === 'west' ? lot.x0 : lot.faces === 'east' ? -lot.x1 : lot.faces === 'south' ? -lot.z1 : lot.z0;
      expect(edge, lot.id).toBeCloseTo(P, 6);
    }
  });

  it('puts one school lot beside the school zone, on the side the data names', () => {
    const schools = W.lots.filter((lot) => lot.kind === 'school');
    expect(schools).toHaveLength(1);
    const school = schools[0]!;
    expect(school.faces).toBe('east');
    expect(school.z0).toBeLessThanOrEqual(W.schoolZone.endZ);
    expect(school.z1).toBeGreaterThanOrEqual(W.schoolZone.startZ);
    expect(school.driveway).toBeNull();
  });

  it('runs a back lane behind the lots on the east side of the north-south road', () => {
    expect(W.lanes.length).toBeGreaterThanOrEqual(2);
    for (const lane of W.lanes) {
      expect(lane.x0).toBeCloseTo(P + W.lotPlan.depth, 6);
      expect(lane.x1 - lane.x0).toBeCloseTo(W.lotPlan.backLaneWidth, 6);
    }
  });

  it('keeps driveways inside their lot, away from corners, the start, the pull-over zone and signs', () => {
    const d = W.lotPlan.driveway;
    const withDrive = W.lots.filter((lot) => lot.driveway);
    expect(withDrive.length).toBeGreaterThan(15);
    for (const lot of withDrive) {
      const { from, to } = lot.driveway!;
      const alongZ = lot.faces === 'west' || lot.faces === 'east';
      const [a0, a1] = alongZ ? [lot.z0, lot.z1] : [lot.x0, lot.x1];
      expect(from, lot.id).toBeGreaterThanOrEqual(a0 + d.edgeMargin - 1e-6);
      expect(to, lot.id).toBeLessThanOrEqual(a1 - d.edgeMargin + 1e-6);
      expect(to - from).toBeGreaterThanOrEqual(d.single - 1e-6);
      expect(Math.min(Math.abs(from), Math.abs(to)), lot.id).toBeGreaterThanOrEqual(P + d.cornerClear - 1e-6);
      if (lot.faces === 'west' && from < 0) {   // east side of the north leg: the pull-over curb
        expect(to < W.pullOver.farZ - d.pullOverClear || from > W.pullOver.nearZ + d.pullOverClear, lot.id).toBe(true);
      }
      if (lot.faces === 'west' && from > 0) {   // east side of the south leg: the start curb
        expect(to < W.start.z - d.startClear || from > W.start.z + d.startClear, lot.id).toBe(true);
      }
      for (const sign of W.signs) {
        const sameSide = alongZ ? Math.sign(sign.x) === (lot.faces === 'west' ? 1 : -1) && Math.sign(sign.z) === Math.sign(from)
          : Math.sign(sign.z) === (lot.faces === 'north' ? 1 : -1) && Math.sign(sign.x) === Math.sign(from);
        const at = alongZ ? sign.z : sign.x;
        if (sameSide) expect(to < at - d.signClear || from > at + d.signClear, `${lot.id} and a sign`).toBe(true);
      }
    }
  });

  it('gives garages that need one a driveway, and none to lane garages', () => {
    for (const lot of W.lots) {
      if (lot.garage === 'front' || lot.garage === 'drive') expect(lot.driveway, lot.id).not.toBeNull();
      else expect(lot.driveway, lot.id).toBeNull();
    }
  });

  it('only gives lane garages to lots that back onto a lane', () => {
    for (const lot of W.lots.filter((l) => l.garage === 'lane')) {
      const backsOnLane = W.lanes.some((lane) => Math.abs(lane.x0 - lot.x1) < 1e-6 && lot.z0 >= lane.z0 - 1e-6 && lot.z1 <= lane.z1 + 1e-6);
      expect(backsOnLane, lot.id).toBe(true);
    }
  });
});
