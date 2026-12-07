// npm run assets
// Turns original downloads in assets-src/ into the files the game loads from public/assets/.
// Never edit public/assets/ by hand: change the source, scripts/assets.config.mjs or this script and run it again.
//
//   assets-src/hdri/*.hdr          ->  hdri/*.hdr plus <name>.json with the sun's direction and the horizon colour
//   texture sets in the config     ->  textures/<name>/<name>_{color,normal,orm}_{512,1024,2048}.ktx2
//   a generated cone               ->  models/cone.glb (Meshopt compression)
//   the house pack                 ->  models/houses.glb (one mesh per house, no textures)
//   house wall and roof textures   ->  textures/house/house_{color,normal,orm}_{512,1024}.ktx2 (texture arrays)
//   the tree and shrub packs       ->  models/trees.glb and textures/trees/{bark,cards,billboards}_{size}.ktx2
//   the sign faces                 ->  textures/signs/signs_{512,1024}.ktx2 (one atlas; cell positions in the manifest)
//   the parked cars                ->  models/parked.glb (three detail levels per car, vertex colours, no textures)
//   models in the config           ->  models/<name>_{512,1024,2048}.glb (named parts, KTX2 textures inside, Meshopt)
//   Three.js's Basis transcoder    ->  libs/basis/ (the game decodes KTX2 with it; nothing is fetched from elsewhere)
//   everything                     ->  manifest.json, which the game's loader reads first
//
// Options:  --fetch  download any missing originals that need no login     --force  rebuild even if up to date

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { BUDGET_MB, HDRIS, HOUSE_LAYERS, HOUSE_PACK, HOUSE_TEXTURE_SIZES, MODELS, PARKED_PACK, PRESET_LOADS, SIGN_PACK, TEXTURES, TEXTURE_SIZES, TRAFFIC_PACK, TREE_PACK, TREE_TEXTURE_SIZES } from './assets.config.mjs';
import { buildHouses } from './lib/houses.mjs';
import { buildModels } from './lib/models.mjs';
import { buildParked } from './lib/parked.mjs';
import { buildTraffic } from './lib/traffic.mjs';
import { buildSigns } from './lib/signs.mjs';
import { buildTextureSet, findKtx } from './lib/textures.mjs';
import { buildTrees } from './lib/trees.mjs';

const SRC = 'assets-src';
const OUT = 'public/assets';

/** Decode a Radiance .hdr (RGBE, run-length encoded) into float RGB. */
function readHdr(path) {
  const buf = readFileSync(path);
  let pos = 0;
  const line = () => {
    const end = buf.indexOf(0x0a, pos);
    const text = buf.toString('latin1', pos, end);
    pos = end + 1;
    return text;
  };
  if (!line().startsWith('#?')) throw new Error(`${path}: not a Radiance HDR file`);
  while (line() !== '') { /* skip header lines up to the blank line */ }
  const size = /^-Y (\d+) \+X (\d+)$/.exec(line());
  if (!size) throw new Error(`${path}: unsupported HDR orientation`);
  const height = Number(size[1]), width = Number(size[2]);
  const data = new Float32Array(width * height * 3);
  const scan = new Uint8Array(width * 4);

  for (let y = 0; y < height; y++) {
    if (buf[pos] !== 2 || buf[pos + 1] !== 2 || ((buf[pos + 2] << 8) | buf[pos + 3]) !== width) {
      throw new Error(`${path}: only new-style RLE scanlines are supported`);
    }
    pos += 4;
    for (let channel = 0; channel < 4; channel++) {
      let x = 0;
      while (x < width) {
        let count = buf[pos++];
        if (count > 128) {
          count -= 128;
          const value = buf[pos++];
          while (count-- > 0) scan[x++ * 4 + channel] = value;
        } else {
          while (count-- > 0) scan[x++ * 4 + channel] = buf[pos++];
        }
      }
    }
    for (let x = 0; x < width; x++) {
      const e = scan[x * 4 + 3];
      const scale = e === 0 ? 0 : Math.pow(2, e - 136);
      const i = (y * width + x) * 3;
      data[i] = scan[x * 4] * scale;
      data[i + 1] = scan[x * 4 + 1] * scale;
      data[i + 2] = scan[x * 4 + 2] * scale;
    }
  }
  return { width, height, data };
}

/** Find the sun: the brightness-weighted centre of the very brightest pixels. */
function findSun({ width, height, data }) {
  let peak = 0;
  const lum = new Float32Array(width * height);
  for (let i = 0; i < lum.length; i++) {
    lum[i] = 0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2];
    if (lum[i] > peak) peak = lum[i];
  }
  // Average directions (not pixel coordinates) so a sun on the image seam is handled.
  let sx = 0, sy = 0, sz = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const l = lum[y * width + x];
      if (l < peak * 0.25) continue;
      // Three.js equirectangular convention: u = atan2(z, x) / 2PI + 0.5, v = asin(y) / PI + 0.5, v = 1 at the top row.
      const u = (x + 0.5) / width, v = 1 - (y + 0.5) / height;
      const elevation = (v - 0.5) * Math.PI, around = (u - 0.5) * 2 * Math.PI;
      sx += l * Math.cos(around) * Math.cos(elevation);
      sy += l * Math.sin(elevation);
      sz += l * Math.sin(around) * Math.cos(elevation);
    }
  }
  const len = Math.hypot(sx, sy, sz);
  const dir = [sx / len, sy / len, sz / len];
  return {
    /** Unit vector toward the sun in Three.js world axes, before any sky rotation. */
    direction: dir.map((n) => Number(n.toFixed(5))),
    elevationDeg: Number(((Math.asin(dir[1]) * 180) / Math.PI).toFixed(2)),
    peakLuminance: Number(peak.toFixed(1)),
  };
}

/** Average colour of the sky just above the horizon (linear RGB), used for distance fog. */
function horizonColour({ width, height, data }) {
  const from = Math.floor(height * (0.5 - 4 / 180)), to = Math.floor(height * (0.5 - 0.5 / 180));
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = from; y < to; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      // Leave out the sun's glare so it does not tint the fog.
      if (Math.max(data[i], data[i + 1], data[i + 2]) > 4) continue;
      sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2];
      n++;
    }
  }
  return sum.map((v) => Number((v / Math.max(n, 1)).toFixed(4)));
}

function processHdris() {
  const from = join(SRC, 'hdri');
  if (!existsSync(from)) return [];
  const to = join(OUT, 'hdri');
  mkdirSync(to, { recursive: true });
  const entries = [];
  for (const file of readdirSync(from).filter((f) => f.endsWith('.hdr'))) {
    const source = join(from, file);
    copyFileSync(source, join(to, file));
    const image = readHdr(source);
    const info = { file, width: image.width, height: image.height, sun: findSun(image), horizon: horizonColour(image) };
    writeFileSync(join(to, `${basename(file, '.hdr')}.json`), `${JSON.stringify(info, null, 2)}\n`);
    console.log(`hdri  ${file}  ${(statSync(source).size / 1e6).toFixed(1)} MB  sun elevation ${info.sun.elevationDeg} deg`);
    entries.push({ file: `hdri/${file}`, info: `hdri/${basename(file, '.hdr')}.json`, bytes: statSync(source).size });
  }
  return entries;
}

/** Download originals that are missing. Only sources that need no login are listed in the config. */
async function fetchSources() {
  const wanted = [...HDRIS.fetch, ...Object.values(TEXTURES).flatMap((set) => set.fetch), ...HOUSE_LAYERS.flatMap((layer) => layer.fetch)];
  for (const { url, to, unzip } of wanted) {
    const target = join(SRC, to);
    if (existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    console.log(`fetch    ${url}`);
    const response = await fetch(url, { headers: { 'User-Agent': 'asset-pipeline' } });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    writeFileSync(target, Buffer.from(await response.arrayBuffer()));
    if (unzip) {
      // Windows ships a tar that reads zip files; elsewhere use unzip.
      if (process.platform === 'win32') {
        execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', basename(target)], { cwd: dirname(target) });
      } else {
        execFileSync('unzip', ['-oq', basename(target)], { cwd: dirname(target) });
      }
    }
  }
}

function copyTranscoder() {
  const from = join('node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
  const to = join(OUT, 'libs', 'basis');
  mkdirSync(to, { recursive: true });
  const files = ['basis_transcoder.js', 'basis_transcoder.wasm'];
  for (const file of files) copyFileSync(join(from, file), join(to, file));
  return files.map((file) => ({ file: `libs/basis/${file}`, bytes: statSync(join(to, file)).size }));
}

/** Megabytes a first visit downloads at each preset, checked against the budget in CLAUDE.md. */
function checkBudget(manifest) {
  let ok = true;
  for (const [preset, load] of Object.entries(PRESET_LOADS)) {
    const sky = manifest.hdris.find((h) => h.file.includes(`_${load.sky}.hdr`))?.bytes ?? 0;
    const textures = Object.values(manifest.textures).flatMap((t) => t.files).filter((f) => f.size === load.textureSize);
    const houseSize = Math.min(load.textureSize, Math.max(...manifest.houseTextures.files.map((f) => f.size)));
    textures.push(...manifest.houseTextures.files.filter((f) => f.size === houseSize));
    // Tree arrays: Low loads each array's first size, the other presets its last.
    const low = load.textureSize === TEXTURE_SIZES[0];
    for (const set of [manifest.treeTextures.bark, manifest.treeTextures.cards, manifest.treeTextures.billboards]) {
      const sizes = [...new Set(set.files.map((f) => f.size))].sort((a, b) => a - b);
      textures.push(...set.files.filter((f) => f.size === (low ? sizes[0] : sizes[sizes.length - 1])));
    }
    const signSizes = manifest.signs.files.map((f) => f.size).sort((a, b) => a - b);
    textures.push(...manifest.signs.files.filter((f) => f.size === (low ? signSizes[0] : signSizes[signSizes.length - 1])));
    const models = manifest.models.filter((m) => m.size === undefined || m.size === load.textureSize);
    const bytes = sky + [...textures, ...models, ...manifest.libs].reduce((sum, f) => sum + f.bytes, 0);
    const mb = bytes / 1e6, limit = BUDGET_MB[preset];
    console.log(`first load, ${preset.padEnd(6)} ${mb.toFixed(1).padStart(5)} MB of assets   (limit ${limit} MB for the whole download)`);
    if (mb > limit) ok = false;
  }
  return ok;
}

const args = new Set(process.argv.slice(2));
if (args.has('--fetch')) await fetchSources();

if (!existsSync(SRC)) {
  console.log(`No ${SRC}/ folder. Run "npm run assets -- --fetch" to download the originals. ASSETS.md lists them.`);
  process.exit(1);
}
const ktx = findKtx();
if (!ktx) {
  console.error('The Khronos "ktx" tool was not found in tools/ktx/bin or on PATH. Install KTX-Software: https://github.com/KhronosGroup/KTX-Software/releases');
  process.exit(1);
}

const manifestPath = join(OUT, 'manifest.json');
const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { textures: {} };
const manifest = { textureSizes: TEXTURE_SIZES, hdris: processHdris(), textures: {}, houseTextures: null, treeTextures: null, signs: null, models: [], libs: copyTranscoder() };
for (const [name, set] of Object.entries(TEXTURES)) {
  const files = await buildTextureSet(name, set, TEXTURE_SIZES, {
    src: SRC, out: OUT, ktx, force: args.has('--force'), previous: previous.textures?.[name]?.files,
  });
  manifest.textures[name] = { tileMetres: set.tileMetres, files };
}
manifest.models = await buildModels({
  src: SRC, out: OUT, ktx, models: MODELS, sizes: TEXTURE_SIZES, force: args.has('--force'), previous: previous.models,
});
const houses = await buildHouses({
  src: SRC, out: OUT, ktx, pack: HOUSE_PACK, layers: HOUSE_LAYERS, sizes: HOUSE_TEXTURE_SIZES, force: args.has('--force'),
  io: new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }),
});
manifest.models.push(houses.model);
manifest.houseTextures = houses.textures;
const trees = await buildTrees({
  src: SRC, out: OUT, ktx, pack: TREE_PACK, sizes: TREE_TEXTURE_SIZES, force: args.has('--force'),
  io: new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }),
});
manifest.models.push(trees.model);
manifest.treeTextures = trees.textures;
manifest.signs = await buildSigns({ out: OUT, ktx, pack: SIGN_PACK, force: args.has('--force') });
manifest.models.push(await buildParked({
  src: SRC, out: OUT, pack: PARKED_PACK, force: args.has('--force'), previous: previous.models?.find((m) => m.name === 'parked'),
  io: new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }),
}));
manifest.models.push(await buildTraffic({
  src: SRC, out: OUT, pack: TRAFFIC_PACK, force: args.has('--force'), previous: previous.models?.find((m) => m.name === 'traffic'),
  io: new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }),
}));
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

if (!checkBudget(manifest)) {
  console.error('Over the first-load budget. Lower a texture size or quality level in scripts/lib/textures.mjs.');
  process.exit(1);
}
console.log('Done.');
