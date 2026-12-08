import * as THREE from 'three';
import { buildStreetLaneGraph } from '../world/streetLaneGraph';
import { buildStreetSurface, type StreetSurface } from '../world/streetSurface';
import type { StreetWorld } from '../world/streetWorld';
import { realStreetGeometry, tileTriangles } from './realStreetGeometry';
import { buildGround } from './scenery';
import { streetTileMeshes } from './street';
import { setWorldUvs } from './surfaces';

/* The road surface of a street-and-junction world (R8 stage (c)): asphalt, junctions, curbs, the ground beside
   them, sidewalks, back lanes and painted lines, in ground tiles the renderer culls one by one, over one sheet of
   open ground. Buildings, trees, signs and traffic come in later stages. */
export class StreetScene {
  readonly group = new THREE.Group();
  /** Tiles and triangles built (the whole area, before culling). */
  readonly built: { tiles: number; meshes: number; triangles: number };

  private readonly tiles: { mesh: THREE.Mesh; box: THREE.Box3 }[] = [];

  /** For a mirror's picture: hide the road tiles further than `range` metres from `from`. Returns the undo. */
  hideFar(from: THREE.Vector3, range: number): () => void {
    const hidden: THREE.Mesh[] = [];
    for (const t of this.tiles) if (t.mesh.visible && t.box.distanceToPoint(from) > range) { t.mesh.visible = false; hidden.push(t.mesh); }
    return () => { for (const m of hidden) m.visible = true; };
  }

  constructor(world: StreetWorld, surface: StreetSurface = buildStreetSurface(world, buildStreetLaneGraph(world))) {
    this.group.name = 'street-world';
    const tiles = realStreetGeometry(world, surface);
    let meshes = 0;
    for (const tile of tiles) {
      for (const mesh of streetTileMeshes(tile)) {
        mesh.userData.noCast = true;
        mesh.geometry.computeBoundingBox();
        this.tiles.push({ mesh, box: mesh.geometry.boundingBox!.clone() });
        this.group.add(mesh);
        meshes++;
      }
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
