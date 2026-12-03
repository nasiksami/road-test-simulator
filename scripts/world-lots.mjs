// Lays out the lots, back lanes and the rest of each block for the world JSON, and writes them back into it.
//   npm run world            (rewrites "lots", "lanes" and "fills" in src/world/phase0-intersection.json)
// Everything comes from the JSON's own "road", "lotPlan", "pullOver", "start", "schoolZone" and "signs", so the
// output is the same every run. The result is committed; edit it by hand if a lot needs to change, or change the
// plan and run this again. The renderer and the rules read the result, never this script.

import { readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';

const FILE = new URL('../src/world/phase0-intersection.json', import.meta.url);
const world = JSON.parse(readFileSync(FILE, 'utf8'));
const { road, lotPlan: plan } = world;
const H = road.halfWidth;
const P = H + road.curb.top + road.boulevard + road.sidewalk;   // centre line to property line
const L = plan.extent;           // lots and lanes run this far
const FAR = road.drawnLength;    // the road is drawn this far; yard grass beside it too
const FILL_DEPTH = 40;           // m of yard beside each road beyond the lots
const D = plan.depth;
const DW = plan.driveway;
const GP = plan.garage;

let seed = plan.seed >>> 0;
const rnd = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(rnd() * list.length)];
const round = (v) => Math.round(v * 1000) / 1000;
/** A generator of its own for each lot's garage, so placing garages leaves every other lot as it was. */
const lotRng = (s) => () => {
  s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
  return s / 4294967296;
};

// The north-south road's two sides; a back lane runs behind the lots on each side listed in plan.backLanes.
const laneOn = { east: plan.backLanes.includes('east'), west: plan.backLanes.includes('west') };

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

// Each street frontage: which way its lots face, the sign along it, and how to make a rectangle from a range.
const frontages = [];
for (const sz of [-1, 1]) {
  for (const side of ['east', 'west']) {
    const sx = side === 'east' ? 1 : -1;
    frontages.push({
      id: `${sz < 0 ? 'N' : 'S'}-${side[0].toUpperCase()}`, faces: side === 'east' ? 'west' : 'east', alongZ: true, sign: sz,
      start: P, backsOnLane: laneOn[side], school: sz < 0 && side === plan.schoolSide,
      rect: (a0, a1) => ({ x0: sx > 0 ? P : -(P + D), x1: sx > 0 ? P + D : -P, z0: Math.min(sz * a0, sz * a1), z1: Math.max(sz * a0, sz * a1) }),
      curbSide: sx,
    });
  }
}
for (const sx of [-1, 1]) {
  for (const side of ['north', 'south']) {
    const sz = side === 'south' ? 1 : -1;
    const start = P + D + (laneOn[sx > 0 ? 'east' : 'west'] ? plan.backLaneWidth : 0);
    frontages.push({
      id: `${sx < 0 ? 'W' : 'E'}-${side[0].toUpperCase()}`, faces: side === 'south' ? 'north' : 'south', alongZ: false, sign: sx,
      start, backsOnLane: false, school: false,
      rect: (a0, a1) => ({ x0: Math.min(sx * a0, sx * a1), x1: Math.max(sx * a0, sx * a1), z0: sz > 0 ? P : -(P + D), z1: sz > 0 ? P + D : -P }),
      curbSide: sz,
    });
  }
}

/** Signed spans along a frontage that a driveway must stay out of. */
function keepClear(f) {
  const spans = [];
  if (f.alongZ && f.curbSide > 0 && f.sign < 0) spans.push([world.pullOver.farZ - DW.pullOverClear, world.pullOver.nearZ + DW.pullOverClear]);
  if (f.alongZ && f.curbSide > 0 && f.sign > 0) spans.push([world.start.z - DW.startClear, world.start.z + DW.startClear]);
  for (const s of world.signs) {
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
    if (u0 < P + DW.cornerClear) continue;
    const from = round(Math.min(f.sign * u0, f.sign * u1)), to = round(Math.max(f.sign * u0, f.sign * u1));
    if (clear.some(([c0, c1]) => to > c0 && from < c1)) continue;
    return { from, to };
  }
  return null;
}

const lots = [];
for (const f of frontages) {
  let cuts = split(f.start, L);
  if (f.school) {
    const zone = [-world.schoolZone.startZ, -world.schoolZone.endZ];   // distances north of the centre
    const first = cuts.findIndex((c, i) => i + 1 < cuts.length && cuts[i + 1] > zone[0]);
    let last = cuts.findIndex((c) => c >= zone[1]);
    if (last < 0) last = cuts.length - 1;
    cuts = [...cuts.slice(0, first + 1), ...cuts.slice(last)];
    f.schoolRange = [cuts[first], cuts[first + 1]];
  }
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a0 = round(cuts[i]), a1 = round(cuts[i + 1]);
    const id = `${f.id}-${String(i + 1).padStart(2, '0')}`;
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
  const front = f.alongZ ? (f.faces === 'west' ? P : -P) : (f.faces === 'north' ? P : -P);
  const inward = f.faces === 'west' || f.faces === 'north' ? 1 : -1;
  const c0 = front + inward * i0, c1 = front + inward * i1;
  const s0 = f.sign * (centre - width / 2), s1 = f.sign * (centre + width / 2);
  const across = [Math.min(c0, c1), Math.max(c0, c1)].map(round), along = [Math.min(s0, s1), Math.max(s0, s1)].map(round);
  return f.alongZ ? { x0: across[0], x1: across[1], z0: along[0], z1: along[1] } : { x0: along[0], x1: along[1], z0: across[0], z1: across[1] };
}

const lanes = [];
const fills = [];
for (const sz of [-1, 1]) {
  for (const sx of [-1, 1]) {
    const lane = laneOn[sx > 0 ? 'east' : 'west'];
    const inner = P + D + (lane ? plan.backLaneWidth : 0);
    if (lane) {
      const a = P + D, b = P + D + plan.backLaneWidth;
      lanes.push({ x0: round(Math.min(sx * a, sx * b)), x1: round(Math.max(sx * a, sx * b)), z0: round(Math.min(sz * P, sz * L)), z1: round(Math.max(sz * P, sz * L)) });
    }
    const rect = (a0, a1, b0, b1) => ({ x0: round(Math.min(sx * a0, sx * a1)), x1: round(Math.max(sx * a0, sx * a1)), z0: round(Math.min(sz * b0, sz * b1)), z1: round(Math.max(sz * b0, sz * b1)) });
    fills.push(rect(inner, L, P + D, L));                 // the middle of the block, behind the lots
    fills.push(rect(P, P + FILL_DEPTH, L, FAR));          // beside the north-south road, past the lots
    fills.push(rect(L, FAR, P, P + FILL_DEPTH));          // beside the east-west road, past the lots
  }
}

world.lots = lots;
world.lanes = lanes;
world.fills = fills;

// Pretty-print with one line per list entry, so a diff shows which lot changed.
const LIST_KEYS = new Set(['signs', 'routeSections', 'lots', 'lanes', 'fills']);
const body = Object.entries(world).map(([key, value]) => {
  if (LIST_KEYS.has(key) && Array.isArray(value)) {
    return `  "${key}": [\n${value.map((v) => `    ${JSON.stringify(v)}`).join(',\n')}\n  ]`;
  }
  return `  "${key}": ${JSON.stringify(value, null, 2).replace(/\n/g, '\n  ')}`;
});
writeFileSync(FILE, `{\n${body.join(',\n')}\n}\n`);
const drives = lots.filter((l) => l.driveway).length;
console.log(`${lots.length} lots (${drives} with a driveway), ${lanes.length} back lanes, ${fills.length} fills`);
