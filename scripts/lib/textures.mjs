// PBR texture sets: resize with sharp, pack occlusion/roughness/metalness into one image,
// then compress to KTX2 with the Khronos `ktx` tool so they stay compressed in GPU memory.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

/** The `ktx` program: a project-local install in tools/ktx first, then whatever is on PATH. */
export function findKtx() {
  const exe = process.platform === 'win32' ? 'ktx.exe' : 'ktx';
  const local = join('tools', 'ktx', 'bin', exe);
  if (existsSync(local)) return local;
  try {
    execFileSync(exe, ['--version'], { stdio: 'ignore' });
    return exe;
  } catch {
    return null;
  }
}

/** Resize to a square of `size` pixels and return 8-bit samples with `channels` channels. */
async function pixels(file, size, channels) {
  let image = sharp(file).resize(size, size, { kernel: 'lanczos3', fit: 'fill' }).removeAlpha();
  image = channels === 1 ? image.greyscale() : image.toColourspace('srgb');
  const { data, info } = await image.raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  if (info.channels !== channels) throw new Error(`${file}: expected ${channels} channel(s), got ${info.channels}`);
  return data;
}

const writePng = (rgb, size, path) => sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).png().toFile(path);

/** One RGB image: red = occlusion, green = roughness, blue = metalness (the layout Three.js reads). */
async function packOrm(set, src, size) {
  if (set.arm) return pixels(join(src, set.arm), size, 3);   // Poly Haven ships it already packed
  const count = size * size;
  const occlusion = set.occlusion ? await pixels(join(src, set.occlusion), size, 1) : null;
  const roughness = await pixels(join(src, set.roughness), size, 1);
  const out = Buffer.alloc(count * 3);
  for (let i = 0; i < count; i++) {
    out[i * 3] = occlusion ? occlusion[i] : 255;
    out[i * 3 + 1] = roughness[i];
    out[i * 3 + 2] = 0;
  }
  return out;
}

// Colour and the packed image compress small (ETC1S). Normal maps show ETC1S blockiness as lumpy
// lighting, so they use the higher-quality UASTC with a Zstandard wrapper.
export const ENCODE = {
  color: ['--format', 'R8G8B8_SRGB', '--assign-tf', 'srgb', '--encode', 'basis-lz', '--qlevel', '220', '--clevel', '4'],
  orm: ['--format', 'R8G8B8_UNORM', '--assign-tf', 'linear', '--encode', 'basis-lz', '--qlevel', '170', '--clevel', '4'],
  normal: ['--format', 'R8G8B8_UNORM', '--assign-tf', 'linear', '--encode', 'uastc', '--uastc-quality', '2',
    '--uastc-rdo', '--uastc-rdo-l', '2', '--zstd', '18'],
};

const newer = (a, b) => existsSync(a) && statSync(a).mtimeMs >= statSync(b).mtimeMs;

/** Build every size of one texture set. Returns manifest entries: { map, size, file, bytes, source }.
    `previous` is the set's entries from the last run: an output is reused only if it was built from the same
    source file and is not older than it. */
export async function buildTextureSet(name, set, sizes, { src, out, ktx, force, previous = [] }) {
  const dir = join(out, 'textures', name);
  mkdirSync(dir, { recursive: true });
  const sources = { color: set.color, normal: set.normal, orm: set.arm ?? set.roughness };
  for (const file of Object.values(sources)) {
    if (!existsSync(join(src, file))) throw new Error(`Missing ${join(src, file)}. Run "npm run assets -- --fetch", or see ASSETS.md.`);
  }
  const entries = [];
  for (const size of sizes) {
    for (const map of ['color', 'normal', 'orm']) {
      const file = `textures/${name}/${name}_${map}_${size}.ktx2`;
      const target = join(out, file);
      const sameSource = previous.some((e) => e.file === file && e.source === sources[map]);
      if (force || !sameSource || !newer(target, join(src, sources[map]))) {
        const rgb = map === 'orm' ? await packOrm(set, src, size) : await pixels(join(src, set[map]), size, 3);
        const png = join(tmpdir(), `rts-${name}-${map}-${size}.png`);
        await writePng(rgb, size, png);
        execFileSync(ktx, ['create', ...ENCODE[map], '--generate-mipmap', png, target], { stdio: ['ignore', 'ignore', 'inherit'] });
        rmSync(png);
      }
      entries.push({ map, size, file, bytes: statSync(target).size, source: sources[map] });
    }
    const total = entries.filter((e) => e.size === size).reduce((sum, e) => sum + e.bytes, 0);
    console.log(`texture  ${name.padEnd(9)} ${String(size).padStart(4)} px  ${(total / 1e6).toFixed(2)} MB`);
  }
  return entries;
}
