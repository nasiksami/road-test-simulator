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
  // Integrated graphics, 30 fps or better: one shadow map, no post-processing, 512 px textures, still trees, lit lamp lenses but
  // no headlight beams on the road (each light costs every lit pixel), the rear-view mirror only, every 3rd frame, and
  // every detail distance (trees, shrubs, furniture, parked cars) at 0.6 of the others.
  [LOW]: { shadows: 1, shadowMapSize: 1, ambientOcclusion: 0, bloom: 0, antialiasing: 0, skySize: 0, textureSize: 0, headlightBeams: 0, treeSway: 0, mirrorRear: 1, mirrorLeft: 0, mirrorRight: 0, mirrorSize: 1, mirrorRate: 2, maxPixelRatio: 1, detailRange: 0.6 },
  // Older dedicated GPU, 60 fps: two 1024 cascades, SMAA, 1K textures, all mirrors at 256 px and half rate.
  [MEDIUM]: { shadows: 2, shadowMapSize: 1, ambientOcclusion: 1, bloom: 1, antialiasing: 1, skySize: 1, textureSize: 1, headlightBeams: 1, treeSway: 1, mirrorRear: 1, mirrorLeft: 1, mirrorRight: 1, mirrorSize: 1, mirrorRate: 1, maxPixelRatio: 1.5, detailRange: 1 },
  // RTX 3050 Ti class at 1080p, 60 fps: four 2048 cascades, 4x MSAA, 2K textures, all mirrors at 512 px every frame.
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

/** First guess from the graphics adapter's name. The measured frame rate then corrects it downward. */
export function presetForGpu(gpuName: string): PresetIndex {
  const n = gpuName.toLowerCase();
  // Software renderers and anything unknown-but-clearly-weak.
  if (/swiftshader|llvmpipe|software|basic render/.test(n)) return LOW;
  // Current dedicated cards.
  if (/rtx|radeon rx ?[5-9][0-9]{3}|arc.*a[357][0-9]{2}|apple m[2-9]|apple m1 (pro|max|ultra)/.test(n)) return HIGH;
  // Older or entry-level dedicated cards, and Apple's first M chip.
  if (/gtx|geforce|quadro|radeon (rx|pro|r[579])|apple m1/.test(n)) return MEDIUM;
  // Integrated graphics.
  if (/intel|uhd|iris|hd graphics|radeon.tm. graphics|radeon graphics|vega|adreno|mali|powervr/.test(n)) return LOW;
  return MEDIUM;
}

/** First-run correction: step down one preset when the measured frame rate misses the preset's target. */
export const TARGET_FPS: Readonly<Record<PresetIndex, number>> = { [LOW]: 30, [MEDIUM]: 60, [HIGH]: 60 };
const MISS_FRACTION = 0.85;

export function presetAfterMeasuring(preset: PresetIndex, measuredFps: number): PresetIndex {
  if (preset === LOW) return LOW;
  return measuredFps < TARGET_FPS[preset] * MISS_FRACTION ? ((preset - 1) as PresetIndex) : preset;
}
