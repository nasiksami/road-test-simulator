import { describe, expect, it } from 'vitest';
import {
  CUSTOM, HIGH, LOW, MEDIUM, QUALITY_PRESETS, applyPreset, matchingPreset, parsePreset, presetAfterMeasuring, presetForGpu, gpuClass,
} from '../src/config/quality';
import { TUNING_SPEC, defaultTuning, type ParamSpec } from '../src/config/tuning';

describe('quality presets', () => {
  it('the default tuning is the High preset', () => {
    const q = defaultTuning().quality;
    expect(q.preset).toBe(HIGH);
    expect(matchingPreset(q)).toBe(HIGH);
  });

  it('every preset value is a legal value for its control', () => {
    const specs = TUNING_SPEC.quality as Record<string, ParamSpec>;
    for (const preset of [LOW, MEDIUM, HIGH] as const) {
      for (const [key, value] of Object.entries(QUALITY_PRESETS[preset])) {
        const spec = specs[key]!;
        expect(value, `${key} in preset ${preset}`).toBeGreaterThanOrEqual(spec.min);
        expect(value, `${key} in preset ${preset}`).toBeLessThanOrEqual(spec.max);
      }
    }
  });

  it('matches the performance budget: Low has no post-processing and a single shadow map', () => {
    const low = QUALITY_PRESETS[LOW];
    expect([low.ambientOcclusion, low.bloom, low.antialiasing]).toEqual([0, 0, 0]);
    expect(low.shadows).toBe(1);          // single map
    expect(QUALITY_PRESETS[MEDIUM].shadows).toBe(2);   // 2 cascades
    expect(QUALITY_PRESETS[HIGH].shadows).toBe(3);     // 4 cascades
  });

  it('applying a preset sets every feature; changing one feature makes it Custom', () => {
    const q = defaultTuning().quality;
    applyPreset(q, LOW);
    expect(q).toEqual({ preset: LOW, ...QUALITY_PRESETS[LOW] });
    expect(matchingPreset(q)).toBe(LOW);
    q.bloom = 1;
    expect(matchingPreset(q)).toBe(CUSTOM);
  });

  it('reads a preset name from the address bar', () => {
    expect(parsePreset('low')).toBe(LOW);
    expect(parsePreset('High')).toBe(HIGH);
    expect(parsePreset('ultra')).toBeUndefined();
    expect(parsePreset(null)).toBeUndefined();
  });
});

describe('first-run detection', () => {
  it.each([
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Ti Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)', MEDIUM],
    ['ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', MEDIUM],
    ['ANGLE (Intel, Intel(R) Arc(TM) A750 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', MEDIUM],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Direct3D11 vs_5_0 ps_5_0, D3D11)', MEDIUM],
    ['ANGLE (NVIDIA, NVIDIA GeForce MX150 Direct3D11 vs_5_0 ps_5_0, D3D11)', MEDIUM],
    ['Apple M1', MEDIUM],
    ['Apple M2 Pro', MEDIUM],
    ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', LOW],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', LOW],
    ['ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', LOW],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', LOW],
    ['unknown', MEDIUM],
  ])('%s', (name, expected) => {
    expect(presetForGpu(name)).toBe(expected);
  });

  it.each([
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Ti Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)', 'discrete'],
    ['ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'integrated'],
    ['ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 'discrete'],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'integrated'],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'software'],
    ['unknown', 'unknown'],
  ])('classifies %s', (name, expected) => {
    expect(gpuClass(name)).toBe(expected);
  });

  it('steps down one preset when the measured frame rate misses the target, and never below Low', () => {
    expect(presetAfterMeasuring(HIGH, 60)).toBe(HIGH);
    expect(presetAfterMeasuring(HIGH, 52)).toBe(HIGH);     // within 15% of 60
    expect(presetAfterMeasuring(HIGH, 40)).toBe(MEDIUM);
    expect(presetAfterMeasuring(MEDIUM, 30)).toBe(LOW);
    expect(presetAfterMeasuring(MEDIUM, 55)).toBe(MEDIUM);
    expect(presetAfterMeasuring(LOW, 5)).toBe(LOW);
  });
});
