import type { QualityTuning } from './tuning';

/* The three quality presets, as data. A preset is just a set of values for the "quality" section of
   the tuning config, so every expensive feature stays individually switchable in the F1 panel.
   Pure data and pure functions: safe to unit test. */

export const LOW = 0;
export const MEDIUM = 1;
export const HIGH = 2;
export const CUSTOM = 3;
export type PresetIndex = typeof LOW | typeof MEDIUM | typeof HIGH;

type Features = Omit<QualityTuning, 'preset'>;

export const QUALITY_PRESETS: Readonly<Record<PresetIndex, Features>> = {
  // Main target: the built-in AMD Radeon (integrated), 60 fps: one shadow map, no post-processing, 512 px textures, still trees, lit lamp lenses but
  // no headlight beams on the road (each light costs every lit pixel), the rear-view mirror only, every 3rd frame, and
  // every detail distance (trees, shrubs, furniture, parked cars) at 0.6 of the others.
  [LOW]: { shadows: 1, shadowMapSize: 1, ambientOcclusion: 0, bloom: 0, antialiasing: 0, skySize: 0, textureSize: 0, headlightBeams: 0, treeSway: 0, mirrorRear: 1, mirrorLeft: 0, mirrorRight: 0, mirrorSize: 1, mirrorRate: 2, maxPixelRatio: 1, detailRange: 0.6 },
  // Main target: the RTX 3050 Ti, 60 fps: two 1024 cascades, SMAA, 1K textures, all mirrors at 256 px and half rate.
  [MEDIUM]: { shadows: 2, shadowMapSize: 1, ambientOcclusion: 1, bloom: 1, antialiasing: 1, skySize: 1, textureSize: 1, headlightBeams: 1, treeSway: 1, mirrorRear: 1, mirrorLeft: 1, mirrorRight: 1, mirrorSize: 1, mirrorRate: 1, maxPixelRatio: 1.5, detailRange: 1 },
  // Optional, not a target (best effort on a stronger card): four 2048 cascades, 4x MSAA, 2K textures, all mirrors at 512 px every frame.
  [HIGH]: { shadows: 3, shadowMapSize: 2, ambientOcclusion: 1, bloom: 1, antialiasing: 2, skySize: 1, textureSize: 2, headlightBeams: 1, treeSway: 1, mirrorRear: 1, mirrorLeft: 1, mirrorRight: 1, mirrorSize: 2, mirrorRate: 0, maxPixelRatio: 2, detailRange: 1 },
};

const FEATURE_KEYS = Object.keys(QUALITY_PRESETS[HIGH]) as (keyof Features)[];

/** Set every feature to the preset's values. */
export function applyPreset(q: QualityTuning, preset: PresetIndex): void {
  Object.assign(q, QUALITY_PRESETS[preset]);
  q.preset = preset;
}

/** The preset whose features all match, or CUSTOM. */
export function matchingPreset(q: QualityTuning): number {
  for (const preset of [LOW, MEDIUM, HIGH] as const) {
    if (FEATURE_KEYS.every((k) => q[k] === QUALITY_PRESETS[preset][k])) return preset;
  }
  return CUSTOM;
}

export function parsePreset(name: string | null): PresetIndex | undefined {
  const i = ['low', 'medium', 'high'].indexOf((name ?? '').toLowerCase());
  return i < 0 ? undefined : (i as PresetIndex);
}

export type GpuClass = 'integrated' | 'discrete' | 'software' | 'unknown';

/** What kind of graphics adapter a WebGL renderer string names. */
export function gpuClass(gpuName: string): GpuClass {
  const n = gpuName.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render/.test(n)) return 'software';
  // Dedicated cards: NVIDIA RTX, GTX, MX and Quadro; AMD RX and Pro; Intel Arc. Apple's chips count as discrete-class.
  if (/rtx|gtx|geforce|quadro|nvidia|radeon (rx|pro|r[579])|arc.*a[357][0-9]{2}|apple m[1-9]/.test(n)) return 'discrete';
  // Integrated graphics: Ryzen APUs ("AMD Radeon(TM) Graphics", Vega), Intel UHD / Iris / HD, phone GPUs.
  if (/intel|uhd|iris|hd graphics|radeon.tm. graphics|radeon graphics|vega|adreno|mali|powervr/.test(n)) return 'integrated';
  return 'unknown';
}

/** The adapter's name with its class, for the F1 panel, the menu and the benchmark report. */
export function gpuLabel(gpuName: string): string {
  return `${gpuName} (${gpuClass(gpuName)})`;
}

/** First preset from the adapter the game's own context uses (user, 2026-12-04): integrated starts on Low, discrete on
    Medium. High is an option, never picked automatically. The measured frame rate then corrects it downward. */
export function presetForGpu(gpuName: string): PresetIndex {
  const c = gpuClass(gpuName);
  return c === 'discrete' || c === 'unknown' ? MEDIUM : LOW;
}

/** First-run correction: step down one preset when the measured frame rate misses the preset's target. */
export const TARGET_FPS: Readonly<Record<PresetIndex, number>> = { [LOW]: 60, [MEDIUM]: 60, [HIGH]: 60 };
const MISS_FRACTION = 0.85;

export function presetAfterMeasuring(preset: PresetIndex, measuredFps: number): PresetIndex {
  if (preset === LOW) return LOW;
  return measuredFps < TARGET_FPS[preset] * MISS_FRACTION ? ((preset - 1) as PresetIndex) : preset;
}
