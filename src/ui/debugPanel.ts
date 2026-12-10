import { TUNING_SECTIONS, TUNING_SPEC, applyTuning, defaultTuning, type ParamSpec, type Tuning } from '../config/tuning';
import { MS_TO_KMH } from '../sim/math';
import type { SimState } from '../sim/types';
import { gearLabel } from '../sim/vehicle';
import { el } from './dom';
import type { InputTelemetry } from './input';
import { keyboardSteeringTiming } from './steeringTiming';

/* Debug panel (F1): frame rate, live telemetry, and a slider for every value in src/config/tuning.ts.
   Changes apply immediately, are remembered in this browser, and can be copied out as JSON. */

const STORAGE_KEY = 'rts.tuning.v1';
const FPS_WINDOW_MS = 500;
const WORST_WINDOW_MS = 3000;

/** Starting values with anything saved in this browser laid over the top. */
export function loadTuning(): Tuning {
  const tuning = defaultTuning();
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) applyTuning(tuning, JSON.parse(saved));
  } catch {
    // Unreadable or blocked storage: carry on with the defaults.
  }
  return tuning;
}

function format(value: number, step: number): string {
  const decimals = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)));
  return value.toFixed(decimals);
}

export class DebugPanel {
  private readonly root = el('aside', 'debug');
  private readonly fps = el('strong', '', '0');
  private readonly frameMs = el('span', '', '');
  private readonly telemetry = el('pre', 'debugTelemetry');
  private readonly timing = el('p', 'debugTiming');
  private readonly status = el('span', 'debugStatus');
  private readonly bench = el('pre', 'debugTelemetry debugBench');
  /** Set by the app: runs each quality preset in turn and reports the frame rate. */
  onBenchmark: () => void = () => {};
  /** The last benchmark's results as one block of text, or null before a benchmark has finished. */
  private results: string | null = null;
  private readonly copyResults = el('button', '', 'Copy results');
  private readonly refreshers: (() => void)[] = [];
  private readonly marks = el('pre', 'debugTelemetry debugMarks');
  private readonly marksTitle = el('summary', '', 'Marked spots (0)');
  /** Set by the app: forget every marked spot. */
  onClearMarks: () => void = () => {};
  private frames: { at: number; ms: number }[] = [];
  private lastFpsUpdate = 0;

  constructor(
    parent: HTMLElement,
    private readonly tuning: Tuning,
    /** Called after any value changes, so other UI (the menu's mouse mode) can follow. */
    private readonly onChange: () => void,
    private readonly gpuName: string,
  ) {
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Debug panel');
    this.build();
    parent.appendChild(this.root);
    this.refresh();
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  toggle(): void {
    this.root.hidden = !this.root.hidden;
  }

  /** Re-read every control from the tuning object (after it was changed elsewhere). */
  refresh(): void {
    for (const fn of this.refreshers) fn();
    this.updateTiming();
  }

  /** Call once per rendered frame with the real frame time. */
  frame(now: number, frameMs: number, sim: SimState, input: InputTelemetry, draw: { calls: number; triangles: number }): void {
    this.frames.push({ at: now, ms: frameMs });
    while (this.frames.length > 0 && now - (this.frames[0]?.at ?? now) > WORST_WINDOW_MS) this.frames.shift();
    if (this.root.hidden || now - this.lastFpsUpdate < 250) return;
    this.lastFpsUpdate = now;

    const recent = this.frames.filter((f) => now - f.at <= FPS_WINDOW_MS);
    const avg = recent.reduce((sum, f) => sum + f.ms, 0) / Math.max(recent.length, 1);
    const worst = this.frames.reduce((max, f) => Math.max(max, f.ms), 0);
    this.fps.textContent = avg > 0 ? (1000 / avg).toFixed(0) : '0';
    this.frameMs.textContent = ` fps · ${avg.toFixed(1)} ms avg · ${worst.toFixed(1)} ms worst (3 s)`;

    const c = sim.car;
    const deg = (c.steerAngle * 180) / Math.PI;
    this.telemetry.textContent = [
      `speed   ${(c.v * MS_TO_KMH).toFixed(1)} km/h    gear ${gearLabel(c)}    rpm ${c.rpm.toFixed(0)}`,
      `wheels  ${deg.toFixed(1)}°  (${(c.steer * 100).toFixed(0)}% of lock)`,
      `accel   ${c.ax.toFixed(2)} long    ${c.ay.toFixed(2)} lat   m/s²`,
      `steer in  keys ${input.keyboardSteer.toFixed(2)}  pad ${input.padSteer.toFixed(2)}  mouse ${input.mouseSteer.toFixed(2)}`,
      `gamepad ${input.gamepad}`,
      `head    ${input.headYawDeg.toFixed(0)}° turn  ${input.headPitchDeg.toFixed(0)}° tip    looking ${sim.look ? (sim.look < 0 ? "over left shoulder" : "over right shoulder") : sim.gaze ? sim.gaze + " mirror" : "ahead"}`,
      `draw    ${draw.calls} calls    ${draw.triangles} triangles`,
      `gpu     ${this.gpuName}`,
    ].join('\n');
  }

  private build(): void {
    const head = el('div', 'debugHead');
    head.appendChild(el('span', 'eyebrow', 'Debug · F1 to hide'));
    const rate = el('p', 'debugFps');
    rate.append(this.fps, this.frameMs);
    head.appendChild(rate);
    head.appendChild(this.telemetry);
    head.appendChild(this.timing);

    const buttons = el('div', 'debugButtons');
    const copy = el('button', '', 'Copy values');
    copy.type = 'button';
    copy.addEventListener('click', () => void this.copy());
    const reset = el('button', '', 'Reset to defaults');
    reset.type = 'button';
    reset.addEventListener('click', () => this.reset());
    const benchmark = el('button', '', 'Benchmark');
    benchmark.type = 'button';
    benchmark.title = 'Measures the frame rate at Low, Medium and High (about 12 seconds), then puts your settings back';
    benchmark.addEventListener('click', () => this.onBenchmark());
    this.copyResults.type = 'button';
    this.copyResults.disabled = true;
    this.copyResults.title = 'Copies the last benchmark: GPU, resolution, and per preset and view the frame rate, worst frame, draw calls and triangles';
    this.copyResults.addEventListener('click', () => { if (this.results) void this.copyText(this.results); });
    buttons.append(copy, reset, benchmark, this.copyResults, this.status);
    head.appendChild(buttons);
    this.bench.hidden = true;
    head.appendChild(this.bench);
    this.root.appendChild(head);

    // Marked spots (M while driving): the list as text, to copy out.
    const marked = el('details', 'debugSection');
    marked.open = true;
    marked.appendChild(this.marksTitle);
    const markButtons = el('div', 'debugButtons');
    const copyMarks = el('button', '', 'Copy marks');
    copyMarks.type = 'button';
    copyMarks.addEventListener('click', () => void this.copyText(this.marks.textContent ?? ''));
    const clearMarks = el('button', '', 'Clear marks');
    clearMarks.type = 'button';
    clearMarks.addEventListener('click', () => { if (window.confirm('Forget every marked spot?')) this.onClearMarks(); });
    markButtons.append(copyMarks, clearMarks);
    marked.append(markButtons, this.marks);
    this.root.appendChild(marked);

    const specs = TUNING_SPEC as Record<string, Record<string, ParamSpec>>;
    const values = this.tuning as unknown as Record<string, Record<string, number>>;
    for (const { key, title } of TUNING_SECTIONS) {
      const section = el('details', 'debugSection');
      section.open = key === 'quality';
      section.appendChild(el('summary', '', title));
      const sectionValues = values[key] ?? {};
      for (const [name, spec] of Object.entries(specs[key] ?? {})) {
        section.appendChild(this.row(sectionValues, name, spec));
      }
      this.root.appendChild(section);
    }
  }

  private row(values: Record<string, number>, name: string, spec: ParamSpec): HTMLElement {
    const row = el('label', 'debugRow');
    row.appendChild(el('span', 'debugLabel', spec.label));
    const set = (value: number): void => {
      values[name] = value;
      this.changed();
    };

    if (spec.options) {
      const select = el('select');
      spec.options.forEach((text, index) => {
        const option = el('option', '', text);
        option.value = String(index);
        select.appendChild(option);
      });
      select.addEventListener('change', () => {
        set(Number(select.value));
        select.blur();
      });
      this.refreshers.push(() => { select.value = String(values[name]); });
      row.appendChild(select);
    } else {
      const slider = el('input');
      slider.type = 'range';
      slider.min = String(spec.min);
      slider.max = String(spec.max);
      slider.step = String(spec.step);
      const readout = el('output', 'debugValue');
      const show = (): void => {
        const value = values[name] ?? spec.value;
        slider.value = String(value);
        readout.textContent = `${format(value, spec.step)}${spec.unit ? ` ${spec.unit}` : ''}`;
        row.classList.toggle('changed', value !== spec.value);
      };
      slider.addEventListener('input', () => {
        set(Number(slider.value));
        show();
      });
      // Give the keyboard back to driving as soon as the slider is let go.
      slider.addEventListener('change', () => slider.blur());
      this.refreshers.push(show);
      row.append(slider, readout);
    }
    return row;
  }

  /** Keep the finished benchmark's report for the Copy results button. */
  setResults(text: string): void {
    this.results = text;
    this.copyResults.disabled = false;
  }

  /** Show the marked spots: one line each. */
  setMarks(text: string, count: number): void {
    this.marksTitle.textContent = `Marked spots (${count})`;
    this.marks.textContent = count ? text : 'None yet. While driving, press M, type a short note and press Enter.';
  }

  /** Show benchmark progress or results under the buttons. */
  setBenchmark(text: string): void {
    this.bench.textContent = text;
    this.bench.hidden = text === '';
  }

  /** Remember the current values in this browser. */
  save(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.tuning));
    } catch {
      // Storage is a convenience only.
    }
  }

  private changed(): void {
    this.save();
    this.updateTiming();
    this.onChange();
  }

  private updateTiming(): void {
    const t = keyboardSteeringTiming(this.tuning, 0);
    this.timing.textContent =
      `Keyboard steering at standstill: lock to lock ${t.lockToLock.toFixed(2)} s · ` +
      `centre to lock ${t.centreToLock.toFixed(2)} s · back to centre ${t.lockToCentre.toFixed(2)} s`;
  }

  private reset(): void {
    applyTuning(this.tuning, defaultTuning());
    this.changed();
    this.refresh();
    this.say('Defaults restored');
  }

  private async copy(): Promise<void> {
    await this.copyText(JSON.stringify(this.tuning, null, 2));
  }

  private async copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.say('Copied');
    } catch {
      // Clipboard blocked: show the text so it can be copied by hand.
      const box = el('textarea', 'debugCopy');
      box.value = text;
      box.readOnly = true;
      this.root.appendChild(box);
      box.select();
      this.say('Select all and copy');
    }
  }

  private say(message: string): void {
    this.status.textContent = message;
    window.setTimeout(() => { this.status.textContent = ''; }, 2500);
  }
}
