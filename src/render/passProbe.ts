import type * as THREE from 'three';

/* Measures what each part of a frame costs (performance work only; off unless the page is opened with `?perf=1`).
   A frame is cut into named parts: update, mirrors, shadows, main, ao, post. For each part it records the GPU time
   (EXT_disjoint_timer_query_webgl2: the time the graphics card spent, read back a few frames later), the time the
   page's own code spent sending it, and the draw calls and triangles. Only one GPU timer can run at a time, so
   starting a part ends the one before. */

export interface PartCost { gpuMs: number; cpuMs: number; calls: number; triangles: number }
export interface ProbeFrame {
  parts: Record<string, PartCost>;
  /** GPU timers of this frame not read back yet. */
  waiting: number;
  /** A GPU timer of this frame was thrown away (the card was interrupted): its GPU times are too low. */
  broken: boolean;
}

const TIME_ELAPSED = 0x88bf;
const GPU_DISJOINT = 0x8fbb;

export class PassProbe {
  private readonly gl: WebGL2RenderingContext;
  /** False where the browser does not offer GPU timers: CPU time and counts are still recorded. */
  readonly gpuTimers: boolean;
  private current: ProbeFrame = { parts: {}, waiting: 0, broken: false };
  private label: string | null = null;
  private query: WebGLQuery | null = null;
  private t0 = 0;
  private calls0 = 0;
  private triangles0 = 0;
  private pending: { frame: ProbeFrame; label: string; query: WebGLQuery }[] = [];

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.gpuTimers = this.gl.getExtension('EXT_disjoint_timer_query_webgl2') !== null;
  }

  /** Start a new frame's record and read back any GPU timers that have finished. Returns the new record: its GPU
      times fill in over the next few frames (`waiting` falls to 0). */
  frame(): ProbeFrame {
    this.end();
    this.poll();
    this.current = { parts: {}, waiting: 0, broken: false };
    return this.current;
  }

  /** The part being measured, or null. */
  get active(): string | null {
    return this.label;
  }

  /** Start measuring a part (ending the one before). Calling it again with a label already used this frame adds to it. */
  begin(label: string): void {
    this.end();
    this.label = label;
    const info = this.renderer.info.render;
    this.calls0 = info.calls;
    this.triangles0 = info.triangles;
    if (this.gpuTimers) {
      this.query = this.gl.createQuery();
      if (this.query) this.gl.beginQuery(TIME_ELAPSED, this.query);
    }
    this.t0 = performance.now();
  }

  end(): void {
    const label = this.label;
    if (label === null) return;
    const cpuMs = performance.now() - this.t0;
    const info = this.renderer.info.render;
    const part = (this.current.parts[label] ??= { gpuMs: 0, cpuMs: 0, calls: 0, triangles: 0 });
    part.cpuMs += cpuMs;
    part.calls += info.calls - this.calls0;
    part.triangles += info.triangles - this.triangles0;
    if (this.query) {
      this.gl.endQuery(TIME_ELAPSED);
      this.pending.push({ frame: this.current, label, query: this.query });
      this.current.waiting++;
      this.query = null;
    }
    this.label = null;
  }

  private poll(): void {
    const gl = this.gl;
    if (this.pending.length === 0) return;
    const disjoint = gl.getParameter(GPU_DISJOINT) === true;
    while (this.pending.length > 0) {
      const p = this.pending[0]!;
      if (gl.getQueryParameter(p.query, gl.QUERY_RESULT_AVAILABLE) !== true) break;
      const ns = gl.getQueryParameter(p.query, gl.QUERY_RESULT) as number;
      gl.deleteQuery(p.query);
      this.pending.shift();
      p.frame.waiting--;
      if (disjoint) p.frame.broken = true;
      else p.frame.parts[p.label]!.gpuMs += ns / 1e6;
    }
  }
}
