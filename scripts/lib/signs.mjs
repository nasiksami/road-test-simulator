// Sign faces (R5 stage (d)): textures/signs/signs_{size}.ktx2, one atlas with every sign face the world uses.
// Drawn here as SVG from scratch, with a stroke font made for this project (no font files, nothing to license), in
// generic Canadian style: red octagon stop, white regulatory maximum-speed sign, fluorescent yellow-green school
// pentagon and playground diamond, no-parking plates with arrows, and street name blades. What the signs say (speed
// limits, the school zone's limit and hours, street names and blade colours) comes from the world file.
// Every cell is drawn in millimetres at the sign's real proportions; the manifest records where each cell is.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

/* ---------------------------------------------------------------- the stroke font
   Capitals 10 units tall (y down, baseline at 10); lower case has its x-height at 3. Each glyph is an SVG path and
   its advance. Drawn with round caps and joins at STROKE units wide. */
const STROKE = 1.75;
const GLYPHS = {
  A: ['M0 10 L3.5 0 L7 10 M1.3 6.6 H5.7', 7],
  B: ['M0 10 V0 H3.4 A2.5 2.5 0 0 1 3.4 5 H0 M3.4 5 H3.8 A2.5 2.5 0 0 1 3.8 10 H0', 6.4],
  C: ['M6.2 1.7 A3.4 5 0 1 0 6.2 8.3', 6.4],
  D: ['M0 0 V10 H2.6 A3.9 5 0 0 0 2.6 0 Z', 6.6],
  E: ['M6 0 H0 V10 H6 M0 5 H4.6', 6.1],
  F: ['M6 0 H0 V10 M0 5 H4.6', 5.9],
  G: ['M6.2 1.7 A3.4 5 0 1 0 6.8 6.8 V5.4 H4', 6.9],
  H: ['M0 0 V10 M6 0 V10 M0 5 H6', 6],
  I: ['M0 0 V10', 0],
  J: ['M4.6 0 V7.4 A2.3 2.6 0 0 1 0 7.4', 4.6],
  K: ['M0 0 V10 M6.2 0 L0 6.4 M2.1 4.4 L6.4 10', 6.4],
  L: ['M0 0 V10 H5.6', 5.6],
  M: ['M0 10 V0 L3.8 7.4 L7.6 0 V10', 7.6],
  N: ['M0 10 V0 L6 10 V0', 6],
  O: ['M3.5 0 A3.5 5 0 1 0 3.5 10 A3.5 5 0 1 0 3.5 0 Z', 7],
  P: ['M0 10 V0 H3.5 A2.6 2.6 0 0 1 3.5 5.2 H0', 6.1],
  Q: ['M3.5 0 A3.5 5 0 1 0 3.5 10 A3.5 5 0 1 0 3.5 0 Z M4.3 7 L7.2 10.4', 7.2],
  R: ['M0 10 V0 H3.5 A2.6 2.6 0 0 1 3.5 5.2 H0 M3.4 5.2 L6.3 10', 6.3],
  S: ['M6 1.7 C5 -0.4 0.3 -0.4 0.3 2.6 C0.3 5.2 6.3 4.6 6.3 7.4 C6.3 10.5 1 10.5 0 8.2', 6.3],
  T: ['M0 0 H7 M3.5 0 V10', 7],
  U: ['M0 0 V6.8 A3.1 3.2 0 0 0 6.2 6.8 V0', 6.2],
  V: ['M0 0 L3.5 10 L7 0', 7],
  W: ['M0 0 L2.3 10 L4.6 1.6 L6.9 10 L9.2 0', 9.2],
  X: ['M0 0 L6.4 10 M6.4 0 L0 10', 6.4],
  Y: ['M0 0 L3.5 5.2 L7 0 M3.5 5.2 V10', 7],
  Z: ['M0 0 H6.4 L0 10 H6.4', 6.4],
  0: ['M3.1 0 A3.1 5 0 1 0 3.1 10 A3.1 5 0 1 0 3.1 0 Z', 6.2],
  1: ['M0.6 2.2 L3 0 V10', 3],
  2: ['M0.3 2.2 C0.9 -0.7 6.1 -0.7 6.1 2.8 C6.1 5.3 0 7.4 0 10 H6.3', 6.3],
  3: ['M0.4 1.2 C1.6 -0.5 6 -0.3 6 2.6 C6 4.6 4.2 5 2.4 5 C4.4 5 6.3 5.5 6.3 7.6 C6.3 10.6 1.3 10.6 0 8.8', 6.3],
  4: ['M4.8 10 V0 L0 7 H6.4', 6.4],
  5: ['M5.9 0 H0.9 L0.4 4.6 C2.6 3.2 6.4 3.8 6.4 7 C6.4 10.5 1.3 10.6 0 8.6', 6.4],
  6: ['M5.6 0.9 C2.2 -1.1 0 2.4 0 6.4 C0 9 1.3 10 3.2 10 C5.2 10 6.4 8.6 6.4 6.7 C6.4 4.8 5 3.6 3.2 3.6 C1.6 3.6 0.4 4.6 0 6', 6.4],
  7: ['M0 0 H6.3 L2.2 10', 6.3],
  8: ['M3.2 0 A2.7 2.45 0 1 0 3.2 4.9 A2.7 2.45 0 1 0 3.2 0 Z M3.2 4.9 A3.1 2.55 0 1 0 3.2 10 A3.1 2.55 0 1 0 3.2 4.9 Z', 6.4],
  9: ['M0.8 9.1 C4.2 11.1 6.4 7.6 6.4 3.6 C6.4 1 5.1 0 3.2 0 C1.2 0 0 1.4 0 3.3 C0 5.2 1.4 6.4 3.2 6.4 C4.8 6.4 6 5.4 6.4 4', 6.4],
  k: ['M0 0 V10 M4.8 3.2 L0 7.4 M1.8 5.9 L5 10', 5],
  m: ['M0 10 V3.2 M0 5.2 C0 2.6 3.9 2.6 3.9 5.2 V10 M3.9 5.2 C3.9 2.6 7.8 2.6 7.8 5.2 V10', 7.8],
  h: ['M0 0 V10 M0 6 C0 2.6 4.8 2.6 4.8 6 V10', 4.8],
  '/': ['M4 0 L0 10', 4],
  ':': ['M0 3.6 h0.01 M0 9.3 h0.01', 0],
  '-': ['M0 6 H3.4', 3.4],
  '.': ['M0 9.4 h0.01', 0],
  ' ': ['', 2.2],
};
const TRACK = 1.9;   // space between glyphs (units), beyond each glyph's own width

function measure(str) {
  let w = 0;
  for (const ch of str) {
    const g = GLYPHS[ch];
    if (!g) throw new Error(`sign font: no glyph for "${ch}"`);
    w += g[1];
  }
  return w + TRACK * (str.length - 1) + STROKE;
}

/** SVG for `str` with its cap height `cap` mm, centred on (cx, cy) (cy is the middle of the capitals), squeezed
    sideways if wider than `maxW`. `weight` thickens or thins the stroke. */
function text(str, { cx, cy, cap, maxW = Infinity, fill = '#000', weight = 1 }) {
  const s = cap / 10;
  const natural = measure(str) * s;
  const squeeze = Math.min(1, maxW / natural);
  const w = natural * squeeze;
  let x = STROKE / 2, paths = '';
  for (const ch of str) {
    const [d, adv] = GLYPHS[ch];
    if (d) paths += `<path transform="translate(${x.toFixed(3)} 0)" d="${d}"/>`;
    x += adv + TRACK;
  }
  const tx = cx - w / 2, ty = cy - cap / 2;
  return `<g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${(s * squeeze).toFixed(4)} ${s.toFixed(4)})" fill="none" stroke="${fill}" stroke-width="${STROKE * weight}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
}

/* ---------------------------------------------------------------- sign faces (millimetres) */
const RED = '#c8102e', WHITE = '#ffffff', BLACK = '#111111', FYG = '#c3dd2a';
const pts = (list) => list.map((p) => p.join(',')).join(' ');
const octagon = (size, inset) => {
  const h = size / 2 - inset, e = h * Math.tan(Math.PI / 8);
  const c = size / 2;
  return pts([[c - e, c - h], [c + e, c - h], [c + h, c - e], [c + h, c + e], [c + e, c + h], [c - e, c + h], [c - h, c + e], [c - h, c - e]]);
};

/** Two children walking, the elder leading the younger by the hand (school zone). Drawn in a 750 mm box. */
const CHILDREN = `<g fill="none" stroke="${BLACK}" stroke-width="40" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="300" cy="318" r="40" fill="${BLACK}" stroke="none"/>
  <path d="M300 385 L292 520 M292 520 L240 640 M292 520 L330 585 L352 650 M298 410 L240 492 M298 410 L380 470 L425 492"/>
  <circle cx="465" cy="398" r="33" fill="${BLACK}" stroke="none"/>
  <path d="M465 452 L460 552 M460 552 L425 648 M460 552 L500 648 M463 472 L425 492 M463 472 L505 545"/>
</g>`;
/** A child running after a ball (playground). */
const PLAYER = `<g transform="translate(375 395) scale(0.78) translate(-382 -454)" fill="none" stroke="${BLACK}" stroke-width="42" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="330" cy="300" r="42" fill="${BLACK}" stroke="none"/>
  <path d="M322 370 L300 500 M300 500 L230 560 L215 630 M300 500 L370 580 L345 650 M318 395 L245 455 M318 395 L395 430 L440 405"/>
  <circle cx="450" cy="560" r="50" fill="${BLACK}" stroke="none"/>
</g>`;

function face(kind, opts) {
  switch (kind) {
    case 'stop':
      return { w: 750, h: 750, bg: WHITE, svg: `<polygon points="${octagon(750, 0)}" fill="${WHITE}"/><polygon points="${octagon(750, 22)}" fill="${RED}"/>${text('STOP', { cx: 375, cy: 375, cap: 245, maxW: 560, fill: WHITE, weight: 1.05 })}` };
    case 'max':
      return {
        w: 600, h: 750, bg: BLACK,
        svg: `<rect x="0" y="0" width="600" height="750" rx="34" fill="${BLACK}"/><rect x="16" y="16" width="568" height="718" rx="22" fill="${WHITE}"/>`
          + text('MAXIMUM', { cx: 300, cy: 128, cap: 78, maxW: 470, weight: 0.9 })
          + text(String(opts.limit), { cx: 300, cy: 380, cap: 300, maxW: 440, weight: 1.1 })
          + text('km/h', { cx: 300, cy: 636, cap: 92, maxW: 300, weight: 0.85 }),
      };
    case 'school':
      return { w: 750, h: 750, bg: BLACK, svg: `<polygon points="${pts([[375, 0], [750, 300], [750, 750], [0, 750], [0, 300]])}" fill="${BLACK}"/><polygon points="${pts([[375, 26], [726, 311], [726, 726], [24, 726], [24, 311]])}" fill="${FYG}"/>${CHILDREN}` };
    case 'schoolTab':
      return {
        w: 600, h: 450, bg: BLACK,
        svg: `<rect x="0" y="0" width="600" height="450" rx="26" fill="${BLACK}"/><rect x="14" y="14" width="572" height="422" rx="16" fill="${WHITE}"/>`
          + text(`${opts.limit} km/h`, { cx: 300, cy: 160, cap: 140, maxW: 500, weight: 1 })
          + text(opts.hours, { cx: 300, cy: 340, cap: 84, maxW: 500, weight: 0.9 }),
      };
    case 'playground':
      return { w: 750, h: 750, bg: BLACK, svg: `<polygon points="${pts([[375, 0], [750, 375], [375, 750], [0, 375]])}" fill="${BLACK}"/><polygon points="${pts([[375, 30], [720, 375], [375, 720], [30, 375]])}" fill="${FYG}"/>${PLAYER}` };
    case 'noParking': {
      const arrow = (dir) => {
        const y = 392, l = dir === 'left', head = (x, s) => `<path d="M${x} ${y} l${s * 42} -34 v68 z" fill="${BLACK}"/>`;
        if (opts.arrow === 'both') return `<path d="M95 ${y} H205" stroke="${BLACK}" stroke-width="20"/>${head(55, 1)}${head(245, -1)}`;
        return l ? `<path d="M110 ${y} H240" stroke="${BLACK}" stroke-width="20"/>${head(70, 1)}` : `<path d="M60 ${y} H190" stroke="${BLACK}" stroke-width="20"/>${head(230, -1)}`;
      };
      return {
        w: 300, h: 450, bg: BLACK,
        svg: `<rect x="0" y="0" width="300" height="450" rx="16" fill="${BLACK}"/><rect x="8" y="8" width="284" height="434" rx="10" fill="${WHITE}"/>`
          + text('P', { cx: 150, cy: 170, cap: 150, weight: 1.15 })
          + `<circle cx="150" cy="170" r="112" fill="none" stroke="${RED}" stroke-width="24"/><path d="M71 91 L229 249" stroke="${RED}" stroke-width="24"/>`
          + arrow(opts.arrow),
      };
    }
    case 'blade':
      return {
        w: 900, h: 150, bg: opts.colour,
        svg: `<rect x="0" y="0" width="900" height="150" fill="${opts.colour}"/><rect x="9" y="9" width="882" height="132" rx="8" fill="none" stroke="${opts.ink}" stroke-width="6"/>`
          + text(opts.name, { cx: 450, cy: 75, cap: 78, maxW: 820, fill: opts.ink, weight: 0.95 }),
      };
    case 'white':
      return { w: 40, h: 40, bg: WHITE, svg: '' };
    default:
      throw new Error(`no sign face "${kind}"`);
  }
}

/** The cells the world needs, keyed as src/render/signs.ts looks them up. */
function cells(world, pack) {
  const list = [
    ['stop', face('stop')],
    ['max', face('max', { limit: world.speedLimitKmh })],
    ['school', face('school')],
    ['playground', face('playground')],
    ['schoolTab', face('schoolTab', { limit: world.schoolZone.limitKmh, hours: pack.schoolHours })],
    ['noParking-left', face('noParking', { arrow: 'left' })],
    ['noParking-right', face('noParking', { arrow: 'right' })],
    ['noParking-both', face('noParking', { arrow: 'both' })],
    ['white', face('white')],
  ];
  // The main street, then each cross street (the town file names each intersection's own street).
  for (const name of [world.streets.ns, ...world.intersections.map((ix) => ix.street)]) list.push([`blade:${name}`, face('blade', { name, colour: world.streets.blade, ink: world.streets.bladeText })]);
  return list;
}

/** Pixel size of each cell in the largest atlas: `pxPerMm`, rounded to a multiple of 4. */
function pack(list, atlas, pxPerMm, pad) {
  const placed = [];
  let x = pad, y = pad, row = 0;
  // Tallest first, then shelf packing left to right.
  const order = [...list].sort((a, b) => b[1].h - a[1].h);
  for (const [key, f] of order) {
    const w = Math.round((f.w * pxPerMm) / 4) * 4, h = Math.round((f.h * pxPerMm) / 4) * 4;
    if (x + w + pad > atlas) { x = pad; y += row + pad * 2; row = 0; }
    if (y + h + pad > atlas) throw new Error('sign atlas is full');
    placed.push({ key, f, x, y, w, h });
    x += w + pad * 2;
    row = Math.max(row, h);
  }
  return placed;
}

const newerThanAll = (target, sources) => existsSync(target) && sources.every((s) => existsSync(s) && statSync(target).mtimeMs >= statSync(s).mtimeMs);

/** Build the sign atlas at each size. Returns the manifest entry: { cells: {key: [u0, v0, u1, v1]}, files }. */
export async function buildSigns({ out, ktx, pack: cfg, force }) {
  const world = JSON.parse(readFileSync(cfg.world, 'utf8'));
  const big = Math.max(...cfg.sizes);
  const placed = pack(cells(world, cfg), big, cfg.pxPerMm, cfg.pad);
  // Each cell's background is its sign's edge colour and reaches into the padding, so blurred mip levels never
  // bring in a neighbour's colour.
  const body = placed.map(({ f, x, y, w, h }) => {
    const p = cfg.pad;
    return `<rect x="${x - p}" y="${y - p}" width="${w + 2 * p}" height="${h + 2 * p}" fill="${f.bg}"/>`
      + `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${f.w} ${f.h}" preserveAspectRatio="none">${f.svg}</svg>`;
  }).join('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${big}" height="${big}" viewBox="0 0 ${big} ${big}"><rect width="${big}" height="${big}" fill="#7f868c"/>${body}</svg>`;
  const result = { cells: {}, files: [] };
  for (const { key, x, y, w, h } of placed) result.cells[key] = [x / big, y / big, (x + w) / big, (y + h) / big].map((v) => Number(v.toFixed(6)));
  const dir = join(out, 'textures', 'signs');
  mkdirSync(dir, { recursive: true });
  for (const size of cfg.sizes) {
    const file = `textures/signs/signs_${size}.ktx2`;
    const target = join(out, file);
    if (force || !newerThanAll(target, [cfg.world, 'scripts/lib/signs.mjs', 'scripts/assets.config.mjs'])) {
      // Drawn at twice the largest size and reduced, for clean edges.
      const png = join(tmpdir(), `rts-signs-${size}.png`);
      await sharp(Buffer.from(svg), { density: 72 * 2 }).resize(size, size, { kernel: 'lanczos3' }).removeAlpha().png().toFile(png);
      if (cfg.preview && size === big) await sharp(png).toFile(cfg.preview);
      execFileSync(ktx, ['create', '--format', 'R8G8B8_SRGB', '--assign-tf', 'srgb', '--encode', 'uastc', '--uastc-quality', '2', '--zstd', '18', '--generate-mipmap', png, target], { stdio: ['ignore', 'ignore', 'inherit'] });
      rmSync(png);
    }
    result.files.push({ size, file, bytes: statSync(target).size });
  }
  console.log(`texture  signs     ${result.files.map((f) => `${f.size} px ${(f.bytes / 1e6).toFixed(2)} MB`).join(', ')}  (${placed.length} faces)`);
  return result;
}
