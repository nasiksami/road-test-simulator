import * as THREE from 'three';
import { buildLaneGraph, type LaneEdge, type LaneGraph } from '../world/laneGraph';
import type { P2 } from '../world/sight';
import type { Grid } from '../world/types';

/* The lane graph drawn over the road (R6 stage (a)): a debug view, off by default, switched in the F1 panel
   ("Lane graph overlay"). Built the first time it is shown:
     white   street lanes and back lanes (pink: in the school zone)   yellow  turning paths through the intersections
     grey    driveway, parking and lane-mouth stubs   cyan    pedestrian paths, 0.35 m ribbons (crosswalks brighter)
     red     conflict points (crosses)            bars    holds: red stop line, orange crosswalk, green signal
   Each vehicle path has an arrowhead at its middle, pointing the way traffic goes. It casts no shadow and reads the
   world only. Two draw calls while shown: the lines and the people's ribbons. */

const COLOURS = {
  lane: new THREE.Color('#f2f2f2'), school: new THREE.Color('#ff9ed2'), backLane: new THREE.Color('#d9d9d9'), turn: new THREE.Color('#ffd21f'),
  stub: new THREE.Color('#8f8f8f'), ped: new THREE.Color('#25c6d9'), crosswalk: new THREE.Color('#5ef2ff'),
  conflict: new THREE.Color('#ff2a2a'), pedConflict: new THREE.Color('#ff7ad9'),
  stop: new THREE.Color('#ff2a2a'), crosswalkHold: new THREE.Color('#ff9a1f'), signal: new THREE.Color('#2aff6a'), yield: new THREE.Color('#ffffff'),
};
/** Heights of the lines: above the curbs, sidewalks and back lanes (up to 0.15 m), so none hides under them. */
const ROAD_Y = 0.2;
/** Width of the people's path ribbons (m). */
const PED_WIDTH = 0.35;

export class LaneOverlay {
  readonly group = new THREE.Group();
  private built = false;

  constructor(private readonly world: Grid) {
    this.group.name = 'lane-graph';
    this.group.visible = false;
  }

  /** Show or hide it; built on first show. */
  setVisible(on: boolean): void {
    if (on && !this.built) { this.build(buildLaneGraph(this.world)); this.built = true; }
    this.group.visible = on;
  }

  private build(graph: LaneGraph): void {
    const pos: number[] = [], col: number[] = [];
    const seg = (a: P2, b: P2, y: number, c: THREE.Color): void => {
      pos.push(a[0], y, a[1], b[0], y, b[1]);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    };
    // Long straight pieces (a back lane is one 200 to 300 m edge) are drawn in short lengths: a single line reaching far
    // behind the camera did not draw at all in testing.
    const line = (pts: P2[], y: number, c: THREE.Color): void => {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!, b = pts[i]!, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
        for (let k = 0; k < n; k++) seg([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n], y, c);
      }
    };
    const pedY = ROAD_Y + 0.06;

    const colourOf = (e: LaneEdge): THREE.Color => (e.kind === 'turn' ? COLOURS.turn : e.kind === 'lane' ? (e.schoolZone ? COLOURS.school : COLOURS.lane) : e.kind === 'backLane' ? COLOURS.backLane : COLOURS.stub);
    for (const e of graph.edges) {
      const c = colourOf(e);
      line(e.points, ROAD_Y, c);
      // Arrowhead at the middle of the path.
      let half = e.length / 2;
      for (let i = 1; i < e.points.length; i++) {
        const a = e.points[i - 1]!, b = e.points[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (half > l) { half -= l; continue; }
        const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], tip: P2 = [a[0] + u[0] * half, a[1] + u[1] * half];
        const size = e.kind === 'lane' || e.kind === 'turn' ? 0.7 : 0.4;
        for (const side of [-1, 1]) seg(tip, [tip[0] - u[0] * size - u[1] * side * size * 0.6, tip[1] - u[1] * size + u[0] * side * size * 0.6], ROAD_Y, c);
        break;
      }
    }
    for (const n of graph.nodes) {
      if (!n.holds.length) continue;
      // A bar across the lane at the hold, its direction from the edges leaving the node.
      const out = graph.edges.find((e) => e.from === n.id);
      const a = out?.points[0], b = out?.points[1];
      if (!a || !b) continue;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), across: P2 = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
      n.holds.forEach((h, i) => {
        const c = h.kind === 'stop' ? COLOURS.stop : h.kind === 'signal' ? COLOURS.signal : h.kind === 'yield' ? COLOURS.yield : COLOURS.crosswalkHold;
        // Several holds at one node: drawn one behind the other, the first at the node.
        const back = i * 0.35, bx = n.x - ((b[0] - a[0]) / l) * back, bz = n.z - ((b[1] - a[1]) / l) * back;
        for (const w of [0, 0.08]) seg([bx + across[0] * 1.4 - ((b[0] - a[0]) / l) * w, bz + across[1] * 1.4 - ((b[1] - a[1]) / l) * w], [bx - across[0] * 1.4 - ((b[0] - a[0]) / l) * w, bz - across[1] * 1.4 - ((b[1] - a[1]) / l) * w], ROAD_Y + 0.01, c);
      });
    }
    // People's paths are flat ribbons, not lines: WebGL draws every line one pixel wide, which was hard to see from high up.
    const rPos: number[] = [], rCol: number[] = [];
    const ribbon = (pts: P2[], y: number, c: THREE.Color): void => {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!, b = pts[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) continue;
        const nx = (-(b[1] - a[1]) / l) * (PED_WIDTH / 2), nz = ((b[0] - a[0]) / l) * (PED_WIDTH / 2);
        const quad: P2[] = [[a[0] + nx, a[1] + nz], [a[0] - nx, a[1] - nz], [b[0] - nx, b[1] - nz], [a[0] + nx, a[1] + nz], [b[0] - nx, b[1] - nz], [b[0] + nx, b[1] + nz]];
        for (const [x, z] of quad) { rPos.push(x, y, z); rCol.push(c.r, c.g, c.b); }
      }
    };
    for (const e of graph.ped.edges) ribbon(e.points, pedY, e.kind === 'crosswalk' ? COLOURS.crosswalk : COLOURS.ped);
    if (rPos.length) {
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rg.setAttribute('color', new THREE.Float32BufferAttribute(rCol, 3));
      const ribbons = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide }));
      ribbons.renderOrder = 3;
      ribbons.frustumCulled = false;
      this.group.add(ribbons);
    }
    const cross = (x: number, z: number, y: number, r: number, c: THREE.Color): void => {
      seg([x - r, z - r], [x + r, z + r], y, c);
      seg([x - r, z + r], [x + r, z - r], y, c);
    };
    for (const c of graph.conflicts) cross(c.x, c.z, ROAD_Y + 0.02, 0.35, COLOURS.conflict);
    for (const c of graph.pedConflicts) cross(c.x, c.z, pedY + 0.02, 0.2, COLOURS.pedConflict);   // above the ribbons

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false }));
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }
}
