// Lays out the lots, back lanes and the rest of each block for every intersection in the world JSON, works out the
// seams between neighbouring intersections, and writes them all back into it.
//   npm run world            (rewrites "lots", "lanes", "fills" and "seams" of each intersection in
//                             src/world/phase0-intersection.json)
// Everything comes from the JSON itself, so the output is the same every run. The result is committed; the renderer,
// the simulation and the rules read it, never this script.
//
// Each intersection is laid out in its own frame, as if it stood alone (R5's layout, unchanged): lots along both
// streets out to `lotPlan.extent`, a back lane, and the block fills. Then, going north, each intersection meets the
// one before it at a seam:
//   - the road seam is the back of the new intersection's lots along its cross street, on the side facing the older
//     one. The older intersection's road, lanes and fills stop there.
//   - on each side of the main street, the older intersection keeps the lots that lie wholly south of the road seam;
//     the side seam is the last kept lot's far edge. The new intersection's lots on that side run from its corner to
//     the side seam exactly, so the lots meet without a gap.
// The first intersection (the road test's) is laid out with exactly the steps and random numbers it always had, so
// nothing it owns moves when intersections are added north of it.

import { readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';

const FILE = new URL('../src/world/phase0-intersection.json', import.meta.url);
const town = JSON.parse(readFileSync(FILE, 'utf8'));
const { road, lotPlan: plan } = town;
const OFF = road.curb.top + road.boulevard + road.sidewalk;   // curb face to property line
const L = plan.extent;           // lots and lanes run this far
const FAR = road.drawnLength;    // the road is drawn this far; yard grass beside it too
const FILL_DEPTH = 40;           // m of yard beside each road beyond the lots
const D = plan.depth;
const DW = plan.driveway;
const GP = plan.garage;
const round = (v) => Math.round(v * 1000) / 1000;
/** A generator of its own for each lot's garage, so placing garages leaves every other lot as it was. */
const lotRng = (s) => () => {
  s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
  return s / 4294967296;
};
const laneOn = { east: plan.backLanes.includes('east'), west: plan.backLanes.includes('west') };

/** One intersection's lots, lanes and fills in its own frame. `southEnd`: for each side ('east', 'west'), how far
    the lots south of the centre run, when they must meet an older intersection's (default `lotPlan.extent`). */
function layoutIntersection(ix, index, southEnd, foreignSigns) {
  const Pns = road.halfWidth + OFF;                              // main street centre line to its property line
  const Pc = (ix.crossRoad?.halfWidth ?? road.halfWidth) + OFF;  // the cross street's
  let seed = (index === 0 ? plan.seed : plan.seed ^ Math.imul(index, 0x9e3779b1)) >>> 0;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const local = (z) => z - ix.z;
  const signs = [...ix.signs, ...foreignSigns];
  const reserved = ix.reserved ?? [];

  /** Split a frontage from a to b (distances from the centre, a < b) into lot widths. */
  function split(a, b) {
    const cuts = [a];
    let at = a;
    while (b - at > 0) {
      let w = pick(plan.frontages);
      if (b - at - w < Math.min(...plan.frontages) * 0.6) w = b - at;   // the last lot takes the rest
      at = Math.min(b, at + w);
      cuts.push(at);
    }
    return cuts;
  }

  // Each street frontage: which way its lots face, and how to make a rectangle from a range along it.
  const frontages = [];
  for (const sz of [-1, 1]) {
    for (const side of ['east', 'west']) {
      const sx = side === 'east' ? 1 : -1;
      frontages.push({
        id: `${sz < 0 ? 'N' : 'S'}-${side[0].toUpperCase()}`, faces: side === 'east' ? 'west' : 'east', alongZ: true, sign: sz,
        start: Pc, end: sz > 0 && southEnd ? southEnd[side] : L, backsOnLane: laneOn[side], side,
        rect: (a0, a1) => ({ x0: sx > 0 ? Pns : -(Pns + D), x1: sx > 0 ? Pns + D : -Pns, z0: Math.min(sz * a0, sz * a1), z1: Math.max(sz * a0, sz * a1) }),
        curbSide: sx, cornerP: Pc, front: sx > 0 ? Pns : -Pns,
      });
    }
  }
  for (const sx of [-1, 1]) {
    for (const side of ['north', 'south']) {
      const sz = side === 'south' ? 1 : -1;
      const start = Pns + D + (laneOn[sx > 0 ? 'east' : 'west'] ? plan.backLaneWidth : 0);
      frontages.push({
        id: `${sx < 0 ? 'W' : 'E'}-${side[0].toUpperCase()}`, faces: side === 'south' ? 'north' : 'south', alongZ: false, sign: sx,
        start, end: L, backsOnLane: false,
        rect: (a0, a1) => ({ x0: Math.min(sx * a0, sx * a1), x1: Math.max(sx * a0, sx * a1), z0: sz > 0 ? Pc : -(Pc + D), z1: sz > 0 ? Pc + D : -Pc }),
        curbSide: sz, cornerP: Pns, front: sz > 0 ? Pc : -Pc,
      });
    }
  }
  // The school lot covers the school zone's frontage on its side, where this intersection's frontage reaches it.
  const zoneNorth = [-local(town.schoolZone.startZ), -local(town.schoolZone.endZ)];   // distances north of the centre
  for (const f of frontages) {
    f.school = f.alongZ && f.sign < 0 && f.side === plan.schoolSide && zoneNorth[1] > f.start && zoneNorth[0] < f.end;
    // A reserved corner (the strip mall): the frontage starts past it.
    for (const r of reserved) {
      const probe = f.rect(f.start, f.start + 1);
      if (probe.x0 < r.x1 && probe.x1 > r.x0 && probe.z0 < r.z1 && probe.z1 > r.z0) {
        f.start = f.alongZ ? Math.max(f.start, f.sign < 0 ? -r.z0 : r.z1) : Math.max(f.start, f.sign < 0 ? -r.x0 : r.x1);
      }
    }
  }

  /** Signed spans along a frontage that a driveway must stay out of. */
  function keepClear(f) {
    const spans = [];
    if (f.alongZ && f.curbSide > 0 && f.sign < 0) spans.push([local(town.pullOver.farZ) - DW.pullOverClear, local(town.pullOver.nearZ) + DW.pullOverClear]);
    if (f.alongZ && f.curbSide > 0 && f.sign > 0) spans.push([local(town.start.z) - DW.startClear, local(town.start.z) + DW.startClear]);
    for (const s of signs) {
      const across = f.alongZ ? s.x : s.z, along = f.alongZ ? s.z : s.x;
      if (Math.sign(across) === f.curbSide && Math.sign(along) === f.sign) spans.push([along - DW.signClear, along + DW.signClear]);
    }
    return spans;
  }

  function placeDriveway(f, a0, a1, width) {
    const clear = keepClear(f);
    const ends = [[a0 + DW.edgeMargin, a0 + DW.edgeMargin + width], [a1 - DW.edgeMargin - width, a1 - DW.edgeMargin]];
    if (rnd() < 0.5) ends.reverse();
    for (const [u0, u1] of ends) {
      if (u0 < a0 + DW.edgeMargin - 1e-9 || u1 > a1 - DW.edgeMargin + 1e-9) continue;
      if (u0 < f.cornerP + DW.cornerClear) continue;
      const from = round(Math.min(f.sign * u0, f.sign * u1)), to = round(Math.max(f.sign * u0, f.sign * u1));
      if (clear.some(([c0, c1]) => to > c0 && from < c1)) continue;
      return { from, to };
    }
    return null;
  }

  /** A detached garage's footprint as a world rectangle: 'drive' garages stand at the back of the driveway, lined up
      with it; 'lane' garages at the back of the lot, beside the lane. */
  function garageRect(f, a0, a1, garage, driveway, lotSeed) {
    if (garage !== 'drive' && garage !== 'lane') return null;
    const r = lotRng(lotSeed ^ 0x9a7a6e);
    let width, depth, centre;
    if (garage === 'drive') {
      const u0 = Math.min(f.sign * driveway.from, f.sign * driveway.to), u1 = Math.max(f.sign * driveway.from, f.sign * driveway.to);
      [width, depth] = u1 - u0 > DW.single + 0.1 ? GP.double : GP.single;
      centre = (u0 + u1) / 2;
    } else {
      [width, depth] = r() < 0.6 ? GP.double : GP.single;
      centre = a0 + GP.sideGap + width / 2 + r() * Math.max(0, a1 - a0 - 2 * GP.sideGap - width);
    }
    centre = Math.min(a1 - GP.sideGap - width / 2, Math.max(a0 + GP.sideGap + width / 2, centre));
    const back = D - (garage === 'drive' ? GP.backGap : GP.laneGap);
    // Distances into the lot from its front (property) line, then to world coordinates.
    const i0 = back - depth, i1 = back;
    const inward = f.faces === 'west' || f.faces === 'north' ? 1 : -1;
    const c0 = f.front + inward * i0, c1 = f.front + inward * i1;
    const s0 = f.sign * (centre - width / 2), s1 = f.sign * (centre + width / 2);
    const across = [Math.min(c0, c1), Math.max(c0, c1)].map(round), along = [Math.min(s0, s1), Math.max(s0, s1)].map(round);
    return f.alongZ ? { x0: across[0], x1: across[1], z0: along[0], z1: along[1] } : { x0: along[0], x1: along[1], z0: across[0], z1: across[1] };
  }

  const prefix = index === 0 ? '' : `${ix.id}:`;
  const lots = [];
  for (const f of frontages) {
    let cuts = split(f.start, f.end);
    if (f.school) {
      const first = cuts.findIndex((c, i) => i + 1 < cuts.length && cuts[i + 1] > zoneNorth[0]);
      let last = cuts.findIndex((c) => c >= zoneNorth[1]);
      if (last < 0) last = cuts.length - 1;
      cuts = [...cuts.slice(0, first + 1), ...cuts.slice(last)];
      f.schoolRange = [cuts[first], cuts[first + 1]];
    }
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a0 = round(cuts[i]), a1 = round(cuts[i + 1]);
      const id = `${prefix}${f.id}-${String(i + 1).padStart(2, '0')}`;
      const rect = Object.fromEntries(Object.entries(f.rect(a0, a1)).map(([key, v]) => [key, round(v)]));
      const lotSeed = Math.floor(rnd() * 1e9);
      if (f.schoolRange && a0 === round(f.schoolRange[0])) {
        lots.push({ id, ...rect, faces: f.faces, kind: 'school', garage: 'none', seed: lotSeed, driveway: null });
        continue;
      }
      const k = rnd();
      const kind = k < 0.5 ? 'bungalow' : k < 0.75 ? 'bilevel' : 'twoStorey';
      let garage;
      if (kind === 'twoStorey') garage = 'front';
      else if (kind === 'bilevel') garage = f.backsOnLane && rnd() < 0.5 ? 'lane' : 'front';
      else garage = f.backsOnLane && rnd() < 0.7 ? 'lane' : 'drive';
      let driveway = null;
      if (garage !== 'lane') {
        const width = garage === 'front' && kind === 'twoStorey' && rnd() < 0.6 ? DW.double : DW.single;
        driveway = placeDriveway(f, a0, a1, width) ?? (width > DW.single ? placeDriveway(f, a0, a1, DW.single) : null);
        if (!driveway) garage = f.backsOnLane ? 'lane' : 'none';
      }
      lots.push({ id, ...rect, faces: f.faces, kind, garage, seed: lotSeed, driveway, garageRect: garageRect(f, a0, a1, garage, driveway, lotSeed) });
    }
  }
  const free = lots.filter((l) => !reserved.some((r) => l.x0 < r.x1 && l.x1 > r.x0 && l.z0 < r.z1 && l.z1 > r.z0));

  const lanes = [];
  const fills = [];
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const lane = laneOn[sx > 0 ? 'east' : 'west'];
      const inner = Pns + D + (lane ? plan.backLaneWidth : 0);
      if (lane) {
        const a = Pns + D, b = Pns + D + plan.backLaneWidth;
        // A reserved corner the lane would cross: the lane starts beyond it.
        let from = Pc;
        for (const r of reserved) if (Math.min(sx * a, sx * b) < r.x1 && Math.max(sx * a, sx * b) > r.x0 && Math.sign(r.z0 + r.z1) === sz) from = Math.max(from, sz < 0 ? -r.z0 : r.z1);
        lanes.push({ x0: round(Math.min(sx * a, sx * b)), x1: round(Math.max(sx * a, sx * b)), z0: round(Math.min(sz * from, sz * L)), z1: round(Math.max(sz * from, sz * L)) });
      }
      const rect = (a0, a1, b0, b1) => ({ x0: round(Math.min(sx * a0, sx * a1)), x1: round(Math.max(sx * a0, sx * a1)), z0: round(Math.min(sz * b0, sz * b1)), z1: round(Math.max(sz * b0, sz * b1)) });
      fills.push(rect(inner, L, Pc + D, L));                 // the middle of the block, behind the lots
      fills.push(rect(Pns, Pns + FILL_DEPTH, L, FAR));        // beside the north-south road, past the lots
      fills.push(rect(L, FAR, Pc, Pc + FILL_DEPTH));          // beside the east-west road, past the lots
    }
  }
  // Until the strip mall is built (stage (e)), the reserved corner is grass.
  for (const r of reserved) fills.push({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 });
  return { lots: free, lanes, fills, Pc };
}

// Going north: lay out each intersection, meeting the one before it at a seam.
const order = [...town.intersections].sort((a, b) => b.z - a.z);
let previous = null;
const signsSoFar = [];
for (const ix of order) {
  const index = town.intersections.indexOf(ix);
  const Pc = (ix.crossRoad?.halfWidth ?? road.halfWidth) + OFF;
  let southEnd = null;
  ix.seams = { north: null, south: null };
  if (previous) {
    // The road seam: the back of this intersection's lots along its cross street, on the south side.
    const roadSeam = round(ix.z + Pc + D);
    const seam = { road: roadSeam, east: 0, west: 0 };
    southEnd = {};
    for (const side of ['east', 'west']) {
      const faces = side === 'east' ? 'west' : 'east';
      const own = previous.lots.filter((l) => l.faces === faces && (l.z0 + l.z1) / 2 < 0);   // the older one's north side
      const kept = own.filter((l) => l.z0 + previous.z >= roadSeam);
      const edge = kept.length ? Math.min(...kept.map((l) => l.z0)) + previous.z : previous.z - ((previous.crossRoad?.halfWidth ?? road.halfWidth) + OFF);
      seam[side] = round(edge);
      southEnd[side] = round(edge - ix.z);
    }
    ix.seams.south = seam;
    previous.seams.north = seam;
  }
  const out = layoutIntersection(ix, index, southEnd, signsSoFar.map((s) => ({ ...s, z: round(s.z - ix.z) })));
  ix.lots = out.lots;
  ix.lanes = out.lanes;
  ix.fills = out.fills;
  for (const s of ix.signs) signsSoFar.push({ ...s, z: s.z + ix.z });
  previous = ix;
}

// Pretty-print with one line per list entry, so a diff shows which lot changed.
const LIST_KEYS = new Set(['signs', 'routeSections', 'lots', 'lanes', 'fills', 'noParking', 'mailboxes', 'reserved']);
const pretty = (value, indent) => {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value) || value === null || typeof value !== 'object') return JSON.stringify(value);
  const body = Object.entries(value).map(([key, v]) => {
    if (LIST_KEYS.has(key) && Array.isArray(v)) {
      return v.length === 0 ? `${pad}  "${key}": []` : `${pad}  "${key}": [\n${v.map((e) => `${pad}    ${JSON.stringify(e)}`).join(',\n')}\n${pad}  ]`;
    }
    if (key === 'intersections') return `${pad}  "${key}": [\n${v.map((e) => `${pad}    ${pretty(e, indent + 4)}`).join(',\n')}\n${pad}  ]`;
    return `${pad}  "${key}": ${JSON.stringify(v, null, 2).replace(/\n/g, `\n${pad}  `)}`;
  });
  return `{\n${body.join(',\n')}\n${pad}}`;
};
writeFileSync(FILE, `${pretty(town, 0)}\n`);
for (const ix of town.intersections) {
  console.log(`${ix.id}: ${ix.lots.length} lots (${ix.lots.filter((l) => l.driveway).length} with a driveway), ${ix.lanes.length} back lanes, ${ix.fills.length} fills; seams ${JSON.stringify(ix.seams)}`);
}
