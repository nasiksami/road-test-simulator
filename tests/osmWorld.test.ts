import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convert, serialise, type OsmElement, type OsmFile, type Overrides } from '../src/world/osm/convert';
import type { Junction, Street, StreetWorld } from '../src/world/streetWorld';

/* R8 stage (a): OpenStreetMap to world format v2.
   Part 1 runs the converter on a tiny hand-made map, so each rule is tested without the real download.
   Part 2 checks the committed Saskatoon world (src/world/saskatoon.json) hangs together.
   Part 3 re-runs the converter on the real download when it is on this machine (assets-src/ is git-ignored). */

// --- A tiny map. Origin on the equator so metres map straight to degrees.
const K = 111320;
let nextId = 1;
const els: OsmElement[] = [];
const at = new Map<string, number>();
function node(x: number, z: number, tags?: Record<string, string>): number {
  const key = `${x},${z}`;
  const had = at.get(key);
  if (had !== undefined) { if (tags) els.find((e) => e.id === had)!.tags = tags; return had; }
  const id = nextId++;
  els.push({ type: 'node', id, lat: -z / K, lon: x / K, ...(tags ? { tags } : {}) });
  at.set(key, id);
  return id;
}
function way(tags: Record<string, string>, pts: [number, number][]): number {
  const id = 1000 + nextId++;
  els.push({ type: 'way', id, nodes: pts.map(([x, z]) => node(x, z)), tags });
  return id;
}
// Main Street: west to east, the bigger road.
way({ highway: 'tertiary', name: 'Main Street', lanes: '2', maxspeed: '50' }, [[-200, 0], [-106, 0], [-94, 0], [0, 0], [100, 0], [200, 0]]);
// Side Street: a T onto Main Street from the north, nothing tagged. It carries on to Back Road.
way({ highway: 'residential', name: 'Side Street' }, [[0, 0], [0, -50], [0, -100]]);
// Back Road: residential, crossing the top of Side Street. Two residential streets, nothing tagged.
way({ highway: 'residential', name: 'Back Road' }, [[-60, -100], [0, -100], [60, -100]]);
// Cross Avenue: crosses Main Street; the map has a stop sign on its south approach only.
way({ highway: 'residential', name: 'Cross Avenue', width: '8.5' }, [[100, -120], [100, 0], [100, 20], [100, 120]]);
node(100, 20, { highway: 'stop' });
// Wide Road: divided. Its southbound side is west, northbound east; Main Street crosses both. Signals.
const southbound = way({ highway: 'secondary', name: 'Wide Road', oneway: 'yes', lanes: '2' }, [[-106, -120], [-106, 0], [-106, 120]]);
way({ highway: 'secondary', name: 'Wide Road', oneway: 'yes', lanes: '2' }, [[-94, 120], [-94, 0], [-94, -120]]);
node(-106, 0, { highway: 'traffic_signals' });
// A back lane off Side Street, a sidewalk beside Main Street, a house and a shop.
way({ highway: 'service', service: 'alley' }, [[0, -50], [40, -50]]);
way({ highway: 'footway', footway: 'sidewalk' }, [[-80, 10], [90, 10]]);
way({ building: 'house' }, [[20, -30], [30, -30], [30, -20], [20, -20], [20, -30]]);
const shop = way({ building: 'retail', 'building:levels': '2' }, [[40, 20], [70, 20], [70, 50], [40, 50], [40, 20]]);

const osm: OsmFile = { osm3s: { timestamp_osm_base: '2000-01-01T00:00:00Z' }, elements: els };
const overrides = (junctions: Overrides['junctions'] = {}): Overrides => ({
  name: 'test town', origin: { lat: 0, lon: 0 },
  area: { north: { z: -110 }, south: { z: 110 }, west: { x: -180 }, east: { x: 180 }, backdropWest: -400, backdropMargin: 50, boundaryMargin: 12 },
  defaults: { speedKmh: 50, width: { residential: 9, tertiary: 12, secondary: 12 }, laneWidthMin: 3.3, onewayLaneWidth: 3.7, parkingClasses: ['residential'], lanesEachWay: { residential: 1, tertiary: 1, secondary: 2 }, storeysByArea: [[300, 1], [1e9, 3]], storeyHeight: 3.5 },
  merge: { junctionRadius: 32, controlRadius: 45, connectorMax: 45 },
  start: { on: 'Main Street', near: [50, 4], curbGap: 1.2 },
  surfacePlan: { curbHeight: 0.15, curbTop: 0.2, shoulder: 6, shoulderSlope: 1.5, groundY: -0.05, walkWidth: 1.5, pathWidth: 2, backLaneWidth: 5, step: 12, lineWidth: 0.15, stopLineWidth: 0.45, dash: 3, gap: 6, centreLineLanes: 3, centreLineClasses: ['primary', 'secondary', 'tertiary'], tile: 400 },
  lanePlan: { curveLateralAccel: 2.5, laneWidthMax: 3.7, laneWidthMin: 2.8, parkingWidth: 2.4, crosswalkDepth: 3, stopLineGap: 1.2, cornerMargin: 5, joinSetback: 7, goreSetback: 10, deadEndSetback: 6, turningCircleMax: 120, maxSetback: 45, noLaneChangeNearEnd: 25, sidewalkOffset: 3.4, bendRadius: 12, vehicleWidth: 1.8 },
  examCentre: { osmWay: shop, label: 'Driver exam centre' },
  zones: [], junctions,
});
const byId = (w: StreetWorld, id: string): Junction => { const j = w.junctions.find((x) => x.id === id); if (!j) throw new Error(`no junction ${id}: ${w.junctions.map((x) => x.id).join(', ')}`); return j; };
const signs = (j: Junction): string[] => j.arms.filter((a) => a.control === 'stop' || a.control === 'yield').map((a) => `${a.control}:${a.name}:${a.bearing}`);

describe('OSM to world v2: the rules, on a hand-made map', () => {
  const { world, report } = convert(osm, overrides(), 'test.osm.json');

  it('finds the four intersections and names them after their streets', () => {
    expect(world.junctions.filter((j) => j.control !== 'none').map((j) => j.id).sort()).toEqual(
      ['back-road-x-side-street', 'cross-avenue-x-main-street', 'main-street-x-side-street', 'main-street-x-wide-road']);
    expect(report.warnings).toEqual([]);
    expect(report.unvisitedM).toBe(0);
  });

  it('untagged, small street meets big street: stop on the small street, marked as our default', () => {
    const j = byId(world, 'main-street-x-side-street');
    expect(j).toMatchObject({ control: 'stop', controlSrc: 'default', needsCheck: true, legs: 3 });
    expect(signs(j)).toEqual(['stop:Side Street:0']);
  });

  it('untagged, two residential streets: uncontrolled (yield to the right), marked as our default', () => {
    const j = byId(world, 'back-road-x-side-street');
    expect(j).toMatchObject({ control: 'uncontrolled', controlSrc: 'default', needsCheck: true });
    expect(j.arms.every((a) => a.control === 'uncontrolled')).toBe(true);
  });

  it('a stop sign in the map faces only the approach it stands on', () => {
    const j = byId(world, 'cross-avenue-x-main-street');
    expect(j).toMatchObject({ control: 'stop', controlSrc: 'osm', needsCheck: false, legs: 4 });
    expect(signs(j)).toEqual(['stop:Cross Avenue:180']);
  });

  it('both sides of a divided road make one signalised junction, and each side is a one-way street', () => {
    const j = byId(world, 'main-street-x-wide-road');
    expect(j).toMatchObject({ control: 'signal', controlSrc: 'osm', legs: 4 });
    expect(j.radius).toBeCloseTo(6, 0);
    expect(j.arms).toHaveLength(6);   // Main Street west and east, and Wide Road in and out on each of north and south
    const wide = world.streets.filter((s) => s.name === 'Wide Road');
    expect(wide).toHaveLength(4);
    expect(wide.every((s) => s.oneway && s.pieces[0]!.lanesFwd === 2 && s.pieces[0]!.lanesBack === 0 && s.pieces[0]!.width === 7.4)).toBe(true);
    // One-way streets run a to b: the southbound side's line goes south (z rising).
    const sb = wide.filter((s) => s.pieces[0]!.osmWay === southbound);
    expect(sb.every((s) => s.line[s.line.length - 1]![1] > s.line[0]![1])).toBe(true);
    // An arm that only leaves the junction faces no control.
    expect(j.arms.filter((a) => !a.in).every((a) => a.control === 'free')).toBe(true);
    // The 12 m of Main Street between the two sides is part of the junction, not a street.
    expect(world.streets.filter((s) => s.name === 'Main Street').every((s) => s.length > 20)).toBe(true);
  });

  it('streets end at a junction, at the edge of the area or at a dead end, and record where each value came from', () => {
    const main = world.streets.filter((s) => s.name === 'Main Street');
    expect(main.filter((s) => 'end' in s.a || 'end' in s.b)).toHaveLength(2);
    const p = main[0]!.pieces[0]!;
    expect(p).toMatchObject({ lanesFwd: 1, lanesBack: 1, speedKmh: 50, width: 12, parkingLeft: 'none' });
    expect(p.src).toMatchObject({ lanes: 'osm', speed: 'osm', width: 'default', parking: 'default' });
    const cross = world.streets.find((s) => s.name === 'Cross Avenue')!.pieces[0]!;
    expect(cross).toMatchObject({ width: 8.5, parkingLeft: 'parallel', parkingRight: 'parallel', speedKmh: 50 });
    expect(cross.src).toMatchObject({ width: 'osm', speed: 'default', lanes: 'default' });
    // The sidewalk line south of Main Street is seen on that side only.
    const mid = main.find((s) => s.line.some((q) => q[0] === 0) && s.line.some((q) => q[0] === 100))!;
    const south = mid.line[0]![0] < mid.line[mid.line.length - 1]![0] ? 'sidewalkRight' : 'sidewalkLeft';
    expect(mid.pieces[0]![south]).toBe(true);
    expect(mid.pieces[0]!.src.sidewalk).toBe('osm');
  });

  it('keeps back lanes, sidewalks and buildings, and labels the exam centre generically', () => {
    expect(world.backLanes).toHaveLength(1);
    expect(world.backLanes[0]!.joins[0]).toMatchObject({ at: 0 });
    expect(world.walks.map((w) => w.kind)).toEqual(['sidewalk']);
    expect(world.buildings.map((b) => b.kind).sort()).toEqual(['examCentre', 'house']);
    const exam = world.buildings.find((b) => b.kind === 'examCentre')!;
    expect(exam).toMatchObject({ label: 'Driver exam centre', levels: 2, height: 7, heightSrc: 'osm', backdrop: false });
  });

  it('puts the start at the curb of the named street, on the side the point is on', () => {
    // The point is just south of Main Street, so the car faces east (right-hand traffic) at the south curb.
    expect(world.start.heading).toBeCloseTo(Math.PI / 2, 3);
    expect(world.start.x).toBeCloseTo(50, 1);
    expect(world.start.z).toBeCloseTo(6 - 1.2, 1);
  });

  it('an override sets a control by junction id, and bad overrides are refused', () => {
    const o = convert(osm, overrides({ 'back-road-x-side-street': { control: 'stop', on: ['Side Street'], note: 'seen' } }), 'test.osm.json').world;
    const j = byId(o, 'back-road-x-side-street');
    expect(j).toMatchObject({ control: 'stop', controlSrc: 'override', needsCheck: false, note: 'seen' });
    expect(signs(j)).toEqual(['stop:Side Street:180']);
    const allWay = byId(convert(osm, overrides({ 'main-street-x-side-street': { control: 'allWay' } }), 'x').world, 'main-street-x-side-street');
    expect(allWay.arms.every((a) => a.control === 'stop')).toBe(true);
    expect(() => convert(osm, overrides({ 'no-such-place': { control: 'allWay' } }), 'x')).toThrow(/no junction has that id/);
    expect(() => convert(osm, overrides({ 'back-road-x-side-street': { control: 'stop' } }), 'x')).toThrow(/needs "on"/);
    expect(() => convert(osm, overrides({ 'back-road-x-side-street': { control: 'yield', on: ['Elm Street'] } }), 'x')).toThrow(/no arm named/);
  });

  it('gives the same text for the same input', () => {
    expect(serialise(convert(osm, overrides(), 'test.osm.json').world)).toBe(serialise(world));
    expect(JSON.parse(serialise(world))).toEqual(world);
  });
});

// --- The committed world.
const WORLD_FILE = new URL('../src/world/saskatoon.json', import.meta.url);
const OVERRIDES_FILE = new URL('../src/world/saskatoon-overrides.json', import.meta.url);
const text = readFileSync(WORLD_FILE, 'utf8');
const world = JSON.parse(text) as StreetWorld;
const real = JSON.parse(readFileSync(OVERRIDES_FILE, 'utf8')) as Overrides;
const streets = new Map(world.streets.map((s) => [s.id, s]));
const junctions = new Map(world.junctions.map((j) => [j.id, j]));

/** Where a car can go next from the end of a street, obeying one-ways and the map's turn rules. */
function next(s: Street, dir: 1 | -1): [Street, 1 | -1][] {
  const e = dir === 1 ? s.b : s.a;
  // At a dead end of a two-way street a car turns round.
  if (!('junction' in e)) return e.end === 'deadEnd' && !s.oneway ? [[s, dir === 1 ? -1 : 1]] : [];
  const j = junctions.get(e.junction)!;
  const out: [Street, 1 | -1][] = [];
  for (const a of j.arms) {
    if (!a.out || (a.street === s.id && a.end === (dir === 1 ? 'b' : 'a'))) continue;
    if (!j.moves.some((m) => m.from === s.id && m.to === a.street)) continue;
    out.push([streets.get(a.street)!, a.end === 'a' ? 1 : -1]);
  }
  return out;
}

describe('the committed Saskatoon world', () => {
  it('credits OpenStreetMap and says nothing of SGI', () => {
    expect(world.version).toBe(2);
    expect(world.source).toMatchObject({ licence: 'ODbL-1.0', attribution: '© OpenStreetMap contributors', attributionUrl: 'https://www.openstreetmap.org/copyright' });
    expect(text).not.toMatch(/SGI|Saskatchewan Government Insurance/i);
    const exam = world.buildings.filter((b) => b.kind === 'examCentre');
    expect(exam).toHaveLength(1);
    expect(exam[0]!.label).toBe('Driver exam centre');
  });

  it('has unique ids, and every reference points at something', () => {
    expect(streets.size).toBe(world.streets.length);
    expect(junctions.size).toBe(world.junctions.length);
    for (const s of world.streets) {
      for (const e of [s.a, s.b]) if ('junction' in e) expect(junctions.has(e.junction), `${s.id} -> ${e.junction}`).toBe(true);
      expect(s.line.length).toBeGreaterThanOrEqual(2);
      expect(s.pieces[0]!.from).toBe(0);
      expect(s.pieces[s.pieces.length - 1]!.to).toBeCloseTo(s.length, 1);
      for (const p of s.pieces) {
        expect(p.lanesFwd).toBeGreaterThanOrEqual(1);
        expect(s.oneway ? p.lanesBack === 0 : p.lanesBack >= 1, `${s.id} lanes`).toBe(true);
        expect(p.width).toBeGreaterThanOrEqual(3);
        if (p.zone !== undefined) expect(world.zones.some((z) => z.id === p.zone)).toBe(true);
      }
    }
    for (const j of world.junctions) {
      for (const a of j.arms) {
        const s = streets.get(a.street);
        expect(s, `${j.id} arm ${a.street}`).toBeDefined();
        expect(s![a.end]).toEqual({ junction: j.id });
        // The arm's end really is at the junction.
        const p = a.end === 'a' ? s!.line[0]! : s!.line[s!.line.length - 1]!;
        expect(Math.hypot(p[0] - j.x, p[1] - j.z)).toBeLessThanOrEqual(j.radius + 0.1);
      }
      for (const t of j.turns) { expect(streets.has(t.from)).toBe(true); expect(streets.has(t.to)).toBe(true); }
    }
    for (const l of world.backLanes) for (const k of l.joins) expect(streets.has(k.street)).toBe(true);
    for (const b of world.buildings) if (b.street !== undefined) expect(streets.has(b.street)).toBe(true);
  });

  it('controls are consistent: signs only where the junction says so, and defaults are flagged for a check', () => {
    for (const j of world.junctions) {
      const faced = new Set(j.arms.filter((a) => a.in).map((a) => a.control));
      if (j.control === 'signal') expect([...faced]).toEqual(['signal']);
      if (j.control === 'allWay') expect([...faced]).toEqual(['stop']);
      if (j.control === 'uncontrolled') expect([...faced]).toEqual(['uncontrolled']);
      if (j.control === 'stop') expect(faced.has('stop'), j.id).toBe(true);
      if (j.control === 'yield') expect(faced.has('yield'), j.id).toBe(true);
      if (j.control === 'none') expect([...faced].every((c) => c === 'free')).toBe(true);
      expect(j.needsCheck).toBe(j.controlSrc === 'default');
      expect(j.arms.filter((a) => !a.in).every((a) => a.control === 'free')).toBe(true);
    }
    // Every override in the file was applied, and nothing else claims to be one.
    expect(world.junctions.filter((j) => j.controlSrc === 'override').map((j) => j.id).sort()).toEqual(Object.keys(real.junctions).sort());
  });

  it('every street can be driven to, from the start or from where traffic enters the area, and left again', () => {
    const key = (s: Street, d: 1 | -1): string => `${s.id}:${d}`;
    const start = streets.get(world.start.street)!;
    const reach = (from: [Street, 1 | -1][], step: (s: Street, d: 1 | -1) => [Street, 1 | -1][]): Set<string> => {
      const seen = new Set(from.map(([s, d]) => key(s, d))), open = [...from];
      while (open.length) { const [s, d] = open.pop()!; for (const n of step(s, d)) if (!seen.has(key(...n))) { seen.add(key(...n)); open.push(n); } }
      return seen;
    };
    // Backwards: which states lead to a given state.
    const prev = new Map<string, [Street, 1 | -1][]>();
    for (const s of world.streets) for (const d of [1, -1] as const) { if (d === -1 && s.oneway) continue; for (const n of next(s, d)) { const l = prev.get(key(...n)); if (l) l.push([s, d]); else prev.set(key(...n), [[s, d]]); } }
    // Some one-way pieces (the lanes off the University Bridge, say) can only be reached from outside the area.
    const entries: [Street, 1 | -1][] = world.streets.flatMap((s): [Street, 1 | -1][] => ('end' in s.a && s.a.end === 'edge' ? [[s, 1]] : []).concat('end' in s.b && s.b.end === 'edge' && !s.oneway ? [[s, -1]] : []) as [Street, 1 | -1][]);
    const forward = reach([[start, 1], ...entries], next);
    // "Back" also counts leaving the area: a ramp that only leads off the edge is not a trap.
    const exits: [Street, 1 | -1][] = world.streets.flatMap((s): [Street, 1 | -1][] => ('end' in s.b && s.b.end === 'edge' ? [[s, 1]] : []).concat('end' in s.a && s.a.end === 'edge' && !s.oneway ? [[s, -1]] : []) as [Street, 1 | -1][]);
    const back = reach([[start, 1], ...exits], (s, d) => prev.get(key(s, d)) ?? []);
    const stuck: string[] = [];
    for (const s of world.streets) {
      if ('end' in s.a || 'end' in s.b) continue;
      const dirs = s.oneway ? [1 as const] : [1 as const, -1 as const];
      if (!dirs.some((d) => forward.has(key(s, d)))) stuck.push(`${s.id}: cannot be reached`);
      if (!dirs.some((d) => back.has(key(s, d)))) stuck.push(`${s.id}: no way back`);
    }
    expect(stuck).toEqual([]);
  });

  it('the start is one value: the curb of 2nd Ave N outside the exam centre, facing with the traffic', () => {
    const s = streets.get(world.start.street)!;
    expect(s.name).toBe('2nd Avenue North');
    expect(s.oneway).toBe(true);
    expect(Math.hypot(world.start.x, world.start.z)).toBeLessThan(60);
    // Heading matches the one-way street's direction at that point.
    const i = Math.max(1, s.line.findIndex((_, k) => k > 0 && s.line.slice(0, k + 1).reduce((m, q, n, l) => (n ? m + Math.hypot(q[0] - l[n - 1]![0], q[1] - l[n - 1]![1]) : 0), 0) >= world.start.m));
    const a = s.line[i - 1]!, b = s.line[i]!;
    expect(Math.cos(Math.atan2(b[0] - a[0], -(b[1] - a[1])) - world.start.heading)).toBeGreaterThan(0.99);
  });

  it('the route is a legal loop from the start, with the manoeuvres a Class 5 test needs', () => {
    const r = world.route!;
    expect(r.lengthM).toBeGreaterThan(4500);
    expect(r.lengthM).toBeLessThan(5500);
    expect(r.legs[0]!.street).toBe(world.start.street);
    expect(r.legs[r.legs.length - 1]!.street).toBe(world.start.street);
    for (let i = 1; i < r.legs.length; i++) {
      const p = r.legs[i - 1]!, q = r.legs[i]!, s = streets.get(p.street)!, t = streets.get(q.street)!;
      expect(q.dir === 1 || !t.oneway, `${q.street} driven against its one-way`).toBe(true);
      if (q.after === 'threePointTurn') { expect(q.street).toBe(p.street); expect(q.dir).toBe(-p.dir); expect(t.oneway).toBe(false); continue; }
      expect(next(s, p.dir).some(([n, d]) => n.id === t.id && d === q.dir), `leg ${i}: ${p.street} -> ${q.street}`).toBe(true);
    }
    const kinds = r.steps.map((s) => s.kind).filter(Boolean);
    expect(kinds).toEqual(['start', 'laneChange', 'threePointTurn', 'park', 'reverse', 'end']);
    expect(r.steps.map((s) => s.n)).toEqual(r.steps.map((_, i) => i + 1));
    // It meets signals, all-way stops, and a multi-lane one-way street for the lane change.
    const met = new Set<string>();
    r.legs.forEach((l) => { const s = streets.get(l.street)!, e = l.dir === 1 ? s.b : s.a; if ('junction' in e) met.add(junctions.get(e.junction)!.control); });
    expect(met.has('signal') && met.has('allWay') && met.has('stop')).toBe(true);
    expect(r.legs.some((l) => { const s = streets.get(l.street)!; return s.oneway && s.pieces.some((p) => p.lanesFwd >= 2); })).toBe(true);
  });

  it('the school zone at City Park Collegiate is data, and off until checked', () => {
    const z = world.zones.find((x) => x.id === 'city-park-collegiate')!;
    expect(z).toMatchObject({ enabled: false, limitKmh: 30 });
    const inZone = world.streets.flatMap((s) => s.pieces).filter((p) => p.zone === z.id);
    expect(inZone.length).toBeGreaterThan(3);
    expect(inZone.every((p) => p.speedKmh === 50)).toBe(true);
  });

  it('keeps sidewalks and crossings for the people network', () => {
    const km = (kind: string): number => world.walks.filter((w) => w.kind === kind).reduce((s, w) => s + w.line.slice(1).reduce((m, q, i) => m + Math.hypot(q[0] - w.line[i]![0], q[1] - w.line[i]![1]), 0), 0) / 1000;
    expect(km('sidewalk')).toBeGreaterThan(20);
    expect(km('crossing')).toBeGreaterThan(3);
    expect(world.crossings.length).toBeGreaterThan(100);
    expect(world.crossings.filter((c) => c.kind === 'signal').every((c) => c.junction === undefined || junctions.has(c.junction))).toBe(true);
  });
});

// --- The real download, when it is here.
const RAW = new URL(`../assets-src/osm/${world.source.file}`, import.meta.url);
describe.skipIf(!existsSync(RAW))('the real download', () => {
  it('converts to exactly the committed world', () => {
    const again = convert(JSON.parse(readFileSync(RAW, 'utf8')) as OsmFile, real, world.source.file);
    expect(serialise(again.world)).toBe(text);
  });
});
