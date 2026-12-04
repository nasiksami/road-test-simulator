// Trees and shrubs (R5 stage (c)):
// - models/trees.glb: one mesh per species variant, detail level and part, named `<variant>/<level>/<part>` (part is
//   bark or leaves), in metres, trunk base at the origin, no materials. Each vertex carries `_LAYER`: its layer in
//   the bark array, or in the leaf arrays (cards first, then billboards). Mesh extras describe the variant (kind,
//   size, height, crown radius and base, trunk radius) for placement.
// - textures/trees/{bark,cards,billboards}_{size}.ktx2: texture arrays, one layer per source material. Leaf colour
//   is spread into the see-through parts first, so mipmaps never blend a card's edge toward black or white.
// - Far levels the packs lack (elm, spruce) are baked here: the full tree rasterised from two sides into billboard
//   layers, shown on two crossed quads.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Document } from '@gltf-transform/core';
import { dedup, meshopt, prune, simplifyPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const SCRIPTS = ['scripts/lib/trees.mjs', 'scripts/assets.config.mjs'];
const ENCODE_RGB = ['--format', 'R8G8B8_SRGB', '--assign-tf', 'srgb', '--encode', 'basis-lz', '--qlevel', '200', '--clevel', '4'];
const ENCODE_RGBA = ['--format', 'R8G8B8A8_SRGB', '--assign-tf', 'srgb', '--encode', 'basis-lz', '--qlevel', '255', '--clevel', '4'];

const newerThanAll = (target, sources) => existsSync(target) && sources.every((s) => existsSync(s) && statSync(target).mtimeMs >= statSync(s).mtimeMs);

const apply = (m, p, w) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12] * w,
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13] * w,
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14] * w,
];

/** Every primitive of a pack, flattened to world space: { node, material, positions, normals, uvs, indices }. */
function flatten(doc) {
  const out = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0'), idx = prim.getIndices();
      const positions = [], normals = [], uvs = [], indices = [];
      for (let i = 0; i < pos.getCount(); i++) {
        positions.push(...apply(m, pos.getElement(i, []), 1));
        const q = apply(m, nrm.getElement(i, []), 0), len = Math.hypot(...q) || 1;
        normals.push(q[0] / len, q[1] / len, q[2] / len);
        uvs.push(...(uv ? uv.getElement(i, []) : [0, 0]));
      }
      for (let i = 0; i < idx.getCount(); i++) indices.push(idx.getScalar(i));
      out.push({ node: node.getName(), material: prim.getMaterial()?.getName() ?? '', positions, normals, uvs, indices, texture: prim.getMaterial()?.getBaseColorTexture()?.getURI() ?? null });
    }
  }
  return out;
}

const boundsOf = (parts) => {
  const b = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const p of parts) for (let i = 0; i < p.positions.length; i += 3) for (let k = 0; k < 3; k++) {
    b[0][k] = Math.min(b[0][k], p.positions[i + k]); b[1][k] = Math.max(b[1][k], p.positions[i + k]);
  }
  return b;
};

/** Trunk base: the middle of the bark's lowest 30 cm, and the ground height there. */
function trunkBase(bark) {
  const b = boundsOf(bark);
  let x = 0, z = 0, n = 0;
  for (const p of bark) for (let i = 0; i < p.positions.length; i += 3) {
    if (p.positions[i + 1] < b[0][1] + 0.3) { x += p.positions[i]; z += p.positions[i + 2]; n++; }
  }
  return [x / n, b[0][1], z / n];
}

/** Make the lower trunk slimmer: bark within `radius` of the trunk's middle line is drawn toward it by `slim` up to
    `from` m above the base, easing back to its own width at `to` m. The middle line is found per 0.25 m slice, so a
    leaning trunk stays where it was. Changes `bark` in place. */
function slimTrunk(bark, base, { slim, from, to, radius }) {
  const centres = [];
  for (let y = 0; y <= to + 0.25; y += 0.25) {
    let x = 0, z = 0, n = 0;
    const prev = centres.length ? centres[centres.length - 1] : [base[0], base[2]];
    for (const p of bark) for (let i = 0; i < p.positions.length; i += 3) {
      const h = p.positions[i + 1] - base[1];
      if (Math.abs(h - y) > 0.15) continue;
      if (Math.hypot(p.positions[i] - prev[0], p.positions[i + 2] - prev[1]) > radius) continue;
      x += p.positions[i]; z += p.positions[i + 2]; n++;
    }
    centres.push(n ? [x / n, z / n] : prev);
  }
  const smooth = (t) => t * t * (3 - 2 * t);
  for (const p of bark) for (let i = 0; i < p.positions.length; i += 3) {
    const h = p.positions[i + 1] - base[1];
    if (h > to) continue;
    const c = centres[Math.min(centres.length - 1, Math.max(0, Math.round(h / 0.25)))];
    const dx = p.positions[i] - c[0], dz = p.positions[i + 2] - c[1];
    if (Math.hypot(dx, dz) > radius) continue;
    const k = h <= from ? slim : slim + (1 - slim) * smooth((h - from) / (to - from));
    p.positions[i] = c[0] + dx * k;
    p.positions[i + 2] = c[1] + dz * k;
  }
}

/** Leaf cards: groups of triangles joined by shared corners. Returns a component id per triangle. */
function cardsOf(part) {
  const key = new Map(), id = [];
  for (let i = 0; i < part.positions.length / 3; i++) {
    const k = `${part.positions[i * 3].toFixed(4)},${part.positions[i * 3 + 1].toFixed(4)},${part.positions[i * 3 + 2].toFixed(4)}`;
    if (!key.has(k)) key.set(k, key.size);
    id.push(key.get(k));
  }
  const parent = Array.from({ length: key.size }, (_, i) => i);
  const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  const t = part.indices;
  for (let i = 0; i < t.length; i += 3) {
    const a = find(id[t[i]]);
    parent[find(id[t[i + 1]])] = a;
    parent[find(id[t[i + 2]])] = a;
  }
  const label = new Map(), out = [];
  for (let i = 0; i < t.length; i += 3) {
    const r = find(id[t[i]]);
    if (!label.has(r)) label.set(r, label.size);
    out.push(label.get(r));
  }
  return { tri: out, count: label.size };
}

/** Keep `share` of the cards (spread evenly through the list), each grown by `grow` about its own middle. */
function thinCards(part, share, grow) {
  if (share >= 1 && grow === 1) return part;
  const { tri, count } = cardsOf(part);
  const keep = new Set();
  for (let c = 0; c < count; c++) if (Math.floor((c + 1) * share) > Math.floor(c * share)) keep.add(c);
  // Middle of each kept card, from its corners.
  const sum = new Map();
  for (let t = 0; t < tri.length; t++) {
    if (!keep.has(tri[t])) continue;
    const s = sum.get(tri[t]) ?? [0, 0, 0, 0];
    for (let k = 0; k < 3; k++) { const v = part.indices[t * 3 + k]; s[0] += part.positions[v * 3]; s[1] += part.positions[v * 3 + 1]; s[2] += part.positions[v * 3 + 2]; s[3]++; }
    sum.set(tri[t], s);
  }
  const positions = [], normals = [], uvs = [], indices = [];
  const remap = new Map();
  for (let t = 0; t < tri.length; t++) {
    if (!keep.has(tri[t])) continue;
    const s = sum.get(tri[t]), c = [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
    for (let k = 0; k < 3; k++) {
      const v = part.indices[t * 3 + k], key = `${tri[t]}:${v}`;
      if (!remap.has(key)) {
        remap.set(key, positions.length / 3);
        for (let a = 0; a < 3; a++) positions.push(c[a] + (part.positions[v * 3 + a] - c[a]) * grow);
        normals.push(part.normals[v * 3], part.normals[v * 3 + 1], part.normals[v * 3 + 2]);
        uvs.push(part.uvs[v * 2], part.uvs[v * 2 + 1]);
      }
      indices.push(remap.get(key));
    }
  }
  return { ...part, positions, normals, uvs, indices };
}

/** Join parts into one geometry, moved so `origin` is at 0, each vertex tagged with its part's layer. */
function join3(parts, origin) {
  const positions = [], normals = [], uvs = [], layers = [], indices = [];
  for (const p of parts) {
    const base = positions.length / 3;
    for (let i = 0; i < p.positions.length; i += 3) positions.push(p.positions[i] - origin[0], p.positions[i + 1] - origin[1], p.positions[i + 2] - origin[2]);
    normals.push(...p.normals);
    uvs.push(...p.uvs);
    for (let i = 0; i < p.positions.length / 3; i++) layers.push(p.layer);
    for (const i of p.indices) indices.push(base + i);
  }
  return { positions, normals, uvs, layers, indices };
}

/** Turn leaf normals toward "out of the crown's middle" by `bend`. */
function bendNormals(g, bend) {
  const b = boundsOf([g]), c = [0, 1, 2].map((k) => (b[0][k] + b[1][k]) / 2);
  for (let i = 0; i < g.positions.length; i += 3) {
    const o = [g.positions[i] - c[0], (g.positions[i + 1] - c[1]) * 0.7, g.positions[i + 2] - c[2]];
    const ol = Math.hypot(...o) || 1;
    const n = [0, 1, 2].map((k) => g.normals[i + k] * (1 - bend) + (o[k] / ol) * bend);
    const nl = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) g.normals[i + k] = n[k] / nl;
  }
}

/** Measurements for placement, from the nearest level. */
function measure(bark, leaves) {
  const all = boundsOf([bark, leaves].filter((g) => g.positions.length));
  let radius = 0, lowLeaf = [];
  for (let i = 0; i < leaves.positions.length; i += 3) {
    radius = Math.max(radius, Math.hypot(leaves.positions[i], leaves.positions[i + 2]));
    lowLeaf.push(leaves.positions[i + 1]);
  }
  lowLeaf.sort((a, b) => a - b);
  // Crown radius: most of the leaves (95th percentile), so one stray card does not decide it.
  const radii = [];
  for (let i = 0; i < leaves.positions.length; i += 3) radii.push(Math.hypot(leaves.positions[i], leaves.positions[i + 2]));
  radii.sort((a, b) => a - b);
  let trunk = 0.1;
  for (let i = 0; i < bark.positions.length; i += 3) if (bark.positions[i + 1] < 0.6) trunk = Math.max(trunk, Math.hypot(bark.positions[i], bark.positions[i + 2]));
  const r3 = (v) => Number(v.toFixed(3));
  return {
    height: r3(all[1][1]),
    crownRadius: r3(radii[Math.floor(radii.length * 0.95)] ?? radius),
    crownBase: r3(lowLeaf[Math.floor(lowLeaf.length * 0.05)] ?? 0),
    trunkRadius: r3(Math.min(trunk, 0.6)),
  };
}

/** Draw a tree's full level from one side (looking along +z when `axis` is 'z', along +x for 'x') into a size x size
    RGBA image spanning [-R, R] across and [0, top] up. Cards are alpha-tested; bark is multiplied by `barkTint` (as
    the bark shader tints it); leaves on the far side of the crown are shaded darker. `texel(part, u, v)` gives
    [r, g, b, a] (0-255) from the part's source image. */
function bakeSide(parts, axis, R, top, size, texel, barkTint) {
  const px = new Uint8Array(size * size * 4);
  const depth = new Float32Array(size * size).fill(Infinity);
  const across = axis === 'z' ? 0 : 2, along = axis === 'z' ? 2 : 0;
  for (const p of parts) {
    const pos = p.positions, uv = p.uvs, idx = p.indices;
    const sx = (i) => ((pos[i * 3 + across] + R) / (2 * R)) * size;
    const sy = (i) => (1 - pos[i * 3 + 1] / top) * size;
    for (let t = 0; t < idx.length; t += 3) {
      const v = [idx[t], idx[t + 1], idx[t + 2]];
      const X = v.map(sx), Y = v.map(sy), D = v.map((i) => pos[i * 3 + along]);
      const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(...X))), x1 = Math.min(size - 1, Math.ceil(Math.max(...X)));
      const y0 = Math.max(0, Math.floor(Math.min(...Y))), y1 = Math.min(size - 1, Math.ceil(Math.max(...Y)));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const cx = x + 0.5, cy = y + 0.5;
        const w0 = ((X[1] - cx) * (Y[2] - cy) - (X[2] - cx) * (Y[1] - cy)) / area;
        const w1 = ((X[2] - cx) * (Y[0] - cy) - (X[0] - cx) * (Y[2] - cy)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const d = w0 * D[0] + w1 * D[1] + w2 * D[2];
        const o = y * size + x;
        if (d >= depth[o]) continue;
        const u = w0 * uv[v[0] * 2] + w1 * uv[v[1] * 2] + w2 * uv[v[2] * 2];
        const vv = w0 * uv[v[0] * 2 + 1] + w1 * uv[v[1] * 2 + 1] + w2 * uv[v[2] * 2 + 1];
        const c = texel(p, u, vv);
        if (p.part === 'leaves' && c[3] < 128) continue;
        depth[o] = d;
        const lit = 0.62 + 0.38 * Math.min(1, Math.max(0, (R - d) / (2 * R)));
        const shade = p.part === 'bark' ? barkTint : [lit, lit, lit];
        for (let k = 0; k < 3; k++) px[o * 4 + k] = Math.round(c[k] * shade[k]);
        px[o * 4 + 3] = 255;
      }
    }
  }
  return px;
}

async function buildTreeModel({ src, out, io, pack, imageOf, bakeSize }) {
  const flat = {};
  for (const [name, file] of Object.entries(pack.sources)) flat[name] = flatten(await io.read(join(src, file)));
  const barkLayer = (source, material) => pack.bark.findIndex((l) => l.source === source && l.material === material);
  const cardLayer = (source, material) => pack.cards.findIndex((l) => l.source === source && l.material === material);
  const billboards = [];   // { source, material, texture }, or { source, material, pixels, size } when baked here
  const images = new Map();
  const fileOf = (p) => (p.part === 'bark' ? imageOf(pack.bark[p.layer].source, pack.bark[p.layer].material) : imageOf(pack.cards[p.layer].source, pack.cards[p.layer].material));
  const texel = (p, u, vv) => {
    const { data, info } = images.get(fileOf(p));
    const x = Math.min(info.width - 1, Math.floor((u - Math.floor(u)) * info.width));
    const y = Math.min(info.height - 1, Math.floor((vv - Math.floor(vv)) * info.height));
    const o = (y * info.width + x) * info.channels;
    return [data[o], data[o + 1], data[o + 2], info.channels > 3 ? data[o + 3] : 255];
  };

  /** The far level of a pack without one: the full level drawn from the front (z) and the side (x), each on a quad
      through the trunk, as billboard layers. Returns the level's parts, in the pack's own space like the others. */
  const bakeBillboard = async (variant, v, full, base) => {
    const local = full.map((p) => {
      const positions = p.positions.slice();
      for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) positions[i + k] -= base[k];
      return { ...p, positions };
    });
    for (const p of local) {
      const file = fileOf(p);
      if (!images.has(file)) images.set(file, await sharp(file).ensureAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true }));
    }
    const b = boundsOf(local);
    const R = Math.max(-b[0][0], b[1][0], -b[0][2], b[1][2]) * 1.02, top = b[1][1] * 1.02;
    const quads = [];
    for (const axis of ['z', 'x']) {
      const pixels = bakeSide(local, axis, R, top, bakeSize, texel, pack.billboardBark);
      const material = `${variant}-baked-${axis}`;
      const layer = pack.cards.length + billboards.length;
      billboards.push({ source: v.source, material, pixels, size: bakeSize });
      // A vertical quad through the trunk, across x (seen along z) or across z (seen along x). UV v = 0 at the top.
      const c = axis === 'z' ? (s, y) => [base[0] + s, base[1] + y, base[2]] : (s, y) => [base[0], base[1] + y, base[2] + s];
      const n = axis === 'z' ? [0, 0, 1] : [1, 0, 0];
      quads.push({ part: 'leaves', layer, billboard: true, material, node: material,
        positions: [...c(-R, 0), ...c(R, 0), ...c(R, top), ...c(-R, top)],
        normals: [...n, ...n, ...n, ...n],
        uvs: [0, 1, 1, 1, 1, 0, 0, 0],
        indices: [0, 1, 2, 0, 2, 3] });
    }
    return quads;
  };

  const outDoc = new Document();
  const buffer = outDoc.createBuffer();
  const scene = outDoc.createScene('trees');
  const accessor = (type, array) => outDoc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const report = [];

  for (const [variant, v] of Object.entries(pack.variants)) {
    const prims = flat[v.source];
    const classify = (p) => {
      const b = barkLayer(v.source, p.material);
      if (b >= 0) return { ...p, part: 'bark', layer: b };
      const c = cardLayer(v.source, p.material);
      if (c >= 0) return { ...p, part: 'leaves', layer: c };
      if (/Billboard/.test(p.material)) {
        let i = billboards.findIndex((x) => x.source === v.source && x.material === p.material);
        if (i < 0) { i = billboards.length; billboards.push({ source: v.source, material: p.material, texture: p.texture }); }
        return { ...p, part: 'leaves', layer: pack.cards.length + i, billboard: true };
      }
      return null;   // the packs' ground planes and checkers
    };
    // Levels: lists of classified parts.
    let levels;
    if (v.generated) {
      const parts = prims.map(classify).filter(Boolean);
      // Copies, so slimming the trunk does not touch the source primitives other variants may share.
      for (const p of parts) if (p.part === 'bark') p.positions = p.positions.slice();
      if (v.trunk) { const bark = parts.filter((p) => p.part === 'bark'); slimTrunk(bark, trunkBase(bark), v.trunk); }
      levels = v.generated.map((g) => (g.billboard ? 'billboard' : parts.map((p) => (p.part === 'leaves' ? thinCards(p, g.cards, g.grow) : { ...p, simplify: g.bark }))));
    } else {
      levels = v.levels.map((l) => prims.filter((p) => p.node.startsWith(`${v.prefix}${l}_`)).map(classify).filter(Boolean));
      levels.forEach((l, i) => { if (!l.length) throw new Error(`Tree pack: no meshes for ${v.prefix}${v.levels[i]}`); });
    }
    // Each level sits somewhere else in the pack's file: line it up on the first level's trunk base. The levels are
    // laid out on a grid, so the shift is the difference between their leaf middles, rounded to the grid's 0.5 m.
    const firstBark = levels[0].filter((p) => p.part === 'bark');
    const base = trunkBase(firstBark);
    const leafMiddle = (parts) => { const b = boundsOf(parts.filter((p) => p.part === 'leaves')); return [(b[0][0] + b[1][0]) / 2, (b[0][2] + b[1][2]) / 2]; };
    const m0 = leafMiddle(levels[0]);
    let measured = null;
    for (let [li, parts] of levels.entries()) {
      if (parts === 'billboard') parts = await bakeBillboard(variant, v, levels[0], base);
      const m = leafMiddle(parts);
      // Generated levels (thinned or baked) share the full level's space: no shift.
      const shift = v.generated ? [0, 0] : [Math.round((m[0] - m0[0]) * 2) / 2, Math.round((m[1] - m0[1]) * 2) / 2];
      const origin = [base[0] + shift[0], base[1], base[2] + shift[1]];
      const bark = join3(parts.filter((p) => p.part === 'bark'), origin);
      const leaves = join3(parts.filter((p) => p.part === 'leaves'), origin);
      bendNormals(leaves, pack.bend);
      if (li === 0) measured = measure(bark, leaves);
      const simplify = parts.find((p) => p.simplify !== undefined)?.simplify ?? 1;
      for (const [part, g] of [['bark', bark], ['leaves', leaves]]) {
        if (!g.indices.length) continue;
        const prim = outDoc.createPrimitive()
          .setAttribute('POSITION', accessor('VEC3', new Float32Array(g.positions)))
          .setAttribute('NORMAL', accessor('VEC3', new Float32Array(g.normals)))
          .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(g.uvs)))
          .setAttribute('_LAYER', accessor('SCALAR', new Uint8Array(g.layers)))
          .setIndices(accessor('SCALAR', new Uint32Array(g.indices)));
        if (part === 'bark' && simplify < 1) {
          weldPrimitive(prim, {});
          simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: simplify, error: 0.05, lockBorder: false });
        }
        const name = `${variant}/${li}/${part}`;
        const mesh = outDoc.createMesh(name).addPrimitive(prim).setExtras({ variant, level: li, part, kind: v.kind, size: v.size ?? null, levels: levels.length, ...measured });
        scene.addChild(outDoc.createNode(name).setMesh(mesh));
        report.push([name, prim.getIndices().getCount() / 3]);
      }
    }
  }
  await outDoc.transform(dedup(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(join(out, 'models/trees.glb'), outDoc);
  return { report, billboards };
}

/** RGBA pixels of an image at size x size. */
async function rgba(file, size) {
  const { data } = await sharp(file).resize(size, size, { kernel: 'lanczos3', fit: 'fill' }).ensureAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  return data;
}

/** Fill the colour of see-through pixels from their nearest visible neighbours (push-pull), alpha untouched. */
function dilate(px, size) {
  const levels = [];
  let w = size, cur = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = px[i * 4 + 3] / 255, k = a > 0.05 ? 1 : 0;
    cur[i * 4] = px[i * 4] * k; cur[i * 4 + 1] = px[i * 4 + 1] * k; cur[i * 4 + 2] = px[i * 4 + 2] * k; cur[i * 4 + 3] = k;
  }
  levels.push(cur);
  while (w > 1) {
    const h = w >> 1, next = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 4; c++) {
      next[(y * h + x) * 4 + c] = cur[(2 * y * w + 2 * x) * 4 + c] + cur[(2 * y * w + 2 * x + 1) * 4 + c] + cur[((2 * y + 1) * w + 2 * x) * 4 + c] + cur[((2 * y + 1) * w + 2 * x + 1) * 4 + c];
    }
    levels.push(next); cur = next; w = h;
  }
  // Back up: a pixel with no visible colour of its own takes the coarser level's average.
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l], coarse = levels[l + 1], fw = size >> l, cw = Math.max(1, fw >> 1);
    for (let y = 0; y < fw; y++) for (let x = 0; x < fw; x++) {
      const i = (y * fw + x) * 4;
      if (fine[i + 3] > 0) continue;
      const j = (Math.min(cw - 1, y >> 1) * cw + Math.min(cw - 1, x >> 1)) * 4;
      // Coarse texels hold sums over their visible pixels and the count in alpha; a filled texel holds a plain
      // colour with a count of 1, so dividing by the count is right for both.
      const wgt = coarse[j + 3] || 1;
      fine[i] = coarse[j] / wgt; fine[i + 1] = coarse[j + 1] / wgt; fine[i + 2] = coarse[j + 2] / wgt; fine[i + 3] = 1;
    }
  }
  const top = levels[0];
  for (let i = 0; i < size * size; i++) {
    if (px[i * 4 + 3] / 255 > 0.05) continue;
    px[i * 4] = Math.round(top[i * 4]); px[i * 4 + 1] = Math.round(top[i * 4 + 1]); px[i * 4 + 2] = Math.round(top[i * 4 + 2]);
  }
  return px;
}

/** Bring the visible pixels' average brightness (linear) to `level`, keeping each pixel's hue. */
function level(px, target) {
  const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const srgb = (c) => Math.round(255 * Math.min(1, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
  let sum = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    sum += 0.2126 * lin(px[i]) + 0.7152 * lin(px[i + 1]) + 0.0722 * lin(px[i + 2]);
    n++;
  }
  if (!n) return px;
  const gain = target / (sum / n);
  for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) px[i + c] = srgb(lin(px[i + c]) * gain);
  return px;
}

async function buildArray({ name, images, levels = [], sizes, alpha, ktx, out, force, sources }) {
  const dir = join(out, 'textures', 'trees');
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const size of sizes) {
    const file = `textures/trees/${name}_${size}.ktx2`;
    const target = join(out, file);
    if (force || !newerThanAll(target, [...sources, ...SCRIPTS])) {
      const pngs = [];
      for (const [i, image] of images.entries()) {
        let px = await rgba(image, size);
        if (levels[i]) px = level(px, levels[i]);
        if (alpha) px = dilate(px, size);
        const png = join(tmpdir(), `rts-tree-${name}-${i}-${size}.png`);
        if (alpha) await sharp(px, { raw: { width: size, height: size, channels: 4 } }).png().toFile(png);
        else await sharp(px, { raw: { width: size, height: size, channels: 4 } }).removeAlpha().png().toFile(png);
        pngs.push(png);
      }
      execFileSync(ktx, ['create', ...(alpha ? ENCODE_RGBA : ENCODE_RGB), '--layers', String(images.length), '--generate-mipmap', ...pngs, target], { stdio: ['ignore', 'ignore', 'inherit'] });
      for (const png of pngs) rmSync(png);
    }
    files.push({ size, file, bytes: statSync(target).size });
    console.log(`texture  trees     ${name.padEnd(10)} ${String(size).padStart(4)} px  ${(statSync(target).size / 1e6).toFixed(2)} MB  (${images.length} layers)`);
  }
  return files;
}

/** Build the tree model and texture arrays. Returns { model, textures } for the manifest. */
export async function buildTrees({ src, out, ktx, io, pack, sizes, force }) {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const sources = Object.values(pack.sources).map((f) => join(src, f));
  for (const s of sources) if (!existsSync(s)) throw new Error(`Missing ${s}. ASSETS.md says where to download it (it needs a login).`);
  mkdirSync(join(out, 'models'), { recursive: true });
  const target = join(out, 'models/trees.glb');
  // Texture files for each layer, from the materials of the source files.
  const docs = {};
  for (const [name, file] of Object.entries(pack.sources)) docs[name] = await io.read(join(src, file));
  const imageOf = (source, material) => {
    const m = docs[source].getRoot().listMaterials().find((x) => x.getName() === material);
    const uri = m?.getBaseColorTexture()?.getURI();
    if (!uri) throw new Error(`Tree pack: material ${material} in ${source} has no colour texture`);
    return join(src, dirname(pack.sources[source]), uri);
  };
  // The billboards' images are found (or baked) while building the model, so the model is always read; it is cheap.
  const bakeSize = Math.max(...sizes.billboards) * 2;
  const { report, billboards } = await buildTreeModel({ src, out, io, pack, imageOf, bakeSize });
  const triangles = report.reduce((s, [, t]) => s + t, 0);
  console.log(`model    trees     ${(statSync(target).size / 1e6).toFixed(2)} MB  ${triangles} triangles in ${report.length} meshes`);
  if (process.env.TREE_REPORT) for (const [n, t] of report) console.log(`         ${n.padEnd(22)} ${t}`);

  const barkImages = pack.bark.map((l) => imageOf(l.source, l.material));
  const cardImages = pack.cards.map((l) => imageOf(l.source, l.material));
  // Baked billboards go to a PNG first, so every layer is a file. Their sources are the pack files themselves.
  const billboardImages = [];
  for (const [i, b] of billboards.entries()) {
    if (!b.pixels) { billboardImages.push(imageOf(b.source, b.material)); continue; }
    const png = join(tmpdir(), `rts-tree-baked-${i}.png`);
    await sharp(b.pixels, { raw: { width: b.size, height: b.size, channels: 4 } }).png().toFile(png);
    billboardImages.push(png);
  }
  const billboardSources = [...billboards.filter((b) => !b.pixels).map((b) => imageOf(b.source, b.material)), ...sources];
  const common = { ktx, out, force };
  const textures = {
    cardLayers: pack.cards.length,
    bark: { layers: pack.bark.map((l) => l.name), files: await buildArray({ name: 'bark', images: barkImages, sizes: sizes.bark, alpha: false, sources: barkImages, ...common }) },
    cards: { layers: pack.cards.map((l) => l.name), files: await buildArray({ name: 'cards', images: cardImages, levels: pack.cards.map((l) => l.level), sizes: sizes.cards, alpha: true, sources: cardImages, ...common }) },
    billboards: { layers: billboards.map((b) => b.material), files: await buildArray({ name: 'billboards', images: billboardImages, levels: billboards.map((b) => pack.cards.find((l) => l.source === b.source && l.level)?.level), sizes: sizes.billboards, alpha: true, sources: billboardSources, ...common }) },
  };
  return { model: { name: 'trees', file: 'models/trees.glb', bytes: statSync(target).size }, textures };
}
