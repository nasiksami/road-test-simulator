import { describe, expect, it } from 'vitest';
import worldJson from '../src/world/saskatoon.json';
import { cumulative, minimapRange, nextTurn, piecesByCell, progressOn, turnsAtJunctions, turnsOf, waterAreas, type P2 } from '../src/ui/minimapMath';
import type { StreetWorld } from '../src/world/streetWorld';

/* The minimap's arithmetic (fix pack after R8 stage (e)). Its drawing is looked at in screenshots. */

describe('minimap', () => {
  it('sees further with speed, smoothly, and no further past 60 km/h', () => {
    expect(minimapRange(0, 90, 150)).toBe(90);
    expect(minimapRange(60, 90, 150)).toBe(150);
    expect(minimapRange(120, 90, 150)).toBe(150);
    expect(minimapRange(-20, 90, 150)).toBe(minimapRange(20, 90, 150));   // reversing counts as speed too
    let last = 90;
    for (let kmh = 1; kmh <= 60; kmh++) { const r = minimapRange(kmh, 90, 150); expect(r).toBeGreaterThanOrEqual(last); expect(r - last).toBeLessThan(2); last = r; }
  });

  // North 100 m, right turn (east) 100 m, left turn (north) 100 m. z is south, so north is -z.
  const line: P2[] = [[0, 0], [0, -90], [3, -97], [10, -100], [100, -100], [107, -103], [110, -110], [110, -200]];

  it('finds the turns of a route and which way each goes', () => {
    const turns = turnsOf(line);
    expect(turns.map((t) => t.side)).toEqual(['right', 'left']);
    expect(turns[0]!.from).toBeGreaterThan(80);
    expect(turns[0]!.to).toBeLessThan(115);
    expect(Math.hypot(turns[0]!.x - 3, turns[0]!.z + 97)).toBeLessThan(12);
  });

  it('highlights the next turn ahead of the car, then the one after once it is through', () => {
    const at = cumulative(line), turns = turnsOf(line);
    const p0 = progressOn(line, at, 0.5, -40);
    expect(p0).toBeCloseTo(40, 0);
    expect(nextTurn(turns, p0)!.side).toBe('right');
    const p1 = progressOn(line, at, 50, -100.5, p0, 40, 150);
    expect(nextTurn(turns, p1)!.side).toBe('left');
    expect(nextTurn(turns, progressOn(line, at, 110, -180))).toBeNull();
  });

  it('follows the car along a route that crosses itself without jumping to the other pass', () => {
    // A figure of eight through (0, 0): the second pass must not be taken for the first.
    const eight: P2[] = [[-50, 0], [50, 0], [50, 50], [0, 50], [0, -50]];
    const at = cumulative(eight);
    const first = progressOn(eight, at, 0, 0.2, 40);
    expect(first).toBeCloseTo(50, 0);
    expect(progressOn(eight, at, 0.2, 0, 240)).toBeCloseTo(250, 0);
  });

  it('cuts lines into short pieces filed by cell, losing nothing', () => {
    const pieces = piecesByCell([[0, 0], [300, 0], [300, 40]], 32, 128);
    expect(Math.max(...pieces.map((p) => Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1])))).toBeLessThanOrEqual(32);
    expect(pieces.reduce((n, p) => n + Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]), 0)).toBeCloseTo(340, 6);
    expect(new Set(pieces.map((p) => p.i))).toEqual(new Set([0, 1, 2]));
  });

  it('only turns at a junction are announced: a bend along one street is not', () => {
    // A road north, a 50 degree bend with no junction, then a right turn at a junction.
    const road: P2[] = [[0, 0], [0, -100], [4, -108], [80, -172], [86, -176], [90, -184], [90, -300]];
    const all = turnsOf(road, 40, 30);
    expect(all.length).toBeGreaterThan(turnsAtJunctions(all, [[86, -176, 10]]).length);
    const kept = turnsAtJunctions(all, [[86, -176, 10]]);
    expect(kept.length).toBe(1);
    expect(Math.hypot(kept[0]!.x - 86, kept[0]!.z + 176)).toBeLessThan(16);
    expect(turnsAtJunctions(all, [])).toEqual([]);
  });

  it('bank lines that close become a filled river, with its island; a lone line stays a line', () => {
    // Two banks 200 m apart, in three pieces, open at both ends; a ring between them; a stream elsewhere.
    const west: P2[] = [[0, 1000], [0, 0]], west2: P2[] = [[0, 0], [0, -1000]], east: P2[] = [[200, -1000], [200, 1000]];
    const island: P2[] = [[80, 0], [120, 0], [120, 50], [80, 50], [80, 0]];
    const stream: P2[] = [[5000, 0], [5000, 900]];
    const w = waterAreas([west2, east, island, west, stream]);
    expect(w.areas.length).toBe(1);
    expect(w.areas[0]!.length).toBe(6);
    expect(w.islands).toEqual([island]);
    expect(w.open).toEqual([stream]);
  });

  it('the real river closes into one area between its banks', () => {
    const world = worldJson as unknown as StreetWorld;
    const w = waterAreas(world.water as unknown as P2[][]);
    console.log(`water: ${w.areas.length} areas, ${w.islands.length} islands, ${w.open.length} open lines`);
    expect(w.areas.length).toBeGreaterThanOrEqual(1);
    expect(w.open).toEqual([]);
  });

  it('the real test route has its turns, left and right', () => {
    const route = (worldJson as unknown as StreetWorld).route!.line as unknown as P2[];
    const turns = turnsOf(route);
    console.log(`route: ${cumulative(route).pop()!.toFixed(0)} m, ${turns.length} turns (${turns.filter((t) => t.side === 'left').length} left, ${turns.filter((t) => t.side === 'right').length} right)`);
    const atJunctions = turnsAtJunctions(turns, (worldJson as unknown as StreetWorld).junctions.map((j) => [j.x, j.z, j.radius] as const));
    console.log(`route: ${atJunctions.length} of those at junctions`);
    expect(atJunctions.length).toBeGreaterThan(8);
    expect(atJunctions.length).toBeLessThanOrEqual(turns.length);
    expect(turns.length).toBeGreaterThan(8);
    expect(turns.some((t) => t.side === 'left')).toBe(true);
    expect(turns.some((t) => t.side === 'right')).toBe(true);
  });
});
