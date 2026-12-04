import { describe, expect, it } from 'vitest';
import { detailLevel, fadeCodes, shadowCascades } from '../src/render/treeLod';

describe('tree detail levels', () => {
  const switches = [40, 110];

  it('snaps when the fade is 0 (the old behaviour)', () => {
    expect(detailLevel(39.9, switches, 0, 3)).toEqual({ level: 0, next: -1, share: 0 });
    expect(detailLevel(40, switches, 0, 3)).toEqual({ level: 1, next: -1, share: 0 });
    expect(detailLevel(200, switches, 0, 3)).toEqual({ level: 2, next: -1, share: 0 });
  });

  it('fades across a band centred on each switch, with no jump at either end', () => {
    expect(detailLevel(35.9, switches, 8, 3)).toEqual({ level: 0, next: -1, share: 0 });
    expect(detailLevel(36.1, switches, 8, 3).next).toBe(1);
    expect(detailLevel(36.1, switches, 8, 3).share).toBeCloseTo(0.0125, 6);
    expect(detailLevel(40, switches, 8, 3)).toEqual({ level: 0, next: 1, share: 0.5 });
    expect(detailLevel(43.9, switches, 8, 3).share).toBeCloseTo(0.9875, 6);
    expect(detailLevel(44, switches, 8, 3)).toEqual({ level: 1, next: -1, share: 0 });
    expect(detailLevel(110, switches, 8, 3)).toEqual({ level: 1, next: 2, share: 0.5 });
    expect(detailLevel(114, switches, 8, 3)).toEqual({ level: 2, next: -1, share: 0 });
  });

  it('a fail case: a share that went backwards would show as a flicker', () => {
    let last = -1;
    for (let d = 36.05; d < 44; d += 0.1) {
      const { share } = detailLevel(d, switches, 8, 3);
      expect(share).toBeGreaterThan(last);
      last = share;
    }
  });

  it('never asks for a level the tree does not have', () => {
    expect(detailLevel(110, switches, 8, 2)).toEqual({ level: 1, next: -1, share: 0 });
    expect(detailLevel(500, switches, 8, 2)).toEqual({ level: 1, next: -1, share: 0 });
  });

  it('gives the two instances complementary dither codes', () => {
    for (const share of [0, 0.25, 0.5, 0.9]) {
      const [out, inn] = fadeCodes(share);
      // The first keeps dither below `out`, the second dither at or above `inn - 1`: together, every pixel once.
      expect(inn - 1).toBeCloseTo(out, 9);
    }
    expect(fadeCodes(0)).toEqual([1, 2]);   // first whole, second empty
  });
});

describe('shadow cascades a tree is drawn into', () => {
  const ranges: Array<[number, number]> = [[0, 9], [9, 26], [26, 64], [64, 140]];

  it('puts a tree beyond the middle distance into the far cascade only', () => {
    // 90 m ahead, shadow reaching 10 m further, crown 4 m.
    expect(shadowCascades(90, 10, 4, ranges)).toBe(0b1000);
  });

  it('puts a near tree into the cascades its shadow crosses', () => {
    // A tree at 20 m whose shadow falls 15 m toward the camera covers 5..24 m (plus crown): cascades 1 and 2.
    expect(shadowCascades(20, -15, 1, ranges)).toBe(0b0011);
  });

  it('keeps a tree behind the camera whose shadow reaches forward into view', () => {
    expect(shadowCascades(-6, 12, 2, ranges) & 1).toBe(1);
  });

  it('draws nothing for a tree far beyond the shadow distance', () => {
    expect(shadowCascades(300, 10, 4, ranges)).toBe(0);
  });
});
