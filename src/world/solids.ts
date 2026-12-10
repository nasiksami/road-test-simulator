import { townLayout, type GaragePlacement, type HouseModelInfo, type HousePlacement, type Placement } from '../render/houseLayout';
import { layoutRealBuildings } from '../render/realLayout';
import { layoutRealTrees } from '../render/realTrees';
import { townTrees, treeSize, type TreePlacement, type TreeSpecies } from '../render/treeLayout';
import { boxSolid, circleSolid, indexSolids, polygonSolid, type Solid, type SolidIndex } from '../sim/solids';
import { FURNITURE_RADIUS, townFurniture, type StreetFurniture } from './furniture';
import sceneryModels from './sceneryModels.json';
import { streetFurnitureOf, streetParkedCars } from './streetScenery';
import { BARRIER } from './boundary';
import type { StreetSurface } from './streetSurface';
import type { StreetWorld } from './streetWorld';
import type { Grid } from './types';

/* Where the solid things stand (fix pack after R8 stage (e)): the same layouts the renderer draws (houses, garages,
   blocks, trees, street furniture, signs, parked cars), turned into the circles and polygons the sim stops the car
   at (src/sim/solids.ts). The layout modules under src/render/ used here are plain arithmetic on the world data: no
   Three.js. The models' footprints come from src/world/sceneryModels.json (scripts/scenery-models.mjs), so the sim
   does not wait for, or depend on, the model files being loaded.

   Not solid: curbs (mountable, src/sim/curb.ts), garbage carts, tree crowns (only the trunk), and people. */

type P2 = [number, number];
const HOUSES = sceneryModels.houses as unknown as HouseModelInfo[];
const TREES = sceneryModels.trees as unknown as TreeSpecies[];
const SIGN_POST = 0.06, TRUNK_MIN = 0.1, FENCE_HALF = 0.06;

/** A model's rectangle on the ground: local x across, local z from `z0` (back) to `z1` (front), as placed. */
function placedRect(p: Placement, x0: number, x1: number, z0: number, z1: number, mirror = false): P2[] {
  const c = Math.cos(p.rotation), s = Math.sin(p.rotation);
  return ([[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as P2[]).map(([lx, lz]): P2 => {
    const mx = (mirror ? -lx : lx) * p.scale, mz = lz * p.scale;
    // Turn about +y, as the renderer and `footprint` do: x' = x cos + z sin, z' = -x sin + z cos.
    return [p.x + mx * c + mz * s, p.z - mx * s + mz * c];
  });
}

function buildingSolids(houses: HousePlacement[], garages: GaragePlacement[]): Solid[] {
  const byName = new Map(HOUSES.map((m) => [m.name, m]));
  const out: Solid[] = [];
  for (const h of houses) {
    const m = byName.get(h.model);
    if (m) out.push(polygonSolid('building', placedRect(h, m.x0, m.x1, m.z0, m.z1, h.mirror)));
  }
  for (const g of garages) out.push(polygonSolid('building', placedRect(g, -g.width / 2, g.width / 2, -g.depth, 0)));
  return out;
}

function treeSolids(trees: TreePlacement[]): Solid[] {
  const bySpecies = new Map(TREES.map((s) => [s.variant, s]));
  return trees.flatMap((t) => {
    const s = bySpecies.get(t.variant);
    return s ? [circleSolid('tree', t.x, t.z, Math.max(TRUNK_MIN, treeSize(t, s).trunk))] : [];
  });
}

function furnitureSolids(f: StreetFurniture): Solid[] {
  const out: Solid[] = [];
  for (const l of f.lights) out.push(circleSolid('pole', l.x, l.z, FURNITURE_RADIUS.light));
  for (const n of f.nameSigns) out.push(circleSolid('sign', n.x, n.z, SIGN_POST));
  // A barrier's face looks back down its street: its footprint is that deep along the street, and `width` across.
  for (const b of f.barriers) out.push(boxSolid('barrier', b.x, b.z, b.facing, BARRIER.depth, b.width));
  for (const h of f.hydrants) out.push(circleSolid('pole', h.x, h.z, FURNITURE_RADIUS.hydrant));
  for (const m of f.mailboxes) out.push(circleSolid('pole', m.x, m.z, FURNITURE_RADIUS.mailbox));
  for (const p of f.poles) out.push(circleSolid('pole', p.x, p.z, FURNITURE_RADIUS.pole));
  for (const run of f.fences) {
    const len = Math.hypot(run.x1 - run.x0, run.z1 - run.z0);
    if (len < 0.01) continue;
    const nx = (-(run.z1 - run.z0) / len) * FENCE_HALF, nz = ((run.x1 - run.x0) / len) * FENCE_HALF;
    out.push(polygonSolid('fence', [[run.x0 + nx, run.z0 + nz], [run.x1 + nx, run.z1 + nz], [run.x1 - nx, run.z1 - nz], [run.x0 - nx, run.z0 - nz]]));
  }
  return out;
}

const towns = new WeakMap<Grid, SolidIndex>();

/** The practice town's fixed solids. (Its parked cars come and go with the traffic: the sim has those itself.) */
export function townSolids(grid: Grid): SolidIndex {
  let index = towns.get(grid);
  if (!index) {
    const layout = townLayout(grid, HOUSES);
    const list = buildingSolids(layout.layout.houses, layout.layout.garages);
    const school = layout.layout.school;
    if (school) list.push(polygonSolid('building', placedRect(school, -school.width / 2, school.width / 2, -school.depth, 0)));
    list.push(...treeSolids(townTrees(grid, layout, HOUSES, TREES)));
    list.push(...furnitureSolids(townFurniture(grid)));
    for (const g of grid.intersections) for (const s of g.signs) list.push(circleSolid('sign', s.x, s.z + g.z, SIGN_POST));
    index = indexSolids(list);
    towns.set(grid, index);
  }
  return index;
}

const streets = new WeakMap<StreetWorld, SolidIndex>();

/** A street world's fixed solids: buildings, trees, street furniture and the cars parked along its curbs. `plans` is
    the world the furniture and parking plans are taken from (the practice town's, as the renderer does). */
export function streetSolids(world: StreetWorld, surface: StreetSurface, plans: Grid): SolidIndex {
  let index = streets.get(world);
  if (!index) {
    const real = layoutRealBuildings(world, surface, HOUSES);
    const list = buildingSolids(real.houses, real.garages);
    for (const b of real.blocks) list.push(polygonSolid('building', b.outline.map(([x, z]): P2 => [b.x + x, b.z + z])));
    list.push(...treeSolids(layoutRealTrees(world, surface, TREES)));
    list.push(...furnitureSolids(streetFurnitureOf(world, surface, plans.furniturePlan)));
    for (const c of streetParkedCars(world, surface, plans.parkingPlan)) list.push(boxSolid('parked', c.x, c.z, c.heading, c.length, c.width));
    index = indexSolids(list);
    streets.set(world, index);
  }
  return index;
}
