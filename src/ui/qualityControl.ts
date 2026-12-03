import {
  HIGH, LOW, MEDIUM, TARGET_FPS, applyPreset, presetAfterMeasuring, presetForGpu, type PresetIndex,
} from '../config/quality';
import { PRESET_NAMES, type QualityTuning } from '../config/tuning';
import type { BenchResult, BenchView } from './benchReport';

/* Chooses the quality preset on first run and runs the F1 panel's benchmark.
   Both work the same way: switch preset, let it settle, then time real frames. The benchmark measures each preset
   from the driver's seat (mirrors on, as the preset has them) and from the near chase view, and also averages the
   draw calls and triangles per frame. */

const CHOSEN_KEY = 'rts.quality.chosen';
const SETTLE_MS = 1500;        // shaders compile and buffers are rebuilt right after a switch
const MEASURE_MS = 2500;
const STALL_MS = 500;          // a frame this long means the tab was hidden: start the sample again

interface Sample {
  elapsed: number;
  frames: number;
  total: number;
  worst: number;
  calls: number;
  triangles: number;
}

const newSample = (): Sample => ({ elapsed: 0, frames: 0, total: 0, worst: 0, calls: 0, triangles: 0 });

/** What the benchmark needs from the game: put the camera in a view, put it back, and read the draw counts. */
export interface BenchHooks {
  show(view: BenchView): void;
  restore(): void;
  stats(): { calls: number; triangles: number };
}

export interface QualityControlOptions {
  quality: QualityTuning;
  gpuName: string;
  /** A preset from the address bar (`?quality=low`), which switches the automatic choice off. */
  forced?: PresetIndex;
  /** Called after this class changes the quality values, so the menu and panel can follow. */
  onChange: () => void;
  /** Benchmark progress and results, as text for the panel. */
  report: (text: string) => void;
  /** Camera and draw-count hooks for the benchmark (without them it measures the current view only). */
  bench?: BenchHooks;
  /** The finished benchmark's results. */
  onResults?: (results: BenchResult[]) => void;
}

const VIEW_LABEL: Record<BenchView, string> = { driver: "driver's seat", chase: 'near chase' };

export class QualityControl {
  private readonly q: QualityTuning;
  private mode: 'idle' | 'firstRun' | 'benchmark' = 'idle';
  private sample = newSample();
  private queue: Array<{ preset: PresetIndex; view: BenchView }> = [];
  private results: BenchResult[] = [];
  private current: BenchView = 'driver';
  private restore: QualityTuning | null = null;

  constructor(private readonly options: QualityControlOptions) {
    this.q = options.quality;
    if (options.forced !== undefined) {
      applyPreset(this.q, options.forced);
    } else if (!this.alreadyChosen()) {
      // First run on this computer: guess from the graphics card, then check the guess against real frames.
      applyPreset(this.q, presetForGpu(options.gpuName));
      this.mode = 'firstRun';
    }
  }

  get benchmarking(): boolean {
    return this.mode === 'benchmark';
  }

  /** The player picked a setting by hand: keep it, and stop second-guessing. */
  userChanged(): void {
    if (this.mode === 'benchmark') return;
    this.mode = 'idle';
    this.remember('manual');
  }

  startBenchmark(): void {
    if (this.mode === 'benchmark') return;
    this.restore = { ...this.q };
    const views: BenchView[] = this.options.bench ? ['driver', 'chase'] : ['driver'];
    this.queue = [LOW, MEDIUM, HIGH].flatMap((preset) => views.map((view) => ({ preset: preset as PresetIndex, view })));
    this.results = [];
    this.mode = 'benchmark';
    this.next();
  }

  /** Call once per rendered frame with the real frame time in milliseconds. */
  frame(frameMs: number): void {
    if (this.mode === 'idle') return;
    if (frameMs > STALL_MS || document.hidden) {
      this.sample = newSample();
      return;
    }
    const s = this.sample;
    s.elapsed += frameMs;
    if (s.elapsed < SETTLE_MS) return;
    s.frames++;
    s.total += frameMs;
    s.worst = Math.max(s.worst, frameMs);
    if (this.mode === 'benchmark' && this.options.bench) {
      const d = this.options.bench.stats();
      s.calls += d.calls;
      s.triangles += d.triangles;
    }
    if (s.total < MEASURE_MS) return;

    const fps = (1000 * s.frames) / s.total;
    if (this.mode === 'firstRun') this.settleFirstRun(fps);
    else this.recordBenchmark(fps, s);
  }

  private settleFirstRun(fps: number): void {
    const current = this.q.preset as PresetIndex;
    const better = presetAfterMeasuring(current, fps);
    if (better !== current) {
      applyPreset(this.q, better);
      this.sample = newSample();
      this.options.onChange();
      return;   // measure again at the lower preset
    }
    this.mode = 'idle';
    this.remember('auto');
    this.options.onChange();
  }

  private recordBenchmark(fps: number, s: Sample): void {
    const preset = this.q.preset as PresetIndex;
    this.results.push({
      preset: PRESET_NAMES[preset] ?? String(preset), view: this.current, fps, worstMs: s.worst,
      drawCalls: s.calls / s.frames, triangles: s.triangles / s.frames, target: TARGET_FPS[preset],
    });
    this.next();
  }

  /** One line of the panel's running report. */
  private line(r: BenchResult): string {
    const counts = this.options.bench ? `  ${Math.round(r.drawCalls)} calls  ${(r.triangles / 1e6).toFixed(2)} M tris` : '';
    return `${r.preset.padEnd(7)}${VIEW_LABEL[r.view].padEnd(14)}${r.fps.toFixed(0).padStart(4)} fps  worst ${r.worstMs.toFixed(1)} ms${counts}  ${r.fps >= r.target ? 'meets' : 'below'} ${r.target}`;
  }

  private next(): void {
    const step = this.queue.shift();
    const lines = this.results.map((r) => this.line(r));
    if (step === undefined) {
      if (this.restore) Object.assign(this.q, this.restore);
      this.restore = null;
      this.mode = 'idle';
      this.options.bench?.restore();
      this.options.report([...lines, 'Frame rate cannot read higher than the display refresh rate. Copy results copies all of it.'].join('\n'));
      this.options.onResults?.([...this.results]);
      this.options.onChange();
      return;
    }
    applyPreset(this.q, step.preset);
    this.current = step.view;
    this.options.bench?.show(step.view);
    this.sample = newSample();
    this.options.report([...lines, `${PRESET_NAMES[step.preset]}, ${VIEW_LABEL[step.view]}: measuring...`].join('\n'));
    this.options.onChange();
  }

  private alreadyChosen(): boolean {
    try {
      return window.localStorage.getItem(CHOSEN_KEY) !== null;
    } catch {
      return true;   // storage blocked: do not keep re-detecting on every visit
    }
  }

  private remember(how: 'auto' | 'manual'): void {
    try {
      window.localStorage.setItem(CHOSEN_KEY, how);
    } catch {
      // Storage is a convenience only.
    }
  }
}
