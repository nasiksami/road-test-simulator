/* The F1 panel's benchmark results as one block of plain text, for the "Copy results" button. Pure: unit tested. */

export type BenchView = 'driver' | 'chase';

export interface BenchResult {
  preset: string;
  view: BenchView;
  fps: number;
  /** Longest single frame while measuring, in milliseconds. */
  worstMs: number;
  /** Average per frame over the measured frames (every pass: main view, shadow maps, mirrors). */
  drawCalls: number;
  triangles: number;
  /** The preset's frame-rate target. */
  target: number;
}

export interface BenchContext {
  gpu: string;
  /** Drawing buffer in device pixels, and the canvas in CSS pixels with the pixel ratio used. */
  buffer: [number, number];
  css: [number, number];
  pixelRatio: number;
  /** When the run finished, already formatted (the caller owns the clock). */
  when: string;
}

const VIEW_NAMES: Record<BenchView, string> = { driver: "driver's seat, mirrors on", chase: 'near chase view' };

const group = (n: number): string => Math.round(n).toLocaleString('en-CA');

export function benchReport(results: readonly BenchResult[], ctx: BenchContext): string {
  const lines = [
    `Road test simulator benchmark, ${ctx.when}`,
    `GPU: ${ctx.gpu}`,
    `Resolution: ${ctx.buffer[0]} x ${ctx.buffer[1]} drawn (${ctx.css[0]} x ${ctx.css[1]} canvas at pixel ratio ${ctx.pixelRatio.toFixed(2)})`,
    '',
    `${'Preset'.padEnd(8)}${'View'.padEnd(28)}${'avg fps'.padStart(8)}${'worst ms'.padStart(10)}${'draw calls'.padStart(12)}${'triangles'.padStart(13)}  target`,
  ];
  for (const r of results) {
    lines.push(
      `${r.preset.padEnd(8)}${VIEW_NAMES[r.view].padEnd(28)}${r.fps.toFixed(1).padStart(8)}${r.worstMs.toFixed(1).padStart(10)}`
      + `${group(r.drawCalls).padStart(12)}${group(r.triangles).padStart(13)}  ${r.fps >= r.target ? 'meets' : 'below'} ${r.target} fps`,
    );
  }
  lines.push('', 'Frame rate cannot read higher than the display refresh rate.');
  return lines.join('\n');
}
