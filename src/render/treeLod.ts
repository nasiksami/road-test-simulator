/* Which detail level a tree shows, how far through a cross-fade it is, and which shadow cascades it is drawn into.
   Pure (no Three.js), so it is unit-tested; trees.ts applies the answers to its instances. */

export interface DetailChoice {
  /** The level drawn whole, or fading out. */
  level: number;
  /** The level fading in, or -1 outside a fade band. */
  next: number;
  /** How far the fade has gone, 0 (all `level`) to 1 (all `next`). */
  share: number;
}

/** Detail level for a tree `distance` m away. `switches`: the distances where each level gives way to the next, in
    order; `fade`: width of the band centred on each switch where both are drawn; `levels`: how many the tree has. */
export function detailLevel(distance: number, switches: readonly number[], fade: number, levels: number): DetailChoice {
  const half = fade / 2;
  let level = 0, next = -1, share = 0;
  for (const s of switches) {
    if (distance >= s + half) { level++; continue; }
    if (half > 0 && distance > s - half) { next = level + 1; share = (distance - (s - half)) / fade; }
    break;
  }
  const last = levels - 1;
  if (level > last) return { level: last, next: -1, share: 0 };
  if (next > last) return { level, next: -1, share: 0 };
  return { level, next, share };
}

/** The cross-fade codes for the two instances of a fading tree (see the shader in trees.ts): the first keeps the
    pixels whose dither is below 1 - share, the second those at or above it. Exactly 1 means drawn whole. */
export function fadeCodes(share: number): [number, number] {
  return [1 - share, 2 - share];
}

/** Bit i set: the tree's shadow can fall inside cascade i. `depth`: the trunk's distance along the view direction;
    `tipShift`: how far along the view the shadow's tip lies from the trunk (negative = toward the camera); `crown`:
    widest crown radius. `ranges`: each cascade's depth range. Cascades fade into each other near their ends, so each
    range is widened by a tenth of its length plus 1 m. */
export function shadowCascades(depth: number, tipShift: number, crown: number, ranges: ReadonlyArray<readonly [number, number]>): number {
  const lo = Math.min(depth, depth + tipShift) - crown, hi = Math.max(depth, depth + tipShift) + crown;
  let mask = 0;
  ranges.forEach(([r0, r1], i) => {
    const margin = (r1 - r0) * 0.1 + 1;
    if (hi > r0 - margin && lo < r1 + margin) mask |= 1 << i;
  });
  return mask;
}
