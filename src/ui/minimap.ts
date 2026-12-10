import type { SimState } from '../sim/types';
import type { SolidIndex } from '../sim/solids';
import type { LaneGraph } from '../world/laneGraph';
import { cumulative, minimapRange, nextTurn, piecesByCell, progressOn, turnsAtJunctions, turnsOf, waterAreas, type P2, type Turn } from './minimapMath';

/* The round minimap in the bottom corner (fix pack after R8 stage (e)). It turns with the car (ahead is up), with a
   north marker on the rim; shows the streets, the buildings faintly, the river, the traffic as dots, the player as
   an arrow, and the test route as a line with its next turn picked out; and it sees further as the car goes faster.

   Cheap by construction: a 2D canvas of its own, a few hundred pixels across, drawn from the world's data. The
   streets, buildings and water are made into paths once, in cells of 128 m; a frame strokes the dozen cells in
   range under one transform. It is redrawn every other frame. No 3D pass, nothing uploaded to the GPU by us. */

const CELL = 128;
const MAX_PIECE = 32;
const LANE_WIDTH = 4.2;            // drawn a little wider than a lane so lanes side by side close up into a road
const MS_TO_KMH = 3.6;
const COLOURS = {
  ground: 'rgba(22, 27, 32, 0.86)', island: 'rgb(30, 36, 42)', road: '#8d949c', building: 'rgba(255, 255, 255, 0.13)', water: '#3f78b5',
  route: '#f2c230', turn: '#ffffff', car: '#10151a', carEdge: '#ffffff', player: '#ff5a3c', rim: 'rgba(255, 255, 255, 0.55)', north: '#ff5a3c',
};

export interface MinimapSource {
  graph: LaneGraph;
  /** The fixed solid things: the buildings among them are drawn. */
  solids: SolidIndex | null;
  /** Bank lines of the river and other water. */
  water: readonly (readonly P2[])[];
  /** The test route's driven line, or null. */
  route: readonly P2[] | null;
  /** Junctions as [x, z, radius]. If given, only turns of the route made at one are picked out as the next turn. */
  junctions?: readonly (readonly [number, number, number])[];
  /** Names of the larger streets and where to write each (several places along a long street). */
  labels?: readonly { name: string; x: number; z: number }[];
}

interface Cell { roads: Path2D; buildings: Path2D | null }

export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cells = new Map<string, Cell>();
  private readonly water: Path2D | null;
  private readonly waterFill: Path2D | null = null;
  private readonly islands: Path2D | null = null;
  private readonly route: Path2D | null;
  private readonly routeAt: number[];
  private readonly turns: Turn[];
  private progress: number | undefined;
  private range = 0;
  private frames = 0;
  private size = 0;
  /** The street the car is on, or was last on (kept through an intersection). */
  private street = '';
  /** Time the last redraw took (ms), for the performance log. */
  lastMs = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly src: MinimapSource) {
    this.ctx = canvas.getContext('2d')!;
    const cellOf = (i: number, j: number): Cell => {
      const k = `${i},${j}`;
      let c = this.cells.get(k);
      if (!c) { c = { roads: new Path2D(), buildings: null }; this.cells.set(k, c); }
      return c;
    };
    for (const e of src.graph.edges) {
      if (e.kind !== 'lane' && e.kind !== 'turn') continue;
      for (const p of piecesByCell(e.points, MAX_PIECE, CELL)) {
        const c = cellOf(p.i, p.j);
        c.roads.moveTo(p.a[0], p.a[1]);
        c.roads.lineTo(p.b[0], p.b[1]);
      }
    }
    if (src.solids) {
      for (const s of new Set([...src.solids.cells.values()].flat())) {
        if (s.kind !== 'building' || !s.poly) continue;
        const c = cellOf(Math.floor(s.x / CELL), Math.floor(s.z / CELL));
        c.buildings ??= new Path2D();
        s.poly.forEach((p, n) => (n ? c.buildings!.lineTo(p[0], p[1]) : c.buildings!.moveTo(p[0], p[1])));
        c.buildings.closePath();
      }
    }
    // Water: filled where the bank lines close into an area, a line where they do not.
    const trace = (path: Path2D, line: readonly P2[], close: boolean): void => { line.forEach((p, n) => (n ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1]))); if (close) path.closePath(); };
    const water = waterAreas(src.water);
    this.water = water.open.length ? new Path2D() : null;
    for (const line of water.open) trace(this.water!, line, false);
    if (water.areas.length) { this.waterFill = new Path2D(); for (const a of water.areas) trace(this.waterFill, a, true); }
    if (water.islands.length) { this.islands = new Path2D(); for (const a of water.islands) trace(this.islands, a, true); }
    this.route = src.route ? new Path2D() : null;
    src.route?.forEach((p, n) => (n ? this.route!.lineTo(p[0], p[1]) : this.route!.moveTo(p[0], p[1])));
    this.routeAt = src.route ? cumulative(src.route) : [];
    const turns = src.route ? turnsOf(src.route) : [];
    this.turns = src.junctions ? turnsAtJunctions(turns, src.junctions) : turns;
  }

  /** Call every frame. `near` and `far` are the metres seen standing still and at speed. */
  draw(sim: SimState, shown: boolean, near: number, far: number, street: string | null = null): void {
    if (street) this.street = street;
    if (this.canvas.hidden !== !shown) this.canvas.hidden = !shown;
    if (!shown || this.frames++ % 2) return;
    const t0 = performance.now();
    const css = this.canvas.clientWidth || 176;
    const px = Math.round(css * Math.min(window.devicePixelRatio || 1, 2));
    if (px !== this.size) { this.size = px; this.canvas.width = px; this.canvas.height = px; }
    const g = this.ctx, car = sim.car, R = px / 2;
    // The view widens smoothly with speed.
    const want = minimapRange(Math.hypot(car.v, car.vy) * MS_TO_KMH, near, far);
    this.range = this.range ? this.range + (want - this.range) * 0.08 : want;
    const scale = (R - 3) / this.range;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, px, px);
    g.save();
    g.beginPath();
    g.arc(R, R, R - 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = COLOURS.ground;
    g.fillRect(0, 0, px, px);
    // World to minimap: the car in the middle, the way it faces up (x east and z south are already right and down).
    g.translate(R, R);
    g.rotate(-car.h);
    g.scale(scale, scale);
    g.translate(-car.x, -car.z);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    if (this.waterFill) { g.fillStyle = COLOURS.water; g.fill(this.waterFill); }
    if (this.islands) { g.fillStyle = COLOURS.island; g.fill(this.islands); }
    if (this.water) { g.strokeStyle = COLOURS.water; g.lineWidth = 9; g.stroke(this.water); }
    const reach = this.range + MAX_PIECE;
    const i0 = Math.floor((car.x - reach) / CELL), i1 = Math.floor((car.x + reach) / CELL);
    const j0 = Math.floor((car.z - reach) / CELL), j1 = Math.floor((car.z + reach) / CELL);
    g.fillStyle = COLOURS.building;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const c = this.cells.get(`${i},${j}`); if (c?.buildings) g.fill(c.buildings); }
    g.strokeStyle = COLOURS.road;
    g.lineWidth = LANE_WIDTH;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const c = this.cells.get(`${i},${j}`); if (c) g.stroke(c.roads); }

    if (this.route && this.src.route) {
      g.strokeStyle = COLOURS.route;
      g.lineWidth = 3.2 / scale * (px / 176);
      g.stroke(this.route);
      this.progress = progressOn(this.src.route, this.routeAt, car.x, car.z, this.progress);
      const turn = nextTurn(this.turns, this.progress);
      if (turn) {
        // The next turn: its stretch of the line in white, and a ring round it.
        g.strokeStyle = COLOURS.turn;
        g.lineWidth = 4.4 / scale * (px / 176);
        g.beginPath();
        let started = false;
        for (let k = 0; k < this.src.route.length; k++) {
          if (this.routeAt[k]! < turn.from - 14 || this.routeAt[k]! > turn.to + 14) continue;
          const p = this.src.route[k]!;
          if (started) g.lineTo(p[0], p[1]); else { g.moveTo(p[0], p[1]); started = true; }
        }
        g.stroke();
        // The ring, unless it would sit on the player's arrow: the white stretch of line is enough that close.
        if (Math.hypot(turn.x - car.x, turn.z - car.z) * scale > 20 * (px / 176)) {
          g.lineWidth = 1.6 / scale * (px / 176);
          g.beginPath();
          g.arc(turn.x, turn.z, 9 / scale * (px / 176), 0, Math.PI * 2);
          g.stroke();
        }
      }
    }

    g.fillStyle = COLOURS.car;
    g.strokeStyle = COLOURS.carEdge;
    g.lineWidth = 1.3 / scale * (px / 176);
    const dot = 4 / scale * (px / 176);
    for (const o of sim.ai) {
      if (Math.abs(o.x - car.x) > this.range || Math.abs(o.z - car.z) > this.range) continue;
      g.beginPath();
      g.arc(o.x, o.z, dot, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    g.restore();

    const u = px / 176;
    // The rim, and north on it.
    g.strokeStyle = COLOURS.rim;
    g.lineWidth = 2 * u;
    g.beginPath(); g.arc(R, R, R - 2 * u, 0, Math.PI * 2); g.stroke();
    const nx = R + Math.sin(-car.h) * (R - 10 * u), ny = R - Math.cos(-car.h) * (R - 10 * u);
    g.fillStyle = COLOURS.north;
    g.beginPath(); g.arc(nx, ny, 8 * u, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff';
    g.font = `700 ${Math.round(10 * u)}px system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('N', nx, ny + 0.5 * u);
    // Names of the larger streets, upright whichever way the map is turned: for each name the place nearest the
    // car that is on the map, clear of the arrow, the rim and the name of the street the car is on.
    if (this.src.labels) {
      const cos = Math.cos(-car.h), sin = Math.sin(-car.h);
      const nearest = new Map<string, { sx: number; sy: number; d: number }>();
      for (const l of this.src.labels) {
        if (l.name === this.street) continue;
        const dx = (l.x - car.x) * scale, dy = (l.z - car.z) * scale;
        const sx = dx * cos - dy * sin, sy = dx * sin + dy * cos, d = Math.hypot(sx, sy);
        if (d > R - 30 * u || d < 22 * u || sy > R - 46 * u) continue;
        const had = nearest.get(l.name);
        if (!had || d < had.d) nearest.set(l.name, { sx, sy, d });
      }
      g.font = `700 ${Math.round(9.5 * u)}px system-ui, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = 3 * u;
      g.strokeStyle = 'rgba(12, 15, 19, 0.9)';
      g.fillStyle = '#e9edf2';
      for (const [name, p] of nearest) { g.strokeText(name, R + p.sx, R + p.sy); g.fillText(name, R + p.sx, R + p.sy); }
    }
    // The street the car is on, across the bottom.
    if (this.street) {
      g.font = `800 ${Math.round(11 * u)}px system-ui, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = Math.min(R * 1.25, g.measureText(this.street).width + 16 * u), h = 17 * u, y = px - 30 * u;
      g.fillStyle = '#1d4f9e';
      g.beginPath(); g.roundRect(R - w / 2, y - h / 2, w, h, 4 * u); g.fill();
      g.strokeStyle = 'rgba(255, 255, 255, 0.9)'; g.lineWidth = 1.2 * u; g.stroke();
      g.fillStyle = '#ffffff';
      g.fillText(this.street, R, y + 0.5 * u, w - 8 * u);
    }
    // The player last, so nothing is ever drawn over it: an arrow in the middle, pointing up, edged in white.
    g.fillStyle = COLOURS.player;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.4 * u;
    g.beginPath();
    g.moveTo(R, R - 8 * u); g.lineTo(R + 5.5 * u, R + 6 * u); g.lineTo(R, R + 3 * u); g.lineTo(R - 5.5 * u, R + 6 * u);
    g.closePath();
    g.fill(); g.stroke();
    this.lastMs = performance.now() - t0;
  }
}
