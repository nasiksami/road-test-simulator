/* OpenStreetMap to world format v2 (R8 stage (a)).
   A pure function: the same map file and the same overrides give the same world, byte for byte. No clock, no random
   numbers, no file or network access; `scripts/osm-world.mjs` does the reading and writing.

   This file is run directly by Node (which strips the types), so it uses erasable syntax only and has no run-time
   imports. Everything specific to Saskatoon comes from the overrides file, not from this code. */

import type {
  Area, ArmControl, BackLane, Building, CrossingPoint, Junction, JunctionArm, JunctionControl, LanePlan, SurfacePlan, ParkingSide, Pt, Route,
  RouteLeg, RouteStep, Source, SpeedZone, StartPoint, Street, StreetClass, StreetEnd, StreetPiece, StreetWorld,
  TurnRule, Walk,
} from '../streetWorld';

// ---------------------------------------------------------------------------------------------------------------
// Inputs

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: { type: string; ref: number; role: string }[];
  tags?: Record<string, string>;
}
export interface OsmFile {
  osm3s?: { timestamp_osm_base?: string };
  elements: OsmElement[];
}

/** One edge of the driveable area: a fixed coordinate, or "this far beyond that street". */
export type Limit = { x: number } | { z: number } | { street: string; margin: number };

export interface JunctionOverride {
  control: JunctionControl;
  /** For `stop` and `yield`: the streets that face the sign, by name or (where two arms share a name) by street id. */
  on?: string[];
  note?: string;
}

export interface RouteVia {
  near: Pt;
  /** Name of the street the point is on. */
  on: string;
  /** Step text for the driver, when this point is an instruction. */
  text?: string;
  kind?: RouteStep['kind'];
  /** Turn around here (a three-point turn): the route leaves along the same street, the other way. */
  turnAround?: boolean;
}

export interface Overrides {
  name: string;
  origin: { lat: number; lon: number };
  area: { north: Limit; south: Limit; west: Limit; east: Limit; backdropWest: number; backdropMargin: number;
    /** The wall the player's car cannot pass: this far (m) outside every edge of the area. */
    boundaryMargin: number };
  defaults: {
    speedKmh: number;
    /** Curb-to-curb width by class when the map has none, and the least width per lane. */
    width: Record<string, number>;
    laneWidthMin: number;
    /** Width per lane of a one-way street (one side of a divided road) with no width in the map. */
    onewayLaneWidth: number;
    /** Classes that get parallel parking on both sides when the map says nothing. */
    parkingClasses: string[];
    /** Lanes each way by class when the map has none. */
    lanesEachWay: Record<string, number>;
    /** Storeys by footprint for buildings with none tagged: [largest area, storeys] pairs in rising order. */
    storeysByArea: [number, number][];
    storeyHeight: number;
  };
  /** Junction clustering and control search radii. */
  merge: { junctionRadius: number; controlRadius: number; connectorMax: number };
  start: { on: string; near: Pt; curbGap: number };
  lanePlan: LanePlan;
  surfacePlan: SurfacePlan;
  examCentre: { osmWay: number; label: string };
  zones: (SpeedZone & { match: { maxspeedAtMost: number; box: [number, number, number, number] } })[];
  /** Hand-set controls by junction id. */
  junctions: Record<string, JunctionOverride>;
  /** Streets not built at all, by OpenStreetMap way id (roads on another level, until the world has levels). */
  leaveOut?: { ways: number[]; note: string }[];
  route?: { via: RouteVia[] };
}

export interface ConvertReport {
  osmBase: string;
  streets: number;
  streetKm: number;
  backLaneKm: number;
  junctions: number;
  byLegs: Record<string, number>;
  byControl: Record<string, number>;
  bySource: Record<string, number>;
  needsCheck: number;
  buildings: Record<string, number>;
  turnRules: number;
  turnRulesSkipped: number;
  srcByLength: Record<string, Record<Source, number>>;
  unvisitedM: number;
  routeJunctions?: { id: string; name: string; control: JunctionControl; src: Source }[];
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------------------------
// Small helpers

const DRIVE = new Set<string>(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'primary_link', 'secondary_link', 'tertiary_link']);
const RANK: Record<string, number> = { primary: 5, primary_link: 5, secondary: 4, secondary_link: 4, tertiary: 3, tertiary_link: 3, unclassified: 2, residential: 1 };

const r2 = (v: number): number => Math.round(v * 100) / 100;
const dist = (a: Pt, b: Pt): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lineLength = (l: Pt[]): number => { let s = 0; for (let i = 1; i < l.length; i++) s += dist(l[i - 1]!, l[i]!); return s; };
/** Bearing from a to b in degrees, 0 = north (−z), clockwise. */
const bearing = (a: Pt, b: Pt): number => (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180 / Math.PI + 360) % 360;
const angleDiff = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);
/** Compass words on a sign's `direction` tag: the heading of the traffic that faces it. */
const COMPASS: Record<string, number> = {};
['n', 'nne', 'ne', 'ene', 'e', 'ese', 'se', 'sse', 's', 'ssw', 'sw', 'wsw', 'w', 'wnw', 'nw', 'nnw'].forEach((k, i) => { COMPASS[k] = i * 22.5; });
Object.assign(COMPASS, { north: 0, east: 90, south: 180, west: 270 });
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pad = (n: number, w: number): string => String(n).padStart(w, '0');
const count = (m: Record<string, number>, k: string, by = 1): void => { m[k] = (m[k] ?? 0) + by; };

/** The point `m` metres along a line, and the direction of travel there. */
function along(line: Pt[], m: number): { p: Pt; dir: Pt } {
  let left = Math.max(0, m);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, L = dist(a, b);
    if (left <= L || i === line.length - 1) {
      const f = L > 0 ? Math.min(1, left / L) : 0;
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], dir: L > 0 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [0, -1] };
    }
    left -= L;
  }
  return { p: line[0]!, dir: [0, -1] };
}

/** Nearest point of a line to p: the distance to it and the metres along. */
function project(line: Pt[], p: Pt): { d: number; m: number } {
  let best = Infinity, bestM = 0, run = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!, L = dist(a, b);
    const t = L > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (L * L))) : 0;
    const d = Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]);
    if (d < best) { best = d; bestM = run + L * t; }
    run += L;
  }
  return { d: best, m: bestM };
}

function polygonArea(p: Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i]!, b = p[(i + 1) % p.length]!; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}
const centroid = (p: Pt[]): Pt => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];

// ---------------------------------------------------------------------------------------------------------------

interface Node { id: number; x: number; z: number; tags?: Record<string, string> }
interface Way { id: number; nodes: number[]; tags: Record<string, string> }
/** One step along a way from a node to its neighbour. `fwd`: in the way's own node order. */
interface Hop { to: number; way: Way; fwd: boolean; key: string }
/** A street before it has an id. */
interface Raw {
  nodes: number[];
  hops: Hop[];
  a: number | 'edge' | 'deadEnd';   // junction cluster index, or how the end stops
  b: number | 'edge' | 'deadEnd';
}

export function convert(osm: OsmFile, ov: Overrides, sourceFile: string): { world: StreetWorld; report: ConvertReport } {
  const warnings: string[] = [];
  const K = 111320, C = Math.cos(ov.origin.lat * Math.PI / 180);

  // --- Read the map. Overpass lists each node twice (with tags, then bare): keep the tagged copy.
  const nodes = new Map<number, Node>();
  const ways: Way[] = [];
  const seenWay = new Set<number>();
  for (const e of osm.elements) {
    if (e.type === 'node' && e.lat !== undefined && e.lon !== undefined) {
      if (nodes.get(e.id)?.tags) continue;
      nodes.set(e.id, { id: e.id, x: (e.lon - ov.origin.lon) * K * C, z: -(e.lat - ov.origin.lat) * K, tags: e.tags });
    } else if (e.type === 'way' && e.nodes && !seenWay.has(e.id)) {
      // Ways with no tags are kept too: the river's bank lines arrive that way.
      seenWay.add(e.id);
      ways.push({ id: e.id, nodes: e.nodes, tags: e.tags ?? {} });
    }
  }
  ways.sort((a, b) => a.id - b.id);
  const pt = (id: number): Pt => { const n = nodes.get(id); if (!n) throw new Error(`node ${id} is missing from the map file`); return [n.x, n.z]; };
  const has = (id: number): boolean => nodes.has(id);
  const leftOut = new Set((ov.leaveOut ?? []).flatMap((l) => l.ways));
  for (const id of leftOut) if (!ways.some((w) => w.id === id && DRIVE.has(w.tags.highway ?? ''))) throw new Error(`leaveOut: way ${id} is not a street in the map file`);
  const driveWays = ways.filter((w) => DRIVE.has(w.tags.highway ?? '') && w.nodes.every(has) && !leftOut.has(w.id));

  // --- The area. A limit that follows a street is that street's outermost point near each row or column.
  const streetPts = (name: string): Pt[] => driveWays.filter((w) => w.tags.name === name).flatMap((w) => w.nodes.map(pt));
  function limit(l: Limit, axis: 'x' | 'z', sign: 1 | -1): (other: number) => number {
    if ('x' in l) return () => l.x;
    if ('z' in l) return () => l.z;
    // A street limit: `axis` is the coordinate being limited; `sign` +1 keeps the largest value near each row.
    const pts = streetPts(l.street);
    if (!pts.length) throw new Error(`area limit: no street named "${l.street}" in the map file`);
    const main = axis === 'x' ? 0 : 1, cross = 1 - main;
    const sorted = [...pts].sort((p, q) => p[cross]! - q[cross]!);
    return (other: number): number => {
      let best = -Infinity;
      for (const p of sorted) if (Math.abs(p[cross]! - other) < 40) best = Math.max(best, sign * p[main]!);
      if (best > -Infinity) return sign * best + sign * l.margin;
      // Beyond the street's ends: carry its end value on; between points: interpolate.
      const first = sorted[0]!, last = sorted[sorted.length - 1]!;
      if (other <= first[cross]!) return first[main]! + sign * l.margin;
      if (other >= last[cross]!) return last[main]! + sign * l.margin;
      for (let i = 1; i < sorted.length; i++) {
        const p = sorted[i - 1]!, q = sorted[i]!;
        if (other <= q[cross]!) return p[main]! + (q[main]! - p[main]!) * ((other - p[cross]!) / Math.max(1e-9, q[cross]! - p[cross]!)) + sign * l.margin;
      }
      return last[main]! + sign * l.margin;
    };
  }
  const west = limit(ov.area.west, 'x', -1), east = limit(ov.area.east, 'x', 1);
  const north = limit(ov.area.north, 'z', -1), south = limit(ov.area.south, 'z', 1);
  const inCore = (p: Pt, m = 0): boolean => p[0] >= west(p[1]) - m && p[0] <= east(p[1]) + m && p[1] >= north(p[0]) - m && p[1] <= south(p[0]) + m;
  /** The whole named box, backdrop strip included. */
  const inBox = (p: Pt, m = 0): boolean => p[0] >= ov.area.backdropWest - m && p[0] <= east(p[1]) + m && p[1] >= north(p[0]) - m && p[1] <= south(p[0]) + m;
  const inside = (id: number): boolean => inCore(pt(id));

  // --- The street network as hops between neighbouring nodes.
  const adj = new Map<number, Hop[]>();
  const push = (from: number, hop: Hop): void => { const l = adj.get(from); if (l) l.push(hop); else adj.set(from, [hop]); };
  for (const w of driveWays) {
    for (let i = 1; i < w.nodes.length; i++) {
      const a = w.nodes[i - 1]!, b = w.nodes[i]!, key = `${w.id}:${i}`;
      push(a, { to: b, way: w, fwd: true, key });
      push(b, { to: a, way: w, fwd: false, key });
    }
  }
  const oneway = (w: Way): 1 | 0 | -1 => (w.tags.oneway === 'yes' || w.tags.junction === 'roundabout' ? 1 : w.tags.oneway === '-1' ? -1 : 0);
  /** Direction traffic flows along a hop: 1 with it, −1 against it, 0 both ways. */
  const flow = (h: Hop): number => oneway(h.way) * (h.fwd ? 1 : -1);

  // --- Junction nodes: three or more hops meet, or a one-way stretch starts or ends.
  const isBreak = (id: number): boolean => {
    const hops = adj.get(id) ?? [];
    if (hops.length >= 3) return true;
    if (hops.length === 2) return flow(hops[0]!) !== -flow(hops[1]!);
    return false;
  };
  const breaks = [...adj.keys()].filter((id) => inCore(pt(id), 10) && isBreak(id)).sort((a, b) => a - b);
  // Merge break nodes that are close: both sides of a divided road, and its median links, are one junction.
  const parent = new Map<number, number>(breaks.map((id) => [id, id]));
  const find = (a: number): number => { let r = a; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(a, r); return r; };
  for (let i = 0; i < breaks.length; i++) {
    for (let j = i + 1; j < breaks.length; j++) {
      if (dist(pt(breaks[i]!), pt(breaks[j]!)) < ov.merge.junctionRadius) parent.set(find(breaks[i]!), find(breaks[j]!));
    }
  }
  const clusterOf = new Map<number, number>();
  const clusters: number[][] = [];
  const indexOfRoot = new Map<number, number>();
  for (const id of breaks) {
    const root = find(id);
    let idx = indexOfRoot.get(root);
    if (idx === undefined) { idx = clusters.length; clusters.push([]); indexOfRoot.set(root, idx); }
    clusters[idx]!.push(id);
    clusterOf.set(id, idx);
  }

  // --- Streets: walk from each junction node along each hop until the next junction, a dead end or the edge.
  const visited = new Set<string>();
  const raws: Raw[] = [];
  let connectors = 0;
  /** Short links between two nodes of one junction (a median crossing, the inside of a ramp junction). */
  const links: { cluster: number; nodes: number[]; hops: Hop[] }[] = [];
  function walk(start: number, first: Hop, from: Raw['a']): void {
    if (visited.has(first.key)) return;
    const raw: Raw = { nodes: [start], hops: [], a: from, b: 'deadEnd' };
    let hop = first;
    for (;;) {
      visited.add(hop.key);
      raw.hops.push(hop);
      raw.nodes.push(hop.to);
      const c = clusterOf.get(hop.to);
      if (c !== undefined) { raw.b = c; break; }
      if (!inside(hop.to)) { raw.b = 'edge'; break; }
      const next = (adj.get(hop.to) ?? []).filter((h) => h.key !== hop.key);
      if (next.length !== 1) { raw.b = 'deadEnd'; break; }
      hop = next[0]!;
    }
    // A short link between two nodes of the same junction is part of the junction, not a street.
    if (typeof raw.a === 'number' && raw.a === raw.b && lineLength(raw.nodes.map(pt)) < ov.merge.connectorMax) { connectors++; links.push({ cluster: raw.a, nodes: raw.nodes, hops: raw.hops }); return; }
    raws.push(raw);
  }
  for (const id of breaks) for (const hop of adj.get(id) ?? []) walk(id, hop, clusterOf.get(id)!);
  // Streets with no junction at either end: start from dead ends and from the edge.
  for (const id of [...adj.keys()].sort((a, b) => a - b)) {
    if (clusterOf.has(id)) continue;
    const hops = adj.get(id)!;
    if (inside(id) && hops.length === 1) walk(id, hops[0]!, 'deadEnd');
    else if (!inside(id)) for (const hop of hops) if (inside(hop.to) || clusterOf.has(hop.to)) walk(id, hop, 'edge');
  }
  let unvisitedM = 0;
  for (const [id, hops] of adj) for (const h of hops) if (h.fwd && !visited.has(h.key) && inside(id) && inside(h.to)) unvisitedM += dist(pt(id), pt(h.to));

  // --- Sidewalk lines as a point grid: which side of a street has a mapped sidewalk beside it.
  const CELL = 20, grid = new Map<string, Pt[]>();
  const isSidewalk = (w: Way): boolean => w.tags.highway === 'footway' && w.tags.footway === 'sidewalk';
  for (const w of ways) {
    if (!isSidewalk(w) || !w.nodes.every(has)) continue;
    const l = w.nodes.map(pt), L = lineLength(l);
    for (let m = 0; m <= L; m += 5) { const p = along(l, m).p, k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`; const cell = grid.get(k); if (cell) cell.push(p); else grid.set(k, [p]); }
  }
  const walkNear = (p: Pt, r: number): boolean => {
    const cx = Math.floor(p[0] / CELL), cz = Math.floor(p[1] / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get(`${cx + i},${cz + j}`) ?? []) if (dist(p, q) < r) return true;
    return false;
  };
  /** Share of a line that has a mapped sidewalk on its left (side −1) or right (+1). */
  function mappedSide(line: Pt[], side: 1 | -1): number {
    const L = lineLength(line); let hit = 0, n = 0;
    for (let m = 5; m < L; m += 10) {
      const { p, dir } = along(line, m); n++;
      // Right of travel is (−dz, dx) with x east and z south.
      for (const off of [9, 12, 15]) if (walkNear([p[0] - dir[1] * off * side, p[1] + dir[0] * off * side], 5)) { hit++; break; }
    }
    return n ? hit / n : 0;
  }

  // --- Zones.
  const zoneFor = (maxspeed: number | undefined, mid: Pt): string | undefined => {
    if (maxspeed === undefined) return undefined;
    for (const z of ov.zones) {
      const [x0, z0, x1, z1] = z.match.box;
      if (maxspeed <= z.match.maxspeedAtMost && mid[0] >= x0 && mid[0] <= x1 && mid[1] >= z0 && mid[1] <= z1) return z.id;
    }
    return undefined;
  };

  // --- Turn each raw street into a Street, oriented so one-way traffic runs a to b.
  const D = ov.defaults;
  interface Built { street: Street; raw: Raw; nodes: number[]; ways: Set<number>; endWay: { a: number; b: number } }
  const built: Built[] = [];
  for (const raw of raws) {
    const flows = raw.hops.map(flow);
    const against = flows.some((f) => f < 0);
    if (against && flows.some((f) => f > 0)) warnings.push(`street through way ${raw.hops[0]!.way.id} changes one-way direction without a junction`);
    const hops = against ? [...raw.hops].reverse() : raw.hops;
    const ids = against ? [...raw.nodes].reverse() : raw.nodes;
    const line = ids.map(pt);
    const isOneway = flows.some((f) => f !== 0);
    // Group consecutive hops of the same way into pieces.
    const pieces: StreetPiece[] = [];
    let m = 0;
    for (let i = 0; i < hops.length;) {
      const way = hops[i]!.way;
      // `rel`: the way's own direction against the street's a-to-b direction.
      const rel = (hops[i]!.fwd ? 1 : -1) * (against ? -1 : 1);
      let j = i, len = 0;
      while (j < hops.length && hops[j]!.way === way) { len += dist(line[j]!, line[j + 1]!); j++; }
      pieces.push(piece(way, rel === 1, isOneway, m, m + len, line.slice(i, j + 1)));
      m += len; i = j;
    }
    const longest = pieces.reduce((p, q) => (q.to - q.from > p.to - p.from ? q : p));
    const end = (e: Raw['a']): StreetEnd => (typeof e === 'number' ? { junction: String(e) } : { end: e });
    built.push({
      street: { id: '', name: longest.name, cls: longest.cls, line: line.map((p): Pt => [r2(p[0]), r2(p[1])]), length: r2(m), oneway: isOneway, a: end(against ? raw.b : raw.a), b: end(against ? raw.a : raw.b), pieces },
      raw, nodes: ids, ways: new Set(hops.map((h) => h.way.id)), endWay: { a: hops[0]!.way.id, b: hops[hops.length - 1]!.way.id },
    });
  }

  function piece(way: Way, same: boolean, isOneway: boolean, from: number, to: number, line: Pt[]): StreetPiece {
    const t = way.tags, cls = t.highway as StreetClass;
    const num = (k: string): number | undefined => { const v = parseFloat(t[k] ?? ''); return Number.isFinite(v) ? v : undefined; };
    // Lanes.
    let fwd: number, back: number, lanesSrc: Source = 'osm';
    const total = num('lanes'), lf = num('lanes:forward'), lb = num('lanes:backward');
    if (isOneway) { fwd = total ?? (D.lanesEachWay[cls] ?? 1); back = 0; if (total === undefined) lanesSrc = 'default'; }
    else if (lf !== undefined && lb !== undefined) { fwd = same ? lf : lb; back = same ? lb : lf; }
    else if (total !== undefined) { const b = Math.max(1, Math.floor(total / 2)), f = Math.max(1, total - b); fwd = same ? f : b; back = same ? b : f; }
    else { fwd = back = D.lanesEachWay[cls] ?? 1; lanesSrc = 'default'; }
    // Width.
    const w = num('width');
    // One side of a divided road is only its own lanes wide.
    const width = w ?? (isOneway ? fwd * D.onewayLaneWidth : Math.max(D.width[cls] ?? D.width.residential ?? 9, (fwd + back) * D.laneWidthMin));
    // Speed and zone.
    const ms = num('maxspeed'), mid = along(line, lineLength(line) / 2).p;
    const zone = zoneFor(ms, mid);
    const speedKmh = zone !== undefined || ms === undefined ? D.speedKmh : ms;
    // Parking. Sides are the way's own left and right; swap them when the street runs the other way.
    const park = (side: 'left' | 'right'): ParkingSide | undefined => {
      const v = t[`parking:${side}`] ?? t['parking:both'] ?? (t['parking:lane'] === 'both' || t['parking:lane'] === side ? 'lane' : undefined) ?? t[`parking:lane:${side}`] ?? t['parking:lane:both'];
      if (v === undefined) return undefined;
      return v === 'no' || v === 'separate' || v === 'no_parking' || v === 'no_stopping' ? 'none' : 'parallel';
    };
    const pl = park('left'), pr = park('right');
    const parkingSrc: Source = pl !== undefined || pr !== undefined ? 'osm' : 'default';
    const parkDefault: ParkingSide = D.parkingClasses.includes(cls) ? 'parallel' : 'none';
    // Sidewalks: a tag, or a sidewalk line mapped beside the street, or the default (both sides).
    const walkTag = (side: 'left' | 'right'): boolean | undefined => {
      const v = t[`sidewalk:${side}`] ?? t['sidewalk:both'] ?? (t.sidewalk === 'both' ? 'yes' : t.sidewalk === side ? 'yes' : t.sidewalk === 'no' || t.sidewalk === 'none' ? 'no' : t.sidewalk !== undefined ? 'no' : undefined);
      return v === undefined ? undefined : v !== 'no';
    };
    const wl = walkTag('left'), wr = walkTag('right');
    const mappedL = mappedSide(line, same ? -1 : 1) > 0.6, mappedR = mappedSide(line, same ? 1 : -1) > 0.6;
    const sidewalkSrc: Source = wl !== undefined || wr !== undefined || mappedL || mappedR ? 'osm' : 'default';
    const sides = { parkL: pl ?? parkDefault, parkR: pr ?? parkDefault, walkL: wl ?? (sidewalkSrc === 'osm' ? mappedL : true), walkR: wr ?? (sidewalkSrc === 'osm' ? mappedR : true) };
    const out: StreetPiece = {
      from: r2(from), to: r2(to), osmWay: way.id, name: t.name ?? `(unnamed ${cls})`, cls, lanesFwd: fwd, lanesBack: back, width: r2(width), speedKmh,
      parkingLeft: same ? sides.parkL : sides.parkR, parkingRight: same ? sides.parkR : sides.parkL,
      sidewalkLeft: same ? sides.walkL : sides.walkR, sidewalkRight: same ? sides.walkR : sides.walkL,
      src: { lanes: lanesSrc, width: w !== undefined ? 'osm' : 'default', speed: ms !== undefined && zone === undefined ? 'osm' : zone !== undefined ? 'osm' : 'default', parking: parkingSrc, sidewalk: sidewalkSrc },
    };
    if (zone !== undefined) out.zone = zone;
    const tl = same ? (t['turn:lanes'] ?? t['turn:lanes:forward']) : t['turn:lanes:backward'];
    if (tl !== undefined) out.turnLanes = tl;
    return out;
  }

  // --- Ids. Streets: name plus a number, counted west to east then north to south. Stable while the map is.
  const midOf = (b: Built): Pt => along(b.street.line, b.street.length / 2).p;
  const order = [...built].sort((p, q) => {
    if (p.street.name !== q.street.name) return p.street.name < q.street.name ? -1 : 1;
    const a = midOf(p), b = midOf(q);
    return a[0] - b[0] || a[1] - b[1] || p.nodes[0]! - q.nodes[0]!;
  });
  const perName: Record<string, number> = {};
  for (const b of order) { count(perName, b.street.name); b.street.id = `${slug(b.street.name)}-${pad(perName[b.street.name]!, 2)}`; }
  const streets = order.map((b) => b.street);
  const streetById = new Map(streets.map((s) => [s.id, s]));

  // --- Junctions.
  const signalNodes: Node[] = [], stopNodes: Node[] = [], yieldNodes: Node[] = [], crossingNodes: Node[] = [];
  for (const n of [...nodes.values()].sort((a, b) => a.id - b.id)) {
    const h = n.tags?.highway;
    if (h === 'traffic_signals') signalNodes.push(n); else if (h === 'stop') stopNodes.push(n); else if (h === 'give_way') yieldNodes.push(n); else if (h === 'crossing') crossingNodes.push(n);
  }
  const centres: Pt[] = clusters.map((ids) => centroid(ids.map(pt)));
  /** Each control node belongs to the nearest junction within reach. */
  const nearestCluster = (n: Node): number | undefined => {
    let best: number | undefined, bd = ov.merge.controlRadius;
    centres.forEach((c, i) => { const d = dist(c, [n.x, n.z]); if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const controlAt = clusters.map(() => ({ signals: 0, stops: [] as Node[], yields: [] as Node[] }));
  for (const n of signalNodes) { const c = nearestCluster(n); if (c !== undefined) controlAt[c]!.signals++; }
  for (const n of stopNodes) { const c = nearestCluster(n); if (c !== undefined) controlAt[c]!.stops.push(n); }
  for (const n of yieldNodes) { const c = nearestCluster(n); if (c !== undefined) controlAt[c]!.yields.push(n); }

  const rawJunctions = clusters.map((ids, ci) => {
    const centre = centres[ci]!;
    const arms: (JunctionArm & { nodes: number[]; ways: Set<number>; node: number; way: number })[] = [];
    for (const b of order) {
      for (const end of ['a', 'b'] as const) {
        const e = b.street[end];
        if (!('junction' in e) || e.junction !== String(ci)) continue;
        const l = b.street.line, L = b.street.length;
        const near = end === 'a' ? l[0]! : l[l.length - 1]!, far = along(l, end === 'a' ? Math.min(15, L) : Math.max(0, L - 15)).p;
        arms.push({
          street: b.street.id, end, name: b.street.name, cls: b.street.cls, bearing: Math.round(bearing(near, far)) % 360,
          in: !b.street.oneway || end === 'b', out: !b.street.oneway || end === 'a', control: 'free', nodes: b.nodes, ways: b.ways,
          node: end === 'a' ? b.nodes[0]! : b.nodes[b.nodes.length - 1]!, way: b.endWay[end],
        });
      }
    }
    arms.sort((p, q) => p.bearing - q.bearing || (p.street < q.street ? -1 : 1));
    // Both sides of a divided road count as one leg.
    const legs: { name: string; bearing: number }[] = [];
    for (const a of arms) if (!legs.some((l) => l.name === a.name && angleDiff(l.bearing, a.bearing) < 25)) legs.push({ name: a.name, bearing: a.bearing });
    return { ci, ids, centre, arms, legs: legs.length };
  }).filter((j) => j.arms.length > 0);

  // Junction ids from the street names; where the same streets meet twice, numbered west to east, north to south.
  const jName = (j: (typeof rawJunctions)[number]): string => [...new Set(j.arms.map((a) => a.name))].sort().join(' / ');
  const jOrder = [...rawJunctions].sort((p, q) => { const a = jName(p), b = jName(q); return a !== b ? (a < b ? -1 : 1) : p.centre[0] - q.centre[0] || p.centre[1] - q.centre[1]; });
  const nameTotal: Record<string, number> = {}, nameSeen: Record<string, number> = {};
  for (const j of jOrder) count(nameTotal, jName(j));
  const idOfCluster = new Map<number, string>();
  const junctions: Junction[] = [];
  const usedOverrides = new Set<string>();
  let turnRulesSkipped = 0;
  const armsOf = new Map<string, (typeof rawJunctions)[number]['arms']>();

  for (const j of jOrder) {
    const name = jName(j);
    count(nameSeen, name);
    const id = slug(name.replace(/ \/ /g, ' x ')) + (nameTotal[name]! > 1 ? `-${nameSeen[name]}` : '');
    idOfCluster.set(j.ci, id);
    const c = controlAt[j.ci]!;
    const rank = (a: JunctionArm): number => RANK[a.cls] ?? 1;
    const top = Math.max(...j.arms.map(rank));
    const inArms = j.arms.filter((a) => a.in);
    const isLink = (a: JunctionArm): boolean => a.cls.endsWith('_link');
    let control: JunctionControl, src: Source = 'osm', note: string | undefined;
    const names = new Set(j.arms.map((a) => a.name));

    const signOn = (list: Node[], kind: 'stop' | 'yield'): boolean => {
      // The sign's node lies on the approach it faces, when the mapper put it there.
      let placed = false;
      for (const n of list) for (const a of inArms) if (a.nodes.includes(n.id) && !j.ids.includes(n.id)) { a.control = kind; placed = true; }
      if (placed) return true;
      // Or the sign sits on the junction's own node with the compass direction of the traffic it faces.
      for (const n of list) for (const word of (n.tags?.direction ?? '').toLowerCase().split(';')) {
        const head = COMPASS[word.trim()];
        if (head === undefined) continue;
        for (const a of inArms) if (angleDiff((a.bearing + 180) % 360, head) < 50) { a.control = kind; placed = true; }
      }
      return placed;
    };
    /** A sign whose approach cannot be told: put it on the smaller street, or failing that on every approach, and ask for a check. */
    const guess = (kind: 'stop' | 'yield'): void => {
      const minor = minorArms();
      for (const a of minor.length ? minor : inArms) a.control = kind;
      src = 'default';
      note = `The map has a ${kind} sign here but not which approach it faces; ${minor.length ? 'the smaller street' : 'every approach'} assumed.`;
    };
    const minorArms = (): JunctionArm[] => {
      const lower = inArms.filter((a) => rank(a) < top);
      if (lower.length) return lower;
      // All the same class: the stem of a T (the street with no partner opposite).
      return inArms.filter((a) => !j.arms.some((b) => b !== a && b.name === a.name && angleDiff(a.bearing, b.bearing) > 120));
    };

    if (c.signals > 0) {
      control = 'signal';
      for (const a of inArms) a.control = 'signal';
      if (c.stops.some((n) => n.tags?.stop === 'all')) note = 'The map has both signals and an all-way stop here; signals assumed.';
    } else if (c.stops.some((n) => n.tags?.stop === 'all')) {
      control = 'allWay';
      for (const a of inArms) a.control = 'stop';
    } else if (c.stops.length > 0) {
      control = 'stop';
      if (!signOn(c.stops, 'stop')) guess('stop');
    } else if (c.yields.length > 0) {
      control = 'yield';
      if (!signOn(c.yields, 'yield')) guess('yield');
    } else if (names.size === 1 || j.legs < 3 || new Set(inArms.map((a) => a.name)).size <= 1) {
      // One street splitting into a divided road, a one-way stretch starting, or a road that only leaves
      // (a slip lane's exit): nobody has to give way, so it is not an intersection.
      control = 'none';
    } else {
      src = 'default';
      const links = inArms.filter(isLink);
      const lower = inArms.filter((a) => rank(a) < top && !isLink(a));
      if (lower.length) { control = 'stop'; for (const a of lower) a.control = 'stop'; for (const a of links) a.control = 'yield'; }
      else if (links.length) { control = 'yield'; for (const a of links) a.control = 'yield'; }
      else { control = 'uncontrolled'; for (const a of inArms) a.control = 'uncontrolled'; }
    }

    const o = ov.junctions[id];
    if (o) {
      usedOverrides.add(id);
      control = o.control; src = 'override'; note = o.note ?? note;
      const all: ArmControl = o.control === 'signal' ? 'signal' : o.control === 'allWay' ? 'stop' : o.control === 'uncontrolled' ? 'uncontrolled' : 'free';
      for (const a of inArms) a.control = all;
      if (o.control === 'stop' || o.control === 'yield') {
        if (!o.on?.length) throw new Error(`override for junction "${id}": a ${o.control} needs "on": the streets that face the sign`);
        for (const n of o.on) if (!names.has(n) && !inArms.some((x) => x.street === n)) throw new Error(`override for junction "${id}": no arm named "${n}" (arms: ${[...names].join(', ')}; or a street id: ${inArms.map((x) => x.street).join(', ')})`);
        for (const a of inArms) if (o.on.includes(a.name) || o.on.includes(a.street)) a.control = o.control;
      }
    }
    for (const a of j.arms) if (!a.in) a.control = 'free';

    const radius = Math.max(0, ...j.ids.map((n) => dist(pt(n), j.centre)));
    const out: Junction = {
      id, name, x: r2(j.centre[0]), z: r2(j.centre[1]), radius: r2(radius), legs: j.legs, control, controlSrc: src, needsCheck: src === 'default',
      arms: j.arms.map((a): JunctionArm => ({ street: a.street, end: a.end, name: a.name, cls: a.cls, bearing: a.bearing, in: a.in, out: a.out, control: a.control })),
      moves: [], turns: [], osmNodes: [...j.ids].sort((a, b) => a - b),
    };
    if (note !== undefined) out.note = note;
    junctions.push(out);
    armsOf.set(id, j.arms);
  }
  for (const id of Object.keys(ov.junctions)) if (!usedOverrides.has(id)) throw new Error(`override for junction "${id}": no junction has that id. Ids are listed in the junction report.`);
  for (const s of streets) for (const end of ['a', 'b'] as const) { const e = s[end]; if ('junction' in e) e.junction = idOfCluster.get(Number(e.junction))!; }
  const junctionById = new Map(junctions.map((j) => [j.id, j]));

  // --- Turn restrictions (from way, via node, to way).
  const relations = osm.elements.filter((e) => e.type === 'relation' && e.tags?.type === 'restriction').sort((a, b) => a.id - b.id);
  for (const r of relations) {
    const tag = r.tags!.restriction ?? '';
    const from = r.members?.find((m) => m.role === 'from' && m.type === 'way'), to = r.members?.find((m) => m.role === 'to' && m.type === 'way');
    const via = r.members?.find((m) => m.role === 'via' && m.type === 'node');
    const ci = via ? clusterOf.get(via.ref) : undefined;
    const jid = ci !== undefined ? idOfCluster.get(ci) : undefined;
    if (!from || !to || !jid || !/^(no|only)_/.test(tag)) { if (via && has(via.ref) && inside(via.ref)) turnRulesSkipped++; continue; }
    const arms = armsOf.get(jid)!;
    const fa = arms.find((a) => a.in && a.ways.has(from.ref)), ta = arms.find((a) => a.out && a.ways.has(to.ref) && a !== fa) ?? arms.find((a) => a.out && a.ways.has(to.ref));
    if (!fa || !ta) { turnRulesSkipped++; continue; }
    const rule: TurnRule = { from: fa.street, to: ta.street, rule: tag.startsWith('no') ? 'no' : 'only', osm: tag };
    const list = junctionById.get(jid)!.turns;
    if (!list.some((t) => t.from === rule.from && t.to === rule.to && t.rule === rule.rule)) list.push(rule);
  }

  // --- Movements: which street leads to which through each junction. Follow the map's own links inside the junction
  // (so a left turn across a median, or a path through a ramp junction, exists only if the map connects it), obeying
  // one-ways and every turn restriction on the way, including those on a merged junction's inner nodes.
  const restrAt = new Map<number, { from: number; to: number; only: boolean }[]>();
  for (const r of relations) {
    const tag = r.tags!.restriction ?? '';
    const from = r.members?.find((m) => m.role === 'from' && m.type === 'way'), to = r.members?.find((m) => m.role === 'to' && m.type === 'way');
    const via = r.members?.find((m) => m.role === 'via' && m.type === 'node');
    if (!from || !to || !via || !/^(no|only)_/.test(tag)) continue;
    const list = restrAt.get(via.ref) ?? [];
    list.push({ from: from.ref, to: to.ref, only: tag.startsWith('only') });
    restrAt.set(via.ref, list);
  }
  const mayTurn = (lastWay: number, node: number, toWay: number): boolean => {
    const rs = (restrAt.get(node) ?? []).filter((r) => r.from === lastWay);
    const only = rs.filter((r) => r.only);
    if (only.length && !only.some((r) => r.to === toWay)) return false;
    return !rs.some((r) => !r.only && r.to === toWay);
  };
  for (const j of jOrder) {
    const out = junctionById.get(idOfCluster.get(j.ci)!)!;
    const inner = links.filter((l) => l.cluster === j.ci);
    const seen = new Set<string>();
    for (const arm of j.arms) {
      if (!arm.in) continue;
      const visit = (node: number, lastWay: number, visited: Set<number>): void => {
        for (const ex of j.arms) {
          if (!ex.out || ex.node !== node || ex === arm) continue;
          // A U-turn round the median, or a hairpin back down a road that forks off at a sharp angle.
          if (angleDiff(ex.bearing, arm.bearing) < (ex.name === arm.name ? 35 : 25)) continue;
          if (!mayTurn(lastWay, node, ex.way)) continue;
          const key = `${arm.street}|${ex.street}`;
          if (!seen.has(key)) { seen.add(key); out.moves.push({ from: arm.street, to: ex.street }); }
        }
        for (const l of inner) {
          for (const rev of [false, true]) {
            const first = rev ? l.nodes[l.nodes.length - 1]! : l.nodes[0]!, last = rev ? l.nodes[0]! : l.nodes[l.nodes.length - 1]!;
            if (first !== node || visited.has(last)) continue;
            // One-way links are followed only with the flow.
            if (l.hops.some((h) => flow(h) * (rev ? -1 : 1) < 0)) continue;
            const firstWay = (rev ? l.hops[l.hops.length - 1]! : l.hops[0]!).way.id, lastWay2 = (rev ? l.hops[0]! : l.hops[l.hops.length - 1]!).way.id;
            if (!mayTurn(lastWay, node, firstWay)) continue;
            visit(last, lastWay2, new Set([...visited, last]));
          }
        }
      };
      visit(arm.node, arm.way, new Set([arm.node]));
    }
  }

  // --- Which street a map node lies on (for back lanes and crossings).
  const nodeOnStreet = new Map<number, { street: string; m: number }>();
  for (const b of order) { let m = 0; b.nodes.forEach((id, i) => { if (i > 0) m += dist(pt(b.nodes[i - 1]!), pt(id)); if (!nodeOnStreet.has(id)) nodeOnStreet.set(id, { street: b.street.id, m: r2(m) }); }); }
  const round = (l: Pt[]): Pt[] => l.map((p): Pt => [r2(p[0]), r2(p[1])]);
  const anyInside = (w: Way, m = 0): boolean => w.nodes.every(has) && w.nodes.some((id) => inCore(pt(id), m));

  // --- Back lanes.
  const backLanes: BackLane[] = [];
  for (const w of ways) {
    if (w.tags.highway !== 'service' || w.tags.service !== 'alley' || !anyInside(w)) continue;
    const joins: BackLane['joins'] = [];
    w.nodes.forEach((id, at) => { const s = nodeOnStreet.get(id); if (s) joins.push({ at, street: s.street, m: s.m }); });
    const line = w.nodes.map(pt);
    backLanes.push({ id: `lane-${pad(backLanes.length + 1, 3)}`, line: round(line), length: r2(lineLength(line)), osmWay: w.id, joins });
  }

  // --- Sidewalks, crossings and paths: kept for the people network.
  const walks: Walk[] = [];
  for (const w of ways) {
    const h = w.tags.highway ?? '';
    if (!['footway', 'path', 'cycleway', 'steps', 'pedestrian'].includes(h) || !anyInside(w, 20)) continue;
    const kind: Walk['kind'] = isSidewalk(w) ? 'sidewalk' : w.tags.footway === 'crossing' || w.tags.path === 'crossing' || w.tags.cycleway === 'crossing' ? 'crossing' : 'path';
    const walk: Walk = { kind, line: round(w.nodes.map(pt)), osmWay: w.id };
    if (kind === 'crossing') {
      walk.signals = w.tags['crossing:signals'] === 'yes' || w.tags.crossing === 'traffic_signals';
      walk.marked = walk.signals || (w.tags['crossing:markings'] !== undefined && w.tags['crossing:markings'] !== 'no') || w.tags.crossing === 'marked' || w.tags.crossing === 'zebra';
    }
    walks.push(walk);
  }
  const crossings: CrossingPoint[] = [];
  for (const n of crossingNodes) {
    const p: Pt = [n.x, n.z];
    if (!inCore(p, 20)) continue;
    const t = n.tags!;
    const kind: CrossingPoint['kind'] = t['crossing:signals'] === 'yes' || t.crossing === 'traffic_signals' ? 'signal' : (t['crossing:markings'] !== undefined && t['crossing:markings'] !== 'no') || t.crossing === 'marked' || t.crossing === 'uncontrolled' || t.crossing === 'zebra' ? 'marked' : 'unmarked';
    const c: CrossingPoint = { x: r2(n.x), z: r2(n.z), kind };
    const s = nodeOnStreet.get(n.id);
    if (s) { c.street = s.street; c.m = s.m; }
    let best: Junction | undefined, bd = ov.merge.controlRadius;
    for (const j of junctions) { const d = dist(p, [j.x, j.z]); if (d < bd) { bd = d; best = j; } }
    if (best) c.junction = best.id;
    crossings.push(c);
  }

  // --- Buildings.
  const segs: { a: Pt; b: Pt; street: string }[] = [];
  for (const s of streets) for (let i = 1; i < s.line.length; i++) segs.push({ a: s.line[i - 1]!, b: s.line[i]!, street: s.id });
  const nearestStreet = (p: Pt): string | undefined => {
    let best: string | undefined, bd = 80;
    for (const s of segs) { const d = project([s.a, s.b], p).d; if (d < bd) { bd = d; best = s.street; } }
    return best;
  };
  const buildings: Building[] = [];
  for (const w of ways) {
    const kindTag = w.tags.building;
    if (kindTag === undefined || !w.nodes.every(has) || w.nodes.length < 4 || w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue;
    const poly = w.nodes.slice(0, -1).map(pt), c = centroid(poly);
    if (!inBox(c, ov.area.backdropMargin)) continue;
    const area = polygonArea(poly);
    const backdrop = !inCore(c);
    const kind: Building['kind'] = w.id === ov.examCentre.osmWay ? 'examCentre' : kindTag === 'house' || kindTag === 'detached' || kindTag === 'residential' || kindTag === 'semidetached_house' ? 'house'
      : ['garage', 'garages', 'shed', 'outbuilding', 'carport'].includes(kindTag) ? 'garage' : 'block';
    const b: Building = { osmWay: w.id, kind, osmKind: kindTag, poly: round(poly), area: r2(area), backdrop };
    if (kind === 'block' || kind === 'examCentre') {
      const levels = parseFloat(w.tags['building:levels'] ?? ''), height = parseFloat(w.tags.height ?? '');
      const guess = (D.storeysByArea.find(([max]) => area <= max) ?? D.storeysByArea[D.storeysByArea.length - 1]!)[1];
      b.levels = Number.isFinite(levels) ? levels : Number.isFinite(height) ? Math.max(1, Math.round(height / D.storeyHeight)) : guess;
      b.height = Number.isFinite(height) ? height : r2(b.levels * D.storeyHeight);
      b.heightSrc = Number.isFinite(levels) || Number.isFinite(height) ? 'osm' : 'default';
    }
    if (!backdrop) { const s = nearestStreet(c); if (s !== undefined) b.street = s; }
    if (kind === 'examCentre') b.label = ov.examCentre.label;
    buildings.push(b);
  }

  // --- Parks, parking lots, school grounds, trees, the river's banks, roads beyond the edge.
  const areas: Area[] = [];
  for (const w of ways) {
    if (!w.nodes.every(has) || w.nodes.length < 4 || w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue;
    const t = w.tags;
    const kind: Area['kind'] | undefined = t.leisure === 'park' || t.leisure === 'playground' || t.landuse === 'recreation_ground' ? 'park' : t.amenity === 'parking' ? 'parking'
      : t.amenity === 'school' || t.amenity === 'college' || t.amenity === 'kindergarten' ? 'school' : undefined;
    if (!kind) continue;
    const poly = w.nodes.slice(0, -1).map(pt);
    if (!inBox(centroid(poly), ov.area.backdropMargin)) continue;
    const a: Area = { kind, poly: round(poly) };
    if (t.name !== undefined) a.name = t.name;
    areas.push(a);
  }
  const trees: Pt[] = [];
  for (const n of [...nodes.values()].sort((a, b) => a.id - b.id)) if (n.tags?.natural === 'tree' && inBox([n.x, n.z], ov.area.backdropMargin)) trees.push([r2(n.x), r2(n.z)]);
  // The river's bank and island lines come as ways with no tags of ours (the query takes them from the river relation).
  const KEYS = ['highway', 'building', 'amenity', 'landuse', 'leisure', 'natural', 'waterway', 'railway', 'construction', 'barrier'];
  const water: Pt[][] = [];
  for (const w of ways) {
    if (KEYS.some((k) => w.tags[k] !== undefined) && w.tags.natural !== 'water') continue;
    const line = w.nodes.filter(has).map(pt);
    if (line.length < 2) continue;
    const eastSide = line.filter((p) => p[0] >= east(p[1]) - 60).length;
    if (eastSide < 0.9 * line.length || !line.some((p) => inBox(p, 400))) continue;
    water.push(round(line));
  }
  const usedWays = new Set<number>(order.flatMap((b) => [...b.ways]));
  const backdropRoads: StreetWorld['backdropRoads'] = [];
  for (const w of driveWays) {
    if (usedWays.has(w.id) || !w.nodes.some((id) => inBox(pt(id), ov.area.backdropMargin))) continue;
    backdropRoads.push({ name: w.tags.name ?? '', cls: w.tags.highway!, line: round(w.nodes.map(pt)) });
  }

  // --- The outline of the driveable area, for drawing.
  const outline: Pt[] = [];
  {
    const zs: number[] = [], xs: number[] = [];
    const zLo = Math.min(...streets.flatMap((s) => s.line.map((p) => p[1]))), zHi = Math.max(...streets.flatMap((s) => s.line.map((p) => p[1])));
    const xLo = Math.min(...streets.flatMap((s) => s.line.map((p) => p[0]))), xHi = Math.max(...streets.flatMap((s) => s.line.map((p) => p[0])));
    for (let z = zLo; z <= zHi; z += 25) zs.push(z);
    for (let x = xLo; x <= xHi; x += 25) xs.push(x);
    const clampZ = (x: number, z: number): number => Math.max(north(x), Math.min(south(x), z));
    for (const x of xs) if (x >= west(north(x)) && x <= east(north(x))) outline.push([r2(x), r2(north(x))]);
    for (const z of zs) outline.push([r2(east(z)), r2(clampZ(east(z), z))]);
    for (const x of [...xs].reverse()) if (x >= west(south(x)) && x <= east(south(x))) outline.push([r2(x), r2(south(x))]);
    for (const z of [...zs].reverse()) outline.push([r2(west(z)), r2(clampZ(west(z), z))]);
  }

  // --- The boundary: the same edges pushed out by `boundaryMargin`. The player's car is stopped there.
  const boundary: Pt[] = [];
  {
    const M = ov.area.boundaryMargin;
    const zLo = Math.min(...outline.map((p) => p[1])) - M, zHi = Math.max(...outline.map((p) => p[1])) + M;
    const xLo = Math.min(...outline.map((p) => p[0])) - M, xHi = Math.max(...outline.map((p) => p[0])) + M;
    const N = (x: number): number => north(x) - M, S = (x: number): number => south(x) + M, Wl = (z: number): number => west(z) - M, El = (z: number): number => east(z) + M;
    const clampZ = (x: number, z: number): number => Math.max(N(x), Math.min(S(x), z));
    const xs: number[] = [], zs: number[] = [];
    for (let x = xLo; x <= xHi; x += 25) xs.push(x);
    for (let z = zLo; z <= zHi; z += 25) zs.push(z);
    for (const x of xs) if (x >= Wl(N(x)) && x <= El(N(x))) boundary.push([r2(x), r2(N(x))]);
    for (const z of zs) boundary.push([r2(El(z)), r2(clampZ(El(z), z))]);
    for (const x of [...xs].reverse()) if (x >= Wl(S(x)) && x <= El(S(x))) boundary.push([r2(x), r2(S(x))]);
    for (const z of [...zs].reverse()) boundary.push([r2(Wl(z)), r2(clampZ(Wl(z), z))]);
  }
  // --- Street lamps the map has (`highway=street_lamp`), inside the area.
  const lamps: Pt[] = [];
  for (const n of [...nodes.values()].sort((a, b) => a.id - b.id)) if (n.tags?.highway === 'street_lamp' && inCore([n.x, n.z], ov.area.boundaryMargin)) lamps.push([r2(n.x), r2(n.z)]);

  // --- Where the test starts: one value in the overrides (`start.near`), snapped to the curb of the named street.
  type Snap = { street: Street; m: number; d: number };
  /** Streets of that name near the point, nearest first: both sides of a divided road are candidates. */
  const snapAll = (name: string, near: Pt): Snap[] => {
    const all: Snap[] = [];
    for (const s of streets) {
      if (!s.pieces.some((p) => p.name === name)) continue;
      const pr = project(s.line, near);
      all.push({ street: s, m: pr.m, d: pr.d });
    }
    if (!all.length) throw new Error(`no street named "${name}" in the driveable area`);
    all.sort((p, q) => p.d - q.d);
    return all.filter((s) => s.d <= all[0]!.d + 30);
  };
  const snap = (name: string, near: Pt): Snap => snapAll(name, near)[0]!;
  const pieceAt = (s: Street, m: number): StreetPiece => s.pieces.find((p) => m <= p.to) ?? s.pieces[s.pieces.length - 1]!;
  let start: StartPoint;
  {
    const s = snap(ov.start.on, ov.start.near);
    const { p, dir } = along(s.street.line, s.m);
    // Park on the side the point is on: right of travel when the street's direction puts it there, else turn round.
    const rightX = -dir[1], rightZ = dir[0];
    const side = (ov.start.near[0] - p[0]) * rightX + (ov.start.near[1] - p[1]) * rightZ >= 0 ? 1 : -1;
    if (side < 0 && s.street.oneway) warnings.push(`start: "${ov.start.on}" is one-way and the start point is on its left; starting on the left curb`);
    const flip = side < 0 && !s.street.oneway;
    const pc = pieceAt(s.street, s.m);
    const off = pc.width / 2 - ov.start.curbGap;
    const d: Pt = flip ? [-dir[0], -dir[1]] : dir;
    const keep = flip ? 1 : side;   // which side of the (possibly flipped) direction the curb is on
    start = { street: s.street.id, m: r2(s.m), x: r2(p[0] + -d[1] * off * keep), z: r2(p[1] + d[0] * off * keep), heading: Math.round(Math.atan2(d[0], -d[1]) * 1e4) / 1e4 };
  }

  // --- The route: the shortest legal way through the points in the overrides, in order.
  let route: Route | undefined;
  let routeJunctions: ConvertReport['routeJunctions'];
  if (ov.route) {
    const idx = new Map(streets.map((s, i) => [s.id, i]));
    const N = streets.length;
    const state = (i: number, dir: 1 | -1): number => i * 2 + (dir === 1 ? 0 : 1);
    const legal = (s: Street, dir: 1 | -1): boolean => dir === 1 || !s.oneway;
    const nextStates = (st: number): number[] => {
      const s = streets[st >> 1]!, dir = st % 2 === 0 ? 1 : -1;
      const e = dir === 1 ? s.b : s.a;
      if (!('junction' in e)) return [];
      const j = junctionById.get(e.junction)!;
      const out: number[] = [];
      for (const a of j.arms) {
        if (!a.out) continue;
        if (a.street === s.id && a.end === (dir === 1 ? 'b' : 'a')) continue;                       // no U-turn onto the same street
        if (a.name === s.name && angleDiff(a.bearing, j.arms.find((b) => b.street === s.id && b.end === (dir === 1 ? 'b' : 'a'))!.bearing) < 25) continue;   // nor onto the other side of a divided road
        if (!j.moves.some((m) => m.from === s.id && m.to === a.street)) continue;
        out.push(state(idx.get(a.street)!, a.end === 'a' ? 1 : -1));
      }
      return out;
    };
    /** Shortest path from just after `from` to each state: cost is the length of every street entered. */
    const search = (from: number): { cost: Float64Array; prev: Int32Array } => {
      const cost = new Float64Array(N * 2).fill(Infinity), prev = new Int32Array(N * 2).fill(-1), done = new Uint8Array(N * 2);
      const open: number[] = [];
      for (const n of nextStates(from)) { const c = streets[n >> 1]!.length; if (c < cost[n]!) { cost[n] = c; prev[n] = from; open.push(n); } }
      while (open.length) {
        let bi = 0;
        for (let i = 1; i < open.length; i++) if (cost[open[i]!]! < cost[open[bi]!]!) bi = i;
        const u = open.splice(bi, 1)[0]!;
        if (done[u]) continue;
        done[u] = 1;
        for (const n of nextStates(u)) { const c = cost[u]! + streets[n >> 1]!.length; if (c < cost[n]!) { cost[n] = c; prev[n] = u; open.push(n); } }
      }
      return { cost, prev };
    };
    const startId = start.street;
    // The first and last points are the start itself; the others may lie on either side of a divided road.
    const via = ov.route.via.map((v, i) => ({ v, at: snap(v.on, v.near), cands: i === 0 || i === ov.route!.via.length - 1 ? snapAll(v.on, v.near).filter((s) => s.street.id === startId) : snapAll(v.on, v.near) }));
    if (!via[0]!.cands.length || !via[via.length - 1]!.cands.length) throw new Error('route: the first and last points must be on the start street, at the start');
    // Pick a direction on each via street so the whole loop is shortest (a short dynamic programme).
    type Cand = { st: number; cost: number; path: number[] };
    const startDir: 1 | -1 = Math.abs(Math.atan2(along(streetById.get(startId)!.line, start.m).dir[0], -along(streetById.get(startId)!.line, start.m).dir[1]) - start.heading) < 1 ? 1 : -1;
    const chosen: Snap[] = [];
    let front: (Cand & { snaps: Snap[] })[] = [{ st: state(idx.get(startId)!, startDir), cost: 0, path: [state(idx.get(startId)!, startDir)], snaps: [via[0]!.cands[0]!] }];
    for (let i = 1; i < via.length; i++) {
      const next: (Cand & { snaps: Snap[] })[] = [];
      for (const cand of via[i]!.cands) for (const d of [1, -1] as const) {
        const target = cand.street, ti = idx.get(target.id)!;
        if (!legal(target, d)) continue;
        if (i === via.length - 1 && d !== startDir) continue;
        const goal = state(ti, d);
        let best: (Cand & { snaps: Snap[] }) | undefined;
        for (const c of front) {
          // After a turn-around the leg starts from the same street, the other way.
          const from = via[i - 1]!.v.turnAround ? c.st ^ 1 : c.st;
          if (via[i - 1]!.v.turnAround && !legal(streets[from >> 1]!, from % 2 === 0 ? 1 : -1)) continue;
          let legPath: number[], legCost: number;
          if (from === goal && via[i - 1]!.v.turnAround) { legPath = []; legCost = 0; }
          else {
            const r = search(from);
            if (!Number.isFinite(r.cost[goal]!)) continue;
            legPath = []; let u = goal; do { legPath.unshift(u); u = r.prev[u]!; } while (u !== from && u >= 0);
            legCost = r.cost[goal]!;
          }
          const total = c.cost + legCost;
          if (!best || total < best.cost) best = { st: goal, cost: total, path: [...c.path, ...(via[i - 1]!.v.turnAround ? [-from - 1] : []), ...legPath], snaps: [...c.snaps, cand] };
        }
        if (best) next.push(best);
      }
      if (!next.length) throw new Error(`route: no legal way from "${via[i - 1]!.v.on}" to "${via[i]!.v.on}" (point ${i + 1})`);
      front = next;
    }
    const win = front.reduce((p, q) => (q.cost < p.cost ? q : p));
    chosen.push(...win.snaps);
    via.forEach((v, i) => { v.at = chosen[i]!; });
    // Unpack: a negative entry marks the state a three-point turn starts.
    const legs: RouteLeg[] = [];
    for (const e of win.path) {
      const turn = e < 0, st = turn ? -e - 1 : e;
      const leg: RouteLeg = { street: streets[st >> 1]!.id, dir: st % 2 === 0 ? 1 : -1 };
      if (turn) leg.after = 'threePointTurn';
      legs.push(leg);
    }
    // The driven line and its length: part of the first street, whole streets between, part of the last; a turn-around cuts both of its legs.
    const line: Pt[] = [];
    let lengthM = 0;
    const cut = (s: Street, from: number, to: number): Pt[] => {
      const out: Pt[] = [along(s.line, from).p]; let m = 0;
      const lo = Math.min(from, to), hi = Math.max(from, to), mid: Pt[] = [];
      for (let i = 1; i < s.line.length; i++) { m += dist(s.line[i - 1]!, s.line[i]!); if (m > lo && m < hi) mid.push(s.line[i]!); }
      if (to < from) mid.reverse();
      return [...out, ...mid, along(s.line, to).p];
    };
    const turnVias = via.filter((v) => v.v.turnAround);
    let turnsSeen = 0;
    legs.forEach((leg, i) => {
      const s = streetById.get(leg.street)!;
      let from = leg.dir === 1 ? 0 : s.length, to = leg.dir === 1 ? s.length : 0;
      if (i === 0) from = via[0]!.at.m;
      if (i === legs.length - 1) to = via[via.length - 1]!.at.m;
      if (leg.after === 'threePointTurn') from = turnVias[turnsSeen++]!.at.m;
      if (legs[i + 1]?.after === 'threePointTurn') to = turnVias[turnsSeen]!.at.m;
      lengthM += Math.abs(to - from);
      line.push(...cut(s, from, to));
    });
    // Steps: each via with text, on the first leg at or after the previous step that runs along its street.
    const steps: RouteStep[] = [];
    let legAt = 0;
    via.forEach(({ v, at }, i) => {
      let li = legAt;
      while (li < legs.length && legs[li]!.street !== at.street.id) li++;
      if (i === via.length - 1) li = legs.length - 1;
      if (li >= legs.length) li = legAt;
      legAt = li;
      if (v.text === undefined) return;
      const step: RouteStep = { n: steps.length + 1, text: v.text, at: [r2(v.near[0]), r2(v.near[1])], leg: li };
      if (v.kind) step.kind = v.kind;
      steps.push(step);
    });
    route = { lengthM: Math.round(lengthM), legs, steps, line: round(line) };
    // Junctions passed, in order.
    routeJunctions = [];
    for (let i = 0; i < legs.length - 1; i++) {
      if (legs[i + 1]!.after) continue;
      const s = streetById.get(legs[i]!.street)!, e = legs[i]!.dir === 1 ? s.b : s.a;
      if ('junction' in e) { const j = junctionById.get(e.junction)!; if (j.control !== 'none') routeJunctions.push({ id: j.id, name: j.name, control: j.control, src: j.controlSrc }); }
    }
  }

  // --- Report.
  const report: ConvertReport = {
    osmBase: osm.osm3s?.timestamp_osm_base ?? 'unknown', streets: streets.length, streetKm: r2(streets.reduce((s, x) => s + x.length, 0) / 1000),
    backLaneKm: r2(backLanes.reduce((s, x) => s + x.length, 0) / 1000), junctions: junctions.filter((j) => j.control !== 'none').length,
    byLegs: {}, byControl: {}, bySource: {}, needsCheck: junctions.filter((j) => j.needsCheck).length, buildings: {}, turnRules: junctions.reduce((s, j) => s + j.turns.length, 0),
    turnRulesSkipped, srcByLength: {}, unvisitedM: Math.round(unvisitedM), warnings,
  };
  if (connectors) count(report.byControl, '(median links folded into junctions)', connectors);
  for (const j of junctions) { count(report.byControl, j.control); if (j.control !== 'none') { count(report.byLegs, `${j.legs}-way`); count(report.bySource, j.controlSrc); } }
  for (const b of buildings) count(report.buildings, b.backdrop ? 'backdrop' : b.kind);
  for (const s of streets) for (const p of s.pieces) for (const k of ['lanes', 'width', 'speed', 'parking', 'sidewalk'] as const) {
    const m = (report.srcByLength[k] ??= { osm: 0, default: 0, override: 0 });
    m[p.src[k]] = Math.round(m[p.src[k]] + (p.to - p.from));
  }
  if (routeJunctions) report.routeJunctions = routeJunctions;

  const zones: SpeedZone[] = ov.zones.map((z): SpeedZone => { const out: SpeedZone = { id: z.id, label: z.label, kind: z.kind, limitKmh: z.limitKmh, hours: z.hours, enabled: z.enabled }; if (z.note !== undefined) out.note = z.note; return out; });
  const world: StreetWorld = {
    version: 2, name: ov.name,
    source: { osmBase: report.osmBase, file: sourceFile, licence: 'ODbL-1.0', attribution: '© OpenStreetMap contributors', attributionUrl: 'https://www.openstreetmap.org/copyright' },
    origin: ov.origin, outline, start, lanePlan: ov.lanePlan, surfacePlan: ov.surfacePlan, zones, streets, junctions, backLanes, walks, crossings, buildings, areas, trees, water, backdropRoads, boundary, lamps,
  };
  if (route) world.route = route;
  return { world, report };
}

/** The world as text: one street, junction or building per line, so a re-download shows up as a readable diff. */
export function serialise(world: StreetWorld): string {
  const rows = (list: unknown[]): string => (list.length ? `[\n${list.map((v) => `    ${JSON.stringify(v)}`).join(',\n')}\n  ]` : '[]');
  const parts: string[] = [];
  for (const [k, v] of Object.entries(world)) parts.push(`  ${JSON.stringify(k)}: ${Array.isArray(v) && k !== 'outline' && k !== 'boundary' ? rows(v) : JSON.stringify(v)}`);
  return `{\n${parts.join(',\n')}\n}\n`;
}
