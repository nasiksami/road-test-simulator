import * as THREE from 'three';
import { pointOn, trafficMapFor } from '../sim/trafficMap';
import type { AiState, SimState } from '../sim/types';
import type { Grid } from '../world/types';

/* The traffic AI drawn over the road (R6 stage (c1)): a debug view, off by default, switched in the F1 panel ("Traffic
   AI: planned paths and states"). For each AI car, its route for the next 60 m and an outline of the car, coloured by
   what it is doing:
     green   cruising (free road)        cyan    following a car or the player
     orange  slowing for a stop line, a crosswalk or a gap        red     holding (standing at one)
     violet  going round a corner (the lane graph already uses yellow for turning paths)        grey    parked
   (c2): flat ribbons, like the people's paths in the lane overlay, not lines: WebGL draws every line one pixel wide,
   which was hard to see from high up. The route is a dashed 0.4 m ribbon, so it stands apart from the lane graph's
   solid lines when both are shown; the outline is a 0.15 m ribbon with a bar across the front.
   It reads sim state only and never changes it. One draw call while shown, rebuilt each frame. */

const COLOURS: Record<AiState, THREE.Color> = {
  cruising: new THREE.Color('#5dff5a'), following: new THREE.Color('#2ad4ff'), stopping: new THREE.Color('#ffa31a'),
  holding: new THREE.Color('#ff2a2a'), turning: new THREE.Color('#b56bff'), parked: new THREE.Color('#9a9a9a'),
};
/** Just above the lane overlay's lines (0.2 m) and ribbons, so both read when shown together. */
const Y = 0.26;
const AHEAD = 60;
const STEP = 2;
/** Ribbon widths (m): the route, and the car's outline. */
const ROUTE_WIDTH = 0.4;
const OUTLINE_WIDTH = 0.15;
/** Segments per car: half the route steps (dashed), the outline's four sides and the front bar. */
const MAX_VERTICES = 32 * (AHEAD / STEP / 2 + 6) * 6;

export class AiOverlay {
  readonly group = new THREE.Group();
  private readonly positions = new Float32Array(MAX_VERTICES * 3);
  private readonly colours = new Float32Array(MAX_VERTICES * 3);
  private readonly geometry = new THREE.BufferGeometry();

  constructor(private readonly world: Grid) {
    this.group.name = 'ai-paths';
    this.group.visible = false;
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colours, 3).setUsage(THREE.DynamicDrawUsage));
    const ribbons = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, depthTest: false, side: THREE.DoubleSide }));
    ribbons.renderOrder = 4;
    ribbons.frustumCulled = false;
    this.group.add(ribbons);
  }

  update(sim: SimState, on: boolean): void {
    this.group.visible = on;
    if (!on) return;
    const map = trafficMapFor(this.world);
    let n = 0;
    const vertex = (x: number, z: number, c: THREE.Color): void => {
      this.positions.set([x, Y, z], n * 3);
      this.colours.set([c.r, c.g, c.b], n * 3);
      n++;
    };
    /** A flat quad from a to b, `w` wide (two triangles). */
    const seg = (ax: number, az: number, bx: number, bz: number, w: number, c: THREE.Color): void => {
      if (n + 6 > MAX_VERTICES) return;
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const sx = (-(bz - az) / l) * (w / 2), sz = ((bx - ax) / l) * (w / 2);
      vertex(ax + sx, az + sz, c); vertex(ax - sx, az - sz, c); vertex(bx + sx, bz + sz, c);
      vertex(bx + sx, bz + sz, c); vertex(ax - sx, az - sz, c); vertex(bx - sx, bz - sz, c);
    };
    for (const car of sim.ai) {
      const c = COLOURS[car.state];
      // The route ahead, dashed.
      let leg = car.leg, s = car.s, px = car.x, pz = car.z;
      for (let d = STEP, dash = 0; d <= AHEAD; d += STEP, dash++) {
        s += STEP;
        while (leg < car.route.length && s > map.graph.edges[car.route[leg]!]!.length) { s -= map.graph.edges[car.route[leg]!]!.length; leg++; }
        if (leg >= car.route.length) break;
        const p = pointOn(map, car.route[leg]!, s);
        if (dash % 2 === 0) seg(px, pz, p.x, p.z, ROUTE_WIDTH, c);
        px = p.x; pz = p.z;
      }
      // The car's outline, with a bar across the front.
      const fx = Math.sin(car.h), fz = -Math.cos(car.h), rx = -fz, rz = fx;
      const hl = car.length / 2, hw = car.width / 2;
      const corner = (a: number, b: number): [number, number] => [car.x + fx * a * hl + rx * b * hw, car.z + fz * a * hl + rz * b * hw];
      const k = [corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)];
      for (let i = 0; i < 4; i++) seg(k[i]![0], k[i]![1], k[(i + 1) % 4]![0], k[(i + 1) % 4]![1], OUTLINE_WIDTH, c);
      const bar = corner(0.7, -1), bar2 = corner(0.7, 1);
      seg(bar[0], bar[1], bar2[0], bar2[1], OUTLINE_WIDTH * 2, c);
    }
    this.geometry.setDrawRange(0, n);
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }
}
