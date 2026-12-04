// Parked cars (R5 stage (d)): models/parked.glb.
// Each source car is flattened into one mesh per detail level, in metres, front toward -z, centred on its footprint
// and standing on y = 0, with no materials or textures. Every vertex carries:
//   COLOR_0  its colour (linear): the source material's colour times its texture sampled at the vertex
//   _MAT     its surface class (MAT_IDS): paint takes the parked car's own colour; the others say how shiny it is
// Badges, number plates and the interior are dropped (the glass is drawn opaque and dark, so the cabin is unseen).
// Each mesh's extras give the car's id, level, length, width and height; the manifest repeats the sizes so the
// world's parking plan can be checked against them.

import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Document } from '@gltf-transform/core';
import { dedup, meshopt, prune, simplifyPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

/** Surface classes stored in `_MAT`. Must match MAT in src/render/parked.ts. */
export const MAT_IDS = { paint: 0, glass: 1, trim: 2, metal: 3, lens: 4 };

export const newerThanAll = (target, sources) => existsSync(target) && sources.every((s) => existsSync(s) && statSync(target).mtimeMs >= statSync(s).mtimeMs);

/** Column-major 4x4 times a point or (w = 0) a direction. */
export const apply = (m, p, w) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12] * w,
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13] * w,
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14] * w,
];
export const det3 = (m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
export const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** Is a triangle wound against its own normals? Some source parts (the wagon's lamp lenses and rear bumper) are, so
    the GPU takes their outside for the inside. Each such triangle is turned round so the cars can be drawn two-sided
    with a dark inside (src/render/parked.ts). `p` and `n`: the three corners' positions and normals. */
export function windsAgainst(p, n) {
  const u = [0, 1, 2].map((a) => p[1][a] - p[0][a]), v = [0, 1, 2].map((a) => p[2][a] - p[0][a]);
  const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = [0, 1, 2].reduce((s, a) => s + face[a] * (n[0][a] + n[1][a] + n[2][a]), 0);
  return dot < 0;
}

/** A car's `repaint` entry that catches a triangle: `match` on "node|material", and the triangle's centre inside `box`
    ([[x, y, z] low, [x, y, z] high], the source file's own frame and units, before turning). Gives the triangle a new
    class and colour (sRGB hex; paint needs none). Used where a part's colour is wrong in one place only: the bumper
    behind a dropped number plate, a grille that shares a near-black material. `used` collects the entries that caught
    something, so an entry that catches nothing is reported. */
export function repaintRule(spec, label, centre, used) {
  const r = (spec.repaint ?? []).find((e) => e.match.test(label) && centre.every((x, a) => x >= e.box[0][a] && x <= e.box[1][a]));
  if (r) used.add(r);
  return r;
}
export function checkRepaints(spec, used, what) {
  for (const r of spec.repaint ?? []) if (!used.has(r)) throw new Error(`${what}: repaint ${r.match} catches nothing in its box`);
}
export const repaintColour = (r) => (r.colour ? hexLinear(r.colour) : [1, 1, 1]);

export const hexLinear = (hex) =>[1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));

/** Turn a direction the source's front faces into -z: [x, z] -> [x', z'] about the vertical. */
export const FACE = {
  '-z': ([x, z]) => [x, z],
  '+z': ([x, z]) => [-x, -z],
  '+x': ([x, z]) => [z, -x],
  '-x': ([x, z]) => [-z, x],
};

/** Decode a texture once, for sampling at vertices (sRGB to linear). */
export async function sampler(doc, texture, cache) {
  if (!texture) return null;
  const key = texture.getURI() || texture.getName();
  if (cache.has(key)) return cache.get(key);
  const { data, info } = await sharp(Buffer.from(texture.getImage())).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const fn = (u, v) => {
    const x = Math.min(info.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * info.width)));
    const y = Math.min(info.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * info.height)));
    const i = (y * info.width + x) * info.channels;
    return [toLinear(data[i] / 255), toLinear(data[i + 1] / 255), toLinear(data[i + 2] / 255)];
  };
  cache.set(key, fn);
  return fn;
}

/** Collect one car's triangles by surface class, in the game's frame and metres. */
async function gatherCar(doc, spec) {
  const face = FACE[spec.front];
  if (!face) throw new Error(`parked car: unknown "front" ${spec.front}`);
  const groups = new Map();   // class -> { positions, normals, colours, indices }
  const textures = new Map();
  const unmatched = new Set();
  const used = new Map();   // rule -> the materials it caught
  const repainted = new Set();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    const flip = det3(m) < 0;
    for (const prim of mesh.listPrimitives()) {
      const material = prim.getMaterial();
      const label = `${node.getName()}|${material?.getName() ?? ''}`;
      const rule = spec.rules.find(([re]) => re.test(label));
      if (!rule) { unmatched.add(label); continue; }
      used.set(rule, (used.get(rule) ?? new Set()).add(material?.getName() ?? ''));
      const [, cls, colour] = rule;
      if (cls === 'drop') continue;
      const g = groups.get(cls) ?? { positions: [], normals: [], colours: [], indices: [] };
      groups.set(cls, g);
      const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0');
      const factor = material?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const sample = colour || cls === 'paint' ? null : await sampler(doc, material?.getBaseColorTexture(), textures);
      const fixed = colour ? hexLinear(colour) : null;
      const base = g.positions.length / 3;
      const source = [];   // each vertex in the source's own frame, for `repaint` boxes
      for (let i = 0; i < pos.getCount(); i++) {
        const p = apply(m, pos.getElement(i, []), 1);
        source.push(p);
        const n = apply(m, nrm.getElement(i, []), 0);
        const len = Math.hypot(...n) || 1;
        const [px, pz] = face([p[0], p[2]]), [nx, nz] = face([n[0] / len, n[2] / len]);
        g.positions.push(px, p[1], pz);
        g.normals.push(nx, n[1] / len, nz);
        let c = fixed ?? (cls === 'paint' ? [1, 1, 1] : factor.slice(0, 3));
        if (sample && uv) { const t = sample(...uv.getElement(i, [])); c = [c[0] * t[0], c[1] * t[1], c[2] * t[2]]; }
        g.colours.push(...c);
      }
      const idx = prim.getIndices();
      const count = idx ? idx.getCount() : pos.getCount();
      for (let i = 0; i < count; i += 3) {
        const t = [0, 1, 2].map((k) => base + (idx ? idx.getScalar(i + k) : i + k));
        const w = flip ? [t[0], t[2], t[1]] : t;
        const at = (j, a) => [a[w[j] * 3], a[w[j] * 3 + 1], a[w[j] * 3 + 2]];
        const tri = windsAgainst([0, 1, 2].map((j) => at(j, g.positions)), [0, 1, 2].map((j) => at(j, g.normals))) ? [w[0], w[2], w[1]] : w;
        const centre = [0, 1, 2].map((a) => tri.reduce((s, v) => s + source[v - base][a], 0) / 3);
        const r = repaintRule(spec, label, centre, repainted);
        if (!r) { g.indices.push(...tri); continue; }
        // Moved into its new class's group with fresh vertices in the new colour.
        const to = groups.get(r.cls) ?? { positions: [], normals: [], colours: [], indices: [] };
        groups.set(r.cls, to);
        for (const v of tri) {
          to.indices.push(to.positions.length / 3);
          to.positions.push(g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]);
          to.normals.push(g.normals[v * 3], g.normals[v * 3 + 1], g.normals[v * 3 + 2]);
          to.colours.push(...repaintColour(r));
        }
      }
    }
  }
  if (unmatched.size) throw new Error(`parked car ${spec.source}: no rule for ${[...unmatched].join(', ')}`);
  checkRepaints(spec, repainted, `parked car ${spec.source}`);
  // A pattern that catches nothing, or one that catches every material of a many-material car, is a mistake.
  const materials = new Set([...used.values()].flatMap((m) => [...m]));
  for (const rule of spec.rules) {
    if (!used.has(rule)) throw new Error(`parked car ${spec.source}: rule ${rule[0]} matches nothing`);
    if (materials.size > 2 && used.get(rule).size === materials.size) throw new Error(`parked car ${spec.source}: rule ${rule[0]} matches every material`);
  }
  // Centre on the footprint and stand on the ground.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const g of groups.values()) for (let i = 0; i < g.positions.length; i++) { const a = i % 3; lo[a] = Math.min(lo[a], g.positions[i]); hi[a] = Math.max(hi[a], g.positions[i]); }
  const centre = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
  for (const g of groups.values()) for (let i = 0; i < g.positions.length; i++) g.positions[i] -= centre[i % 3];
  const size = { length: Number((hi[2] - lo[2]).toFixed(3)), width: Number((hi[0] - lo[0]).toFixed(3)), height: Number((hi[1] - lo[1]).toFixed(3)) };
  for (const rule of spec.wheels ?? []) rimsFromPaint(groups, rule);
  return { groups, size };
}

/** Some sources paint their wheel rims with the body material. Triangles of paint inside each rim's disc (seen from
    the side, in the game's frame: centre height y, centres along z, radius r, beyond |x| > outside) become `to`. */
function rimsFromPaint(groups, rule) {
  const paint = groups.get('paint');
  if (!paint) return;
  const target = groups.get(rule.to) ?? { positions: [], normals: [], colours: [], indices: [] };
  groups.set(rule.to, target);
  const colour = hexLinear(rule.colour);
  const keep = [];
  let moved = 0;
  for (let t = 0; t < paint.indices.length; t += 3) {
    const v = [paint.indices[t], paint.indices[t + 1], paint.indices[t + 2]];
    const c = [0, 1, 2].map((a) => (paint.positions[v[0] * 3 + a] + paint.positions[v[1] * 3 + a] + paint.positions[v[2] * 3 + a]) / 3);
    const inRim = Math.abs(c[0]) > rule.outside && rule.z.some((z) => Math.hypot(c[1] - rule.y, c[2] - z) < rule.r);
    if (!inRim) { keep.push(...v); continue; }
    for (const i of v) {
      target.indices.push(target.positions.length / 3);
      target.positions.push(paint.positions[i * 3], paint.positions[i * 3 + 1], paint.positions[i * 3 + 2]);
      target.normals.push(paint.normals[i * 3], paint.normals[i * 3 + 1], paint.normals[i * 3 + 2]);
      target.colours.push(...colour);
    }
    moved++;
  }
  if (moved === 0) throw new Error('parked car: the wheel rule found no rim triangles');
  paint.indices = keep;
}

async function buildParkedModel({ src, out, io, pack }) {
  const outDoc = new Document();
  const buffer = outDoc.createBuffer();
  const scene = outDoc.createScene('parked');
  const accessor = (type, array) => outDoc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const cars = [];
  const report = [];
  for (const [id, spec] of Object.entries(pack.cars)) {
    const doc = await io.read(join(src, spec.source));
    const { groups, size } = await gatherCar(doc, spec);
    cars.push({ id, ...size });
    const counts = [];
    for (const [li, level] of pack.levels.entries()) {
      // Simplify each surface class on its own so a window never bleeds into the paint, then join them.
      const parts = [];
      for (const [cls, g] of groups) {
        const prim = outDoc.createPrimitive()
          .setAttribute('POSITION', accessor('VEC3', new Float32Array(g.positions)))
          .setAttribute('NORMAL', accessor('VEC3', new Float32Array(g.normals)))
          .setAttribute('COLOR_0', accessor('VEC3', new Float32Array(g.colours)))
          .setIndices(accessor('SCALAR', new Uint32Array(g.indices)));
        weldPrimitive(prim, {});
        const ratio = (spec.ratio?.[li] ?? 1) * level.ratio;
        if (ratio < 1 && level.sloppy) {
          // The far level: the source parts are open shells whose borders the normal simplifier keeps, so it cannot
          // get far below a couple of thousand triangles. The sloppy one ignores topology.
          const idx = prim.getIndices().getArray(), pos = prim.getAttribute('POSITION').getArray();
          const target = Math.max(3, Math.floor((idx.length * ratio) / 3) * 3);
          const [kept] = MeshoptSimplifier.simplifySloppy(new Uint32Array(idx), new Float32Array(pos), 3, null, target, level.error);
          prim.getIndices().setArray(new Uint32Array(kept));
        } else if (ratio < 1) {
          simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error: level.error, lockBorder: false });
        }
        parts.push({ cls, prim });
      }
      const positions = [], normals = [], colours = [], mats = [], indices = [];
      for (const { cls, prim } of parts) {
        // Only the vertices the remaining triangles use.
        const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), col = prim.getAttribute('COLOR_0'), idx = prim.getIndices();
        const remap = new Map();
        for (let i = 0; i < idx.getCount(); i++) {
          const v = idx.getScalar(i);
          if (!remap.has(v)) {
            remap.set(v, positions.length / 3);
            positions.push(...pos.getElement(v, []));
            normals.push(...nrm.getElement(v, []));
            colours.push(...col.getElement(v, []));
            mats.push(MAT_IDS[cls]);
          }
          indices.push(remap.get(v));
        }
        prim.dispose();
      }
      const primitive = outDoc.createPrimitive()
        .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
        .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
        .setAttribute('COLOR_0', accessor('VEC3', new Float32Array(colours)))
        .setAttribute('_MAT', accessor('SCALAR', new Uint8Array(mats)))
        .setIndices(accessor('SCALAR', new Uint32Array(indices)));
      const name = `${id}_${li}`;
      const mesh = outDoc.createMesh(name).addPrimitive(primitive).setExtras({ car: id, level: li, levels: pack.levels.length, ...size });
      scene.addChild(outDoc.createNode(name).setMesh(mesh));
      counts.push(indices.length / 3);
    }
    report.push(`${id} ${size.length} x ${size.width} m, ${counts.join(' / ')} triangles`);
  }
  await outDoc.transform(dedup(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  mkdirSync(dirname(join(out, pack.output)), { recursive: true });
  await io.write(join(out, pack.output), outDoc);
  return { cars, report };
}

/** Build the parked-car model. Returns the manifest model entry (with each car's size). */
export async function buildParked({ src, out, io, pack, force, previous }) {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const sources = Object.values(pack.cars).map((c) => join(src, c.source));
  for (const s of sources) if (!existsSync(s)) throw new Error(`Missing ${s}. ASSETS.md says where to download it (it needs a login).`);
  const target = join(out, pack.output);
  let cars = previous?.cars;
  if (force || !cars || !newerThanAll(target, [...sources, 'scripts/lib/parked.mjs', 'scripts/assets.config.mjs'])) {
    const built = await buildParkedModel({ src, out, io, pack });
    cars = built.cars;
    console.log(`model    parked    ${(statSync(target).size / 1e6).toFixed(2)} MB  ${built.report.join('; ')}`);
  }
  return { name: 'parked', file: pack.output, bytes: statSync(target).size, cars };
}
