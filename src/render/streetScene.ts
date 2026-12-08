import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildStreetLaneGraph } from '../world/streetLaneGraph';
import { buildStreetSurface, type StreetSurface } from '../world/streetSurface';
import type { StreetWorld } from '../world/streetWorld';
import { realStreetGeometry, tileTriangles } from './realStreetGeometry';
import { buildGround } from './scenery';
import { streetTileMeshes } from './street';
import { setWorldUvs } from './surfaces';

/* The road surface of a street-and-junction world (R8 stage (c)): asphalt, junctions, curbs, the ground beside
   them, sidewalks, back lanes and painted lines, over one sheet of open ground.

   The geometry is built in 400 m ground tiles, then joined into one mesh per material (asphalt, concrete,
   grass, paint) for the whole map. Measured in the R8 performance pass, driver's seat at the exam centre:
   - tile by tile, the road was 30 or more draw calls in every pass (main view, ambient occlusion, each mirror):
     206 calls a frame on Medium;
   - in 800 m blocks: 177 calls a frame (191 at most), and the page's own work per frame 5.3 ms;
   - as one block: 133 calls (143 at most) and 4.4 ms. Every pass then pushes all 158,000 road triangles, which costs
     the built-in AMD chip about 0.1 ms a frame on Low.
   So the whole map is one block. If the map grows much, join by blocks of tiles instead. */
export class StreetScene {
  readonly group = new THREE.Group();
  /** Tiles and triangles built (the whole area, before culling). */
  readonly built: { tiles: number; meshes: number; triangles: number };

  constructor(world: StreetWorld, surface: StreetSurface = buildStreetSurface(world, buildStreetLaneGraph(world))) {
    this.group.name = 'street-world';
    const tiles = realStreetGeometry(world, surface);
    const groups = new Map<string, { material: THREE.Material; parts: THREE.Mesh[] }>();
    for (const tile of tiles) {
      for (const mesh of streetTileMeshes(tile)) {
        const material = mesh.material as THREE.Material;
        const key = material.uuid;
        const group = groups.get(key) ?? { material, parts: [] };
        group.parts.push(mesh);
        groups.set(key, group);
      }
    }
    let meshes = 0;
    for (const { material, parts } of groups.values()) {
      const geometry = mergeGeometries(parts.map((m) => m.geometry as THREE.BufferGeometry));
      if (!geometry) throw new Error('street scene: tiles of one material do not share their attributes');
      for (const m of parts) (m.geometry as THREE.BufferGeometry).dispose();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = parts[0]!.name;
      mesh.renderOrder = parts[0]!.renderOrder;
      mesh.userData.noCast = true;
      this.group.add(mesh);
      meshes++;
    }
    // Open ground under everything, centred on the area.
    const xs = world.outline.map((p) => p[0]), zs = world.outline.map((p) => p[1]);
    const ground = new THREE.Group();
    buildGround(ground, (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2, world.surfacePlan.groundY);
    // The sheet's grass is laid out in metres like every other surface here (it was one picture stretched over 2 km).
    ground.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g = o.geometry as THREE.BufferGeometry;
      g.translate(o.position.x, o.position.y, o.position.z);
      o.position.set(0, 0, 0);
      setWorldUvs(g);
      o.userData.noCast = true;
    });
    this.group.add(ground);
    this.built = { tiles: tiles.length, meshes, triangles: tileTriangles(tiles).total };
  }
}
