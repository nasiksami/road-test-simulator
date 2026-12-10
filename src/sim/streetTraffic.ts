import type { LaneGraph } from '../world/laneGraph';
import { buildStreetLaneGraph } from '../world/streetLaneGraph';
import type { StreetWorld } from '../world/streetWorld';
import { buildTrafficMap, pointOn, type TrafficMap } from './trafficMap';

/* The traffic AI's view of a street world (R8 stage (e)). Pure: no Three.js, no DOM.

   The practice town is small enough that cars drive in at its edges. A real neighbourhood is not: with a dozen cars
   spread over 37 km of lane the player would meet none. So traffic lives around the player. Cars come in on a plain
   stretch of lane between `spawnDistance` and `spawnFar` metres away, and only where the player cannot see: a
   building must stand between the player and every part of the new car. They are taken away again once far off and
   out of sight. This file holds what that needs: the places a car may come in, and the buildings that hide them. */

export interface SpawnPoint { edge: number; s: number; x: number; z: number;
  /** Kind of street: 0 residential, 1 collector, 2 arterial (`roadGroup`). */
  group: number;
  /** The way the lane runs here (unit vector). */
  hx: number; hz: number }

/** Streets in three kinds, for sharing the traffic out: 2 arterial (primary, secondary), 1 collector (tertiary),
    0 residential and everything else. */
export function roadGroup(cls: string | undefined): number {
  return !cls ? 0 : cls.startsWith('primary') || cls.startsWith('secondary') ? 2 : cls.startsWith('tertiary') ? 1 : 0;
}

/** Buildings as things that block a line of sight. */
export interface Sight {
  /** Is the straight line from a to b cut by a building that stands within `trust` metres of a? (Only a building
      near enough to be drawn can be trusted to hide anything.) */
  blocked(ax: number, az: number, bx: number, bz: number, trust: number): boolean;
}

export interface LocalTraffic {
  spawns: SpawnPoint[];
  /** Spawn points by square cell of `cell` metres (`cellKey`). */
  cell: number;
  cells: Map<number, number[]>;
  sight: Sight;
  /** Per lane-graph edge, 1 if traffic keeps off it: the stubs that lead out of the map (closed by a barrier), and
      anything that leads only to one. */
  closed: Uint8Array;
  /** Per lane-graph edge, the kind of street it is on; for a turning path, the street it leads onto. */
  group: Uint8Array;
}

/** A new car keeps at least this far (m) from the next turning path, so it is settled before it signals. */
const SPAWN_BEFORE_TURN = 50;
const SPAWN_STEP = 15;
const SPAWN_CELL = 64;
const SIGHT_CELL = 40;
/** A sight line counts as blocked only if it passes through at least this much building (m): a clipped corner hides
    nothing. Sheds smaller than MIN_AREA (m²) hide nothing either. */
const MIN_CHORD = 3;
const MIN_AREA = 20;

export const cellKey = (cx: number, cz: number): number => (cx + 512) * 1024 + (cz + 512);

const cache = new WeakMap<StreetWorld, TrafficMap>();

/** The AI's view of a street world, built on first use and cached per world. `graph`: the world's lane graph, if the
    caller has already built it. */
export function streetTrafficMap(world: StreetWorld, graph?: LaneGraph): TrafficMap {
  let map = cache.get(world);
  if (!map) {
    map = buildTrafficMap(graph ?? buildStreetLaneGraph(world), [], true);
    map.local = buildLocal(world, map);
    cache.set(world, map);
  }
  return map;
}

function buildLocal(world: StreetWorld, map: TrafficMap): LocalTraffic {
  // --- The stubs that lead out of the map are closed: no car comes in on one or is sent down one.
  const edges = map.graph.edges, nodes = map.graph.nodes;
  const closed = new Uint8Array(edges.length), group = new Uint8Array(edges.length);
  const into: number[][] = nodes.map(() => []);
  for (const e of edges) if (e.kind === 'lane' || e.kind === 'turn') into[e.to]!.push(e.id);
  for (let changed = true; changed;) {
    changed = false;
    for (const e of edges) {
      if (closed[e.id] || (e.kind !== 'lane' && e.kind !== 'turn')) continue;
      const outs = map.out[e.to]!, ins = into[e.from]!;
      // Leads only out of the map; or (a lane) is reached only from outside it.
      const doomed = nodes[e.to]!.end === 'sink' || (outs.length > 0 && outs.every((o) => closed[o.id]));
      const fed = e.kind === 'lane' && (nodes[e.from]!.end === 'source' || (ins.length > 0 && ins.every((i) => closed[i] && edges[i]!.kind === 'lane')));
      if (doomed || fed) { closed[e.id] = 1; changed = true; }
    }
  }
  const clsOf = new Map(world.streets.map((s) => [s.id, s.cls]));
  for (const e of edges) {
    const onto = e.kind === 'turn' ? map.out[e.to]![0] : e;
    group[e.id] = roadGroup(clsOf.get(onto?.street ?? ''));
  }

  // --- Where a car may come in: every SPAWN_STEP metres of plain lane, well short of the next turning path.
  const spawns: SpawnPoint[] = [];
  const toTurn = new Map<number, number>();
  /** Metres from the end of lane edge `id` to the next turning path (0 if one starts there). */
  const beyond = (id: number, depth = 0): number => {
    const known = toTurn.get(id);
    if (known !== undefined) return known;
    const outs = map.out[map.graph.edges[id]!.to]!;
    const next = outs.find((e) => e.kind === 'lane');
    const d = outs.some((e) => e.kind === 'turn') || !next || depth > 8 ? 0 : next.length + beyond(next.id, depth + 1);
    toTurn.set(id, d);
    return d;
  };
  for (const e of map.graph.edges) {
    if (e.kind !== 'lane' || closed[e.id]) continue;
    const last = e.length - Math.max(5, SPAWN_BEFORE_TURN - beyond(e.id));
    for (let s = 12; s <= last; s += SPAWN_STEP) {
      const p = pointOn(map, e.id, s);
      spawns.push({ edge: e.id, s, x: p.x, z: p.z, group: group[e.id]!, hx: Math.sin(p.h), hz: -Math.cos(p.h) });
    }
  }
  const cells = new Map<number, number[]>();
  spawns.forEach((p, i) => {
    const key = cellKey(Math.floor(p.x / SPAWN_CELL), Math.floor(p.z / SPAWN_CELL));
    const list = cells.get(key);
    if (list) list.push(i); else cells.set(key, [i]);
  });
  return { spawns, cell: SPAWN_CELL, cells, sight: buildSight(world), closed, group };
}

function buildSight(world: StreetWorld): Sight {
  const polys = world.buildings.filter((b) => b.area >= MIN_AREA && b.poly.length >= 3).map((b) => b.poly);
  const grid = new Map<number, number[]>();
  polys.forEach((poly, i) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let cx = Math.floor(x0 / SIGHT_CELL); cx <= Math.floor(x1 / SIGHT_CELL); cx++) {
      for (let cz = Math.floor(z0 / SIGHT_CELL); cz <= Math.floor(z1 / SIGHT_CELL); cz++) {
        const key = cellKey(cx, cz);
        const list = grid.get(key);
        if (list) list.push(i); else grid.set(key, [i]);
      }
    }
  });
  const stamp = new Int32Array(polys.length);
  let pass = 0;
  return {
    blocked(ax, az, bx, bz, trust) {
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len < 1e-6) return false;
      pass++;
      const steps = Math.ceil(len / (SIGHT_CELL / 2));
      for (let k = 0; k <= steps; k++) {
        const x = ax + (dx * k) / steps, z = az + (dz * k) / steps;
        const cx = Math.floor(x / SIGHT_CELL), cz = Math.floor(z / SIGHT_CELL);
        // The cell under the sample and its neighbours: a sample every half cell cannot step over a building then.
        for (let i = -1; i <= 1; i++) {
          for (let j = -1; j <= 1; j++) {
            for (const id of grid.get(cellKey(cx + i, cz + j)) ?? []) {
              if (stamp[id] === pass) continue;
              stamp[id] = pass;
              const poly = polys[id]!;
              // Where the line crosses the outline: the first and last crossing bound the stretch inside.
              let t0 = Infinity, t1 = -Infinity;
              for (let e = 0; e < poly.length; e++) {
                const p = poly[e]!, q = poly[(e + 1) % poly.length]!;
                const ex = q[0] - p[0], ez = q[1] - p[1];
                const den = dx * ez - dz * ex;
                if (Math.abs(den) < 1e-12) continue;
                const t = ((p[0] - ax) * ez - (p[1] - az) * ex) / den, u = ((p[0] - ax) * dz - (p[1] - az) * dx) / den;
                if (t < 0 || t > 1 || u < 0 || u > 1) continue;
                t0 = Math.min(t0, t); t1 = Math.max(t1, t);
              }
              if ((t1 - t0) * len >= MIN_CHORD && t0 * len <= trust) return true;
            }
          }
        }
      }
      return false;
    },
  };
}

/** Can the player, at (px, pz), see none of a car at (x, z) heading h? A building must cut the line to its middle
    and to both its ends. */
export function hiddenFrom(local: LocalTraffic, px: number, pz: number, x: number, z: number, h: number, half: number, trust: number): boolean {
  const fx = Math.sin(h) * half, fz = -Math.cos(h) * half;
  return local.sight.blocked(px, pz, x, z, trust) && local.sight.blocked(px, pz, x + fx, z + fz, trust) && local.sight.blocked(px, pz, x - fx, z - fz, trust);
}
