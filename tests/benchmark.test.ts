import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultTuning } from '../src/config/tuning';
import { benchReport, type BenchResult, type BenchView } from '../src/ui/benchReport';
import { QualityControl } from '../src/ui/qualityControl';

/* R5 stage (e): the F1 panel's benchmark measures every preset from the driver's seat and the near chase view, with
   draw calls and triangles, and "Copy results" copies one block of text. */

const g = globalThis as { document?: unknown; window?: unknown };
let hadDocument = false, hadWindow = false;
beforeAll(() => {
  hadDocument = 'document' in g; hadWindow = 'window' in g;
  g.document ??= { hidden: false };
  g.window ??= { localStorage: { getItem: () => 'manual', setItem: () => {} } };
});
afterAll(() => {
  if (!hadDocument) delete g.document;
  if (!hadWindow) delete g.window;
});

describe('the benchmark', () => {
  it('measures Low, Medium and High from both views, with draw counts per view, then puts everything back', () => {
    const tuning = defaultTuning();
    const before = { ...tuning.quality };
    const shown: BenchView[] = [];
    let restored = 0;
    let results: BenchResult[] = [];
    // Draw counts that differ by view and preset, so averaging and labelling can be checked.
    let view: BenchView = 'driver';
    const qc = new QualityControl({
      quality: tuning.quality, gpuName: 'Test GPU', forced: undefined, onChange: () => {}, report: () => {},
      bench: {
        show: (v) => { view = v; shown.push(v); },
        restore: () => { restored++; },
        stats: () => ({ calls: (view === 'driver' ? 200 : 150) + tuning.quality.preset * 10, triangles: 1e6 * (tuning.quality.preset + 1) }),
      },
      onResults: (r) => { results = r; },
    });
    qc.startBenchmark();
    for (let i = 0; i < 6 * 300 && qc.benchmarking; i++) qc.frame(16);
    expect(qc.benchmarking).toBe(false);
    expect(shown).toEqual(['driver', 'chase', 'driver', 'chase', 'driver', 'chase']);
    expect(restored).toBe(1);
    expect(results.map((r) => `${r.preset} ${r.view}`)).toEqual(['Low driver', 'Low chase', 'Medium driver', 'Medium chase', 'High driver', 'High chase']);
    expect(results[0]!.drawCalls).toBe(200);
    expect(results[1]!.drawCalls).toBe(150);
    expect(results[5]!.drawCalls).toBe(170);
    expect(results[4]!.triangles).toBe(3e6);
    expect(results[0]!.fps).toBeCloseTo(62.5, 1);
    expect(tuning.quality).toEqual(before);
  });

  it('formats one block with the GPU, the resolution and a row per preset and view', () => {
    const row = (preset: string, view: BenchView, fps: number, target: number): BenchResult => ({ preset, view, fps, worstMs: 21.4, drawCalls: 181.2, triangles: 2478786, target });
    const text = benchReport([row('Low', 'driver', 58.3, 30), row('High', 'chase', 41.9, 60)], {
      gpu: 'NVIDIA GeForce RTX 3050 Ti Laptop GPU', buffer: [1920, 1080], css: [1920, 1080], pixelRatio: 1, when: '2026-12-03 18:00',
    });
    expect(text).toContain('GPU: NVIDIA GeForce RTX 3050 Ti Laptop GPU');
    expect(text).toContain('Resolution: 1920 x 1080 drawn');
    const lines = text.split('\n');
    const low = lines.find((l) => l.startsWith('Low'))!, high = lines.find((l) => l.startsWith('High'))!;
    expect(low).toMatch(/driver's seat, mirrors on\s+58\.3\s+21\.4\s+181\s+2,478,786\s+meets 30 fps/);
    expect(high).toMatch(/near chase view\s+41\.9\s+21\.4\s+181\s+2,478,786\s+below 60 fps/);
  });
});
