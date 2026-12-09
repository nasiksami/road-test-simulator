import type { PartCost, ProbeFrame } from '../render/passProbe';

/* Performance runs (`?perf=1`, driven by scripts/perf-run.mjs): a frame log and a simple route follower.
   Not part of the game: nothing here runs unless the page is opened with `?perf=1`.

   The log keeps, for every frame: the time since the frame before (what the player sees), the time the page's own
   code took, the parts of the frame as the pass probe measured them, and the counters that explain a long frame
   (compiled shaders, textures and geometries on the graphics card, the script heap). */

export interface PerfCounters { programs: number; textures: number; geometries: number }

export interface PerfFrame {
  /** Milliseconds since the frame before (display frame time). */
  frameMs: number;
  /** Milliseconds the frame callback itself ran. */
  jsMs: number;
  /** Script heap in use, MB (needs Chrome's --enable-precise-memory-info to be exact). */
  heapMb: number;
  counters: PerfCounters;
  x: number;
  z: number;
  probe: ProbeFrame | null;
}

/** One recorded stretch, as plain numbers for the script that started it. */
export interface PerfRecording {
  frames: number;
  frameMs: number[];
  jsMs: number[];
  heapMb: number[];
  programs: number[];
  textures: number[];
  geometries: number[];
  x: number[];
  z: number[];
  /** Per part of the frame: one value per frame (0 where the part did not run). */
  parts: Record<string, { gpuMs: number[]; cpuMs: number[]; calls: number[]; triangles: number[] }>;
  /** Frames whose GPU timers were interrupted or never read back. */
  gpuMissing: number;
}

const round = (v: number, places: number): number => { const k = 10 ** places; return Math.round(v * k) / k; };

export class PerfLog {
  private frames: PerfFrame[] = [];
  recording = false;

  frame(f: PerfFrame): void {
    if (!this.recording) return;
    this.frames.push(f);
    // A mark a browser trace can be lined up with (scripts/perf-run.mjs --trace).
    if (f.frameMs > 25) performance.mark(`long-frame ${f.frameMs.toFixed(1)}`);
  }

  start(): void {
    this.frames = [];
    this.recording = true;
  }

  /** Stop and hand back the stretch. Call a few frames after the last one of interest, so GPU timers are in. */
  stop(): PerfRecording {
    this.recording = false;
    const frames = this.frames;
    this.frames = [];
    const labels = new Set<string>();
    for (const f of frames) for (const label of Object.keys(f.probe?.parts ?? {})) labels.add(label);
    const parts: PerfRecording['parts'] = {};
    for (const label of labels) {
      const of = (key: keyof PartCost, places: number): number[] => frames.map((f) => round(f.probe?.parts[label]?.[key] ?? 0, places));
      parts[label] = { gpuMs: of('gpuMs', 3), cpuMs: of('cpuMs', 3), calls: of('calls', 0), triangles: of('triangles', 0) };
    }
    return {
      frames: frames.length,
      frameMs: frames.map((f) => round(f.frameMs, 2)),
      jsMs: frames.map((f) => round(f.jsMs, 2)),
      heapMb: frames.map((f) => round(f.heapMb, 2)),
      programs: frames.map((f) => f.counters.programs),
      textures: frames.map((f) => f.counters.textures),
      geometries: frames.map((f) => f.counters.geometries),
      x: frames.map((f) => round(f.x, 1)),
      z: frames.map((f) => round(f.z, 1)),
      parts,
      gpuMissing: frames.filter((f) => !f.probe || f.probe.broken || f.probe.waiting > 0).length,
    };
  }
}

/** Script heap in use (MB), or 0 where the browser does not say. */
export function heapMb(): number {
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? memory.usedJSHeapSize / 1048576 : 0;
}

/** Follows a line at a steady speed, slowing for corners and turning at a limited rate: a stand-in for a driver, so
    a performance run shows the same streets in the same order every time. Pure. Heading 0 = north, clockwise. */
export class RouteFollower {
  private readonly pts: [number, number][] = [];
  private readonly at: number[] = [0];
  private s = 0;
  private h: number;
  readonly length: number;

  constructor(line: readonly (readonly [number, number])[], private readonly speed: number, private readonly cornerSpeed = 5.5, private readonly turnRate = 1.05) {
    for (const p of line) {
      const last = this.pts[this.pts.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.05) this.pts.push([p[0], p[1]]);
    }
    if (this.pts.length < 2) throw new Error('RouteFollower: the line needs two points');
    for (let i = 1; i < this.pts.length; i++) this.at.push(this.at[i - 1]! + Math.hypot(this.pts[i]![0] - this.pts[i - 1]![0], this.pts[i]![1] - this.pts[i - 1]![1]));
    this.length = this.at[this.at.length - 1]!;
    this.h = this.bearing(0);
  }

  get done(): boolean {
    return this.s >= this.length;
  }

  get travelled(): number {
    return this.s;
  }

  private segment(s: number): number {
    let i = 1;
    while (i < this.pts.length - 1 && this.at[i]! <= s) i++;
    return i;
  }

  private bearing(s: number): number {
    const i = this.segment(s), a = this.pts[i - 1]!, b = this.pts[i]!;
    return Math.atan2(b[0] - a[0], -(b[1] - a[1]));
  }

  /** Move on by `dt` seconds. Returns the pose and speed (m/s). */
  advance(dt: number): { x: number; z: number; h: number; v: number } {
    const want = this.bearing(this.s);
    let error = want - this.h;
    while (error > Math.PI) error -= 2 * Math.PI;
    while (error < -Math.PI) error += 2 * Math.PI;
    const turn = Math.sign(error) * Math.min(Math.abs(error), this.turnRate * dt);
    this.h += turn;
    // Slow before a corner (within 12 m of a bend of more than 20 degrees) and until the car has turned into it.
    let ahead = this.bearing(Math.min(this.length, this.s + 12)) - want;
    while (ahead > Math.PI) ahead -= 2 * Math.PI;
    while (ahead < -Math.PI) ahead += 2 * Math.PI;
    const v = this.done ? 0 : Math.abs(error) > 0.14 || Math.abs(ahead) > 0.35 ? this.cornerSpeed : this.speed;
    this.s = Math.min(this.length, this.s + v * dt);
    const i = this.segment(this.s), a = this.pts[i - 1]!, b = this.pts[i]!;
    const k = (this.s - this.at[i - 1]!) / Math.max(1e-6, this.at[i]! - this.at[i - 1]!);
    return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k, h: this.h, v };
  }
}
