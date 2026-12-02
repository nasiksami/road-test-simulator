import {
  HIGH, LOW, MEDIUM, TARGET_FPS, applyPreset, presetAfterMeasuring, presetForGpu, type PresetIndex,
} from '../config/quality';
import { PRESET_NAMES, type QualityTuning } from '../config/tuning';

/* Chooses the quality preset on first run and runs the F1 panel's benchmark.
   Both work the same way: switch preset, let it settle, then time real frames. */

const CHOSEN_KEY = 'rts.quality.chosen';
const SETTLE_MS = 1500;        // shaders compile and buffers are rebuilt right after a switch
const MEASURE_MS = 2500;
const STALL_MS = 500;          // a frame this long means the tab was hidden: start the sample again

interface Sample {
  elapsed: number;
  frames: number;
  total: number;
  worst: number;
}

const newSample = (): Sample => ({ elapsed: 0, frames: 0, total: 0, worst: 0 });

export interface QualityControlOptions {
  quality: QualityTuning;
  gpuName: string;
  /** A preset from the address bar (`?quality=low`), which switches the automatic choice off. */
  forced?: PresetIndex;
  /** Called after this class changes the quality values, so the menu and panel can follow. */
  onChange: () => void;
  /** Benchmark progress and results, as text for the panel. */
  report: (text: string) => void;
}

export class QualityControl {
  private readonly q: QualityTuning;
  private mode: 'idle' | 'firstRun' | 'benchmark' = 'idle';
  private sample = newSample();
  private queue: PresetIndex[] = [];
  private results: string[] = [];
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
    this.queue = [LOW, MEDIUM, HIGH];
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
    if (s.total < MEASURE_MS) return;

    const fps = (1000 * s.frames) / s.total;
    if (this.mode === 'firstRun') this.settleFirstRun(fps);
    else this.recordBenchmark(fps, s.worst);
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

  private recordBenchmark(fps: number, worstMs: number): void {
    const preset = this.q.preset as PresetIndex;
    const verdict = fps >= TARGET_FPS[preset] ? 'meets' : 'below';
    this.results.push(
      `${PRESET_NAMES[preset].padEnd(7)}${fps.toFixed(0).padStart(4)} fps   worst frame ${worstMs.toFixed(1)} ms   ${verdict} the ${TARGET_FPS[preset]} fps target`,
    );
    this.next();
  }

  private next(): void {
    const preset = this.queue.shift();
    if (preset === undefined) {
      if (this.restore) Object.assign(this.q, this.restore);
      this.restore = null;
      this.mode = 'idle';
      this.options.report([...this.results, 'Frame rate cannot read higher than the display refresh rate.'].join('\n'));
      this.options.onChange();
      return;
    }
    applyPreset(this.q, preset);
    this.sample = newSample();
    this.options.report([...this.results, `${PRESET_NAMES[preset]}: measuring...`].join('\n'));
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
