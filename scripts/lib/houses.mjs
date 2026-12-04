// Houses (R5 stage (b)):
// - models/houses.glb: the house pack rebuilt as one mesh per house, in metres, with no materials or textures. Each
//   vertex carries `_SLOT`, which part of the house it belongs to (see SLOT_IDS); the game paints and textures by part.
// - textures/house/house_{color,normal,orm}_{size}.ktx2: the wall and roof textures as texture arrays, one layer each,
//   so every house in the street is one material and one draw call per pass.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document } from '@gltf-transform/core';
import { dedup, meshopt, prune, simplifyPrimitive, weld, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { ENCODE } from './textures.mjs';

/** Slot numbers stored in `_SLOT`. Must match SLOT in src/render/houses.ts. */
export const SLOT_IDS = { accent: 0, cladding: 1, roof: 2, trim: 3, glass: 4, metal: 5, slab: 6 };

const newerThanAll = (target, sources) => existsSync(target) && sources.every((s) => existsSync(s) && statSync(target).mtimeMs >= statSync(s).mtimeMs);

/** Column-major 4x4 times a point or (w = 0) a direction. */
const apply = (m, p, w) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12] * w,
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13] * w,
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14] * w,
];

/** Collect one house's triangles from the pack, in the game's frame and metres. */
function gatherHouse(node, pack, info) {
  const S = pack.scale;
  const positions = [], normals = [], slots = [], indices = [];
  const bounds = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  const visit = (n) => {
    const mesh = n.getMesh();
    if (mesh) {
      const m = n.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const material = prim.getMaterial()?.getName() ?? '';
        if (pack.dropMaterials.includes(material)) continue;
        const slotName = pack.slots[material];
        if (!slotName) throw new Error(`House pack: material "${material}" has no slot in HOUSE_PACK.slots`);
        const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), idx = prim.getIndices();
        const base = positions.length / 3;
        for (let i = 0; i < pos.getCount(); i++) {
          const p = apply(m, pos.getElement(i, []), 1);
          const q = apply(m, nrm.getElement(i, []), 0);
          const len = Math.hypot(...q) || 1;
          positions.push(...p);
          normals.push(q[0] / len, q[1] / len, q[2] / len);
          slots.push(SLOT_IDS[slotName]);
          for (let k = 0; k < 3; k++) { bounds[0][k] = Math.min(bounds[0][k], p[k]); bounds[1][k] = Math.max(bounds[1][k], p[k]); }
        }
        for (let i = 0; i < idx.getCount(); i++) indices.push(base + idx.getScalar(i));
      }
    }
    for (const child of n.listChildren()) visit(child);
  };
  visit(node);
  // Centre across, front wall on z = 0, ground on y = 0, then to metres.
  const cx = (bounds[0][0] + bounds[1][0]) / 2;
  const ground = pack.ground - (info.lift ?? 0);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] - cx) * S;
    positions[i + 1] = (positions[i + 1] - ground) * S;
    positions[i + 2] = (positions[i + 2] - info.front) * S;
  }
  // Repaint parts that stand out in front of the front wall (info.reslot): e.g. a stair the pack sides with wall
  // siding becomes concrete. Decided per triangle by its centre; a repainted triangle gets its own vertices so no
  // triangle ends up half one part and half another.
  for (const rule of info.reslot ?? []) {
    const from = new Set(rule.from.map((name) => SLOT_IDS[name]));
    for (let t = 0; t < indices.length; t += 3) {
      const v = [indices[t], indices[t + 1], indices[t + 2]];
      if (!v.every((i) => from.has(slots[i]))) continue;
      const cz = (positions[v[0] * 3 + 2] + positions[v[1] * 3 + 2] + positions[v[2] * 3 + 2]) / 3;
      if (cz < rule.frontOf) continue;
      for (let k = 0; k < 3; k++) {
        const n = positions.length / 3;
        positions.push(positions[v[k] * 3], positions[v[k] * 3 + 1], positions[v[k] * 3 + 2]);
        normals.push(normals[v[k] * 3], normals[v[k] * 3 + 1], normals[v[k] * 3 + 2]);
        slots.push(SLOT_IDS[rule.to]);
        indices[t + k] = n;
      }
    }
  }
  const span = (pair) => (pair ? pair.map((x) => Number(((x - cx) * S).toFixed(3))) : null);
  const extras = {
    // Footprint in metres: x from left to right, z from the back to the front of the stoop or porch.
    x0: Number(((bounds[0][0] - cx) * S).toFixed(3)), x1: Number(((bounds[1][0] - cx) * S).toFixed(3)),
    z0: Number(((bounds[0][2] - info.front) * S).toFixed(3)), z1: Number(((bounds[1][2] - info.front) * S).toFixed(3)),
    height: Number(((bounds[1][1] - ground) * S).toFixed(3)),
    garage: span(info.garage), carport: span(info.carport), kinds: info.kinds,
  };
  return { positions, normals, slots, indices, extras };
}

/** A lower detail level of a built house: each part (slot) simplified on its own, so a wall never takes on a roof's
    paint, then joined again. */
function lowerLevel(outDoc, accessor, primitive, level) {
  const pos = primitive.getAttribute('POSITION'), nrm = primitive.getAttribute('NORMAL'), slot = primitive.getAttribute('_SLOT'), idx = primitive.getIndices();
  const bySlot = new Map();
  for (let t = 0; t < idx.getCount(); t += 3) {
    const s = slot.getScalar(idx.getScalar(t));
    if (!bySlot.has(s)) bySlot.set(s, []);
    bySlot.get(s).push(idx.getScalar(t), idx.getScalar(t + 1), idx.getScalar(t + 2));
  }
  const positions = [], normals = [], slots = [], indices = [];
  for (const [s, tris] of bySlot) {
    const remap = new Map(), p = [], n = [], ix = [];
    for (const v of tris) {
      if (!remap.has(v)) { remap.set(v, p.length / 3); p.push(...pos.getElement(v, [])); n.push(...nrm.getElement(v, [])); }
      ix.push(remap.get(v));
    }
    const part = outDoc.createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', new Float32Array(p)))
      .setAttribute('NORMAL', accessor('VEC3', new Float32Array(n)))
      .setIndices(accessor('SCALAR', new Uint32Array(ix)));
    weldPrimitive(part, {});
    const pidx = part.getIndices().getArray(), ppos = part.getAttribute('POSITION').getArray();
    const target = Math.max(3, Math.floor((pidx.length * level.ratio) / 3) * 3);
    const [kept] = MeshoptSimplifier.simplifySloppy(new Uint32Array(pidx), new Float32Array(ppos), 3, null, target, level.error);
    part.getIndices().setArray(new Uint32Array(kept));
    const pp = part.getAttribute('POSITION'), pn = part.getAttribute('NORMAL'), pi = part.getIndices();
    const base = positions.length / 3, used = new Map();
    for (let i = 0; i < pi.getCount(); i++) {
      const v = pi.getScalar(i);
      if (!used.has(v)) { used.set(v, base + used.size); positions.push(...pp.getElement(v, [])); normals.push(...pn.getElement(v, [])); slots.push(s); }
      indices.push(used.get(v));
    }
    part.dispose();
  }
  return outDoc.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
    .setAttribute('_SLOT', accessor('SCALAR', new Uint8Array(slots)))
    .setIndices(accessor('SCALAR', new Uint32Array(indices)));
}

async function buildHouseModel({ src, out, io, pack }) {
  const doc = await io.read(join(src, pack.source));
  const nodes = new Map(doc.getRoot().listNodes().map((n) => [n.getName(), n]));
  const outDoc = new Document();
  const buffer = outDoc.createBuffer();
  const scene = outDoc.createScene('houses');
  const accessor = (type, array) => outDoc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  let triangles = 0;
  const levelReport = [];
  for (const [nodeName, info] of Object.entries(pack.houses)) {
    if (info.kinds.length === 0) continue;   // not used on any lot
    const node = nodes.get(nodeName);
    if (!node) throw new Error(`House pack: no node "${nodeName}"`);
    const h = gatherHouse(node, pack, info);
    const primitive = outDoc.createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', new Float32Array(h.positions)))
      .setAttribute('NORMAL', accessor('VEC3', new Float32Array(h.normals)))
      .setAttribute('_SLOT', accessor('SCALAR', new Uint8Array(h.slots)))
      .setIndices(accessor('SCALAR', new Uint32Array(h.indices)));
    // The pack cuts flat walls and trim into many more triangles than their shape needs: merging them back, with
    // the surface allowed to move by at most pack.simplify of the house's size (about 7 mm), keeps the look and
    // drops about 40 % of the triangles. Edges between parts (slots) are kept.
    weldPrimitive(primitive, {});
    simplifyPrimitive(primitive, { simplifier: MeshoptSimplifier, ratio: 0, error: pack.simplify, lockBorder: true });
    const mesh = outDoc.createMesh(info.name).addPrimitive(primitive).setExtras(h.extras);
    scene.addChild(outDoc.createNode(info.name).setMesh(mesh));
    const full = primitive.getIndices().getCount() / 3;
    triangles += full;
    const counts = [full];
    for (const [li, level] of pack.levels.entries()) {
      const lod = lowerLevel(outDoc, accessor, primitive, level);
      const name = `${info.name}~lod${li + 1}`;
      scene.addChild(outDoc.createNode(name).setMesh(outDoc.createMesh(name).addPrimitive(lod).setExtras({ lodOf: info.name, level: li + 1 })));
      counts.push(lod.getIndices().getCount() / 3);
    }
    levelReport.push(`${info.name} ${counts.join(' / ')}`);
  }
  await outDoc.transform(dedup(), weld(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(join(out, 'models/houses.glb'), outDoc);
  console.log(`         houses    triangles by level: ${levelReport.join('; ')}`);
  return triangles;
}

/** Resize to a square and return 8-bit samples. */
async function pixels(file, size, channels) {
  let image = sharp(file).resize(size, size, { kernel: 'lanczos3', fit: 'fill' }).removeAlpha();
  image = channels === 1 ? image.greyscale() : image.toColourspace('srgb');
  const { data } = await image.raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  return data;
}

/** The colour image, prepared for tinting: see HOUSE_LAYERS' `tone`. Brightness is matched in linear light. */
async function toned(layer, src, size) {
  const rgb = await pixels(join(src, layer.color), size, 3);
  const toLinear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const toSrgb = (c) => Math.round(255 * Math.min(1, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
  const lin = new Float32Array(rgb.length);
  let sum = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = toLinear(rgb[i]), g = toLinear(rgb[i + 1]), b = toLinear(rgb[i + 2]);
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (layer.tone === 'grey') { lin[i] = lin[i + 1] = lin[i + 2] = y; } else { lin[i] = r; lin[i + 1] = g; lin[i + 2] = b; }
    sum += y;
  }
  const gain = layer.level / (sum / (rgb.length / 3));
  const out = Buffer.alloc(rgb.length);
  for (let i = 0; i < rgb.length; i++) out[i] = toSrgb(lin[i] * gain);
  return out;
}

async function orm(layer, src, size) {
  if (layer.arm) return pixels(join(src, layer.arm), size, 3);
  const n = size * size;
  const occlusion = layer.occlusion ? await pixels(join(src, layer.occlusion), size, 1) : null;
  const roughness = await pixels(join(src, layer.roughness), size, 1);
  const out = Buffer.alloc(n * 3);
  for (let i = 0; i < n; i++) { out[i * 3] = occlusion ? occlusion[i] : 255; out[i * 3 + 1] = roughness[i]; out[i * 3 + 2] = 0; }
  return out;
}

async function buildHouseTextures({ src, out, ktx, layers, sizes, force }) {
  const dir = join(out, 'textures', 'house');
  mkdirSync(dir, { recursive: true });
  const sources = layers.flatMap((l) => [l.color, l.normal, l.arm ?? l.roughness, ...(l.occlusion ? [l.occlusion] : [])].map((f) => join(src, f)));
  for (const s of sources) if (!existsSync(s)) throw new Error(`Missing ${s}. Run "npm run assets -- --fetch".`);
  const scripts = ['scripts/lib/houses.mjs', 'scripts/assets.config.mjs'];
  const files = [];
  for (const size of sizes) {
    for (const map of ['color', 'normal', 'orm']) {
      const file = `textures/house/house_${map}_${size}.ktx2`;
      const target = join(out, file);
      if (force || !newerThanAll(target, [...sources, ...scripts])) {
        const pngs = [];
        for (const layer of layers) {
          const rgb = map === 'color' ? await toned(layer, src, size) : map === 'orm' ? await orm(layer, src, size) : await pixels(join(src, layer.normal), size, 3);
          const png = join(tmpdir(), `rts-house-${layer.name}-${map}-${size}.png`);
          await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).png().toFile(png);
          pngs.push(png);
        }
        execFileSync(ktx, ['create', ...ENCODE[map], '--layers', String(layers.length), '--generate-mipmap', ...pngs, target], { stdio: ['ignore', 'ignore', 'inherit'] });
        for (const png of pngs) rmSync(png);
      }
      files.push({ map, size, file, bytes: statSync(target).size });
    }
    const total = files.filter((f) => f.size === size).reduce((s, f) => s + f.bytes, 0);
    console.log(`texture  house     ${String(size).padStart(4)} px  ${(total / 1e6).toFixed(2)} MB  (${layers.length} layers)`);
  }
  return { layers: layers.map((l) => ({ name: l.name, tileMetres: l.tileMetres, level: l.level })), files };
}

/** Build the house model and texture arrays. Returns { model: manifest model entry, textures: manifest entry }. */
export async function buildHouses({ src, out, ktx, io, pack, layers, sizes, force }) {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const source = join(src, pack.source);
  if (!existsSync(source)) throw new Error(`Missing ${source}. ASSETS.md says where to download it (it needs a login).`);
  const target = join(out, 'models/houses.glb');
  mkdirSync(join(out, 'models'), { recursive: true });
  if (force || !newerThanAll(target, [source, 'scripts/lib/houses.mjs', 'scripts/assets.config.mjs'])) {
    const triangles = await buildHouseModel({ src, out, io, pack });
    console.log(`model    houses    ${(statSync(target).size / 1e6).toFixed(2)} MB  ${triangles} triangles`);
  }
  const model = { name: 'houses', file: 'models/houses.glb', bytes: statSync(target).size };
  const textures = await buildHouseTextures({ src, out, ktx, layers, sizes, force });
  return { model, textures };
}
