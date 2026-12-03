// Models, written as Meshopt-compressed .glb files.
// - A traffic cone generated here, which proved the pipeline before real models arrived.
// - Downloaded models listed under MODELS in assets.config.mjs. Each is rebuilt into a flat list of named parts
//   (body, wheel_fl, steering_wheel, ...) facing the game's way, with its textures resized and compressed to KTX2
//   inside the file. One file is written per texture size, so each quality preset downloads only its own; the
//   config can also give each size its own level of geometric detail.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsClearcoat, KHRMaterialsSheen, KHRTextureBasisu } from '@gltf-transform/extensions';
import {
  compactPrimitive, dedup, getBounds, joinPrimitives, listTextureSlots, meshopt, prune, simplifyPrimitive, transformMesh, weld,
  weldPrimitive,
} from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { ENCODE } from './textures.mjs';

const ORANGE = [0.9, 0.22, 0.03], WHITE = [0.9, 0.9, 0.88], RUBBER = [0.04, 0.04, 0.045];

/** A traffic cone, 0.5 m tall, built by sweeping a profile around the vertical axis. Colours are per vertex. */
function generatedCone() {
  // [radius, height, colour]: a flat rubber base, then the cone with one white band.
  const bands = [
    [[0.2, 0, RUBBER], [0.2, 0.03, RUBBER]],
    [[0.2, 0.03, RUBBER], [0.15, 0.03, RUBBER]],
    [[0.15, 0.03, ORANGE], [0.105, 0.22, ORANGE]],
    [[0.105, 0.22, WHITE], [0.08, 0.33, WHITE]],
    [[0.08, 0.33, ORANGE], [0.04, 0.5, ORANGE]],
    [[0.04, 0.5, ORANGE], [0, 0.5, ORANGE]],
  ];
  const SEGMENTS = 20;
  const positions = [], normals = [], colors = [], indices = [];
  for (const [[r0, y0, c0], [r1, y1, c1]] of bands) {
    // The outward normal of a swept edge is perpendicular to the edge in the (radius, height) plane.
    const dr = r1 - r0, dy = y1 - y0, len = Math.hypot(dr, dy) || 1;
    const nr = dy / len, ny = -dr / len;
    const base = positions.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = (i / SEGMENTS) * Math.PI * 2, cos = Math.cos(a), sin = Math.sin(a);
      positions.push(r0 * cos, y0, r0 * sin, r1 * cos, y1, r1 * sin);
      normals.push(nr * cos, ny, nr * sin, nr * cos, ny, nr * sin);
      colors.push(...c0, ...c1);
    }
    for (let i = 0; i < SEGMENTS; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, b, c, c, b, d);
    }
  }

  const doc = new Document();
  const buffer = doc.createBuffer();
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const material = doc.createMaterial('cone').setRoughnessFactor(0.6).setMetallicFactor(0);
  const primitive = doc.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
    .setAttribute('COLOR_0', accessor('VEC3', new Float32Array(colors)))
    .setIndices(accessor('SCALAR', new Uint16Array(indices)))
    .setMaterial(material);
  const mesh = doc.createMesh('cone').addPrimitive(primitive);
  doc.createScene('cone').addChild(doc.createNode('cone').setMesh(mesh));
  return doc;
}

// Column-major 4x4 matrices, as glTF stores them.
const multiply = (a, b) => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};
const translation = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const scaling = (s) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
/** Turns about the vertical that bring a model's nose to -z (the game's "ahead" for a heading of 0). */
const FACE_FORWARD = {
  '-z': translation(0, 0, 0),
  '+z': [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1],
  '+x': [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1],
  '-x': [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1],
};

const matches = (key, patterns) => patterns.some((p) => (p instanceof RegExp ? p.test(key) : p === key));
const triangles = (primitive) => (primitive.getIndices() ? primitive.getIndices().getCount() : primitive.getAttribute('POSITION').getCount()) / 3;
/** Lamp numbers are stored as number / LAMP_SCALE in the alpha of a lamp's vertex colour (src/render/car.ts reads them back). */
const LAMP_SCALE = 8;
const toSrgb = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** The name a mesh is matched by in the config.
    With `prefix`: the outermost ancestor whose name starts with it, prefix removed (the mesh nodes repeat it).
    Without: the nearest ancestor that is not an exporter's "Object_12" wrapper, with any trailing "_12" removed. */
function sourceKey(node, name, spec) {
  if (spec.prefix) {
    let owner = null;
    for (let n = node; n; n = n.getParentNode()) if (n.getName().startsWith(spec.prefix)) owner = n;
    if (!owner) throw new Error(`${name}: mesh "${node.getName()}" is not under a "${spec.prefix}" node`);
    return owner.getName().slice(spec.prefix.length);
  }
  let owner = node;
  while (owner.getParentNode() && /^Object_\d+$/.test(owner.getName())) owner = owner.getParentNode();
  return owner.getName().replace(/_\d+$/, '');
}

/** One material for every plain, untextured surface. Each look (colour, roughness, metalness) is one cell of two
    tiny textures, and a surface points all its texture coordinates at its cell. So any number of plain materials
    cost one draw call per mesh, not one each. */
class Palette {
  static CELLS = 8;   // per side
  static CELL = 8;    // pixels per cell

  constructor(doc) {
    this.doc = doc;
    this.looks = new Map();
    this.material = doc.createMaterial('trim').setRoughnessFactor(1).setMetallicFactor(1).setDoubleSided(true);
  }

  /** Texture coordinate of the cell for `key`, added on first use. */
  uv(key, look) {
    if (!this.looks.has(key)) {
      if (this.looks.size === Palette.CELLS ** 2) throw new Error('trim palette is full');
      this.looks.set(key, { index: this.looks.size, ...look });
    }
    const { index } = this.looks.get(key);
    return [(index % Palette.CELLS + 0.5) / Palette.CELLS, (Math.floor(index / Palette.CELLS) + 0.5) / Palette.CELLS];
  }

  /** Point every texture coordinate of `primitive` at one cell, and use the shared material. */
  apply(primitive, key, look) {
    const [u, v] = this.uv(key, look);
    const count = primitive.getAttribute('POSITION').getCount();
    const array = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) { array[i * 2] = u; array[i * 2 + 1] = v; }
    const buffer = this.doc.getRoot().listBuffers()[0];
    primitive.setAttribute('TEXCOORD_0', this.doc.createAccessor().setType('VEC2').setArray(array).setBuffer(buffer));
    primitive.setMaterial(this.material);
  }

  /** Paint the two textures. Call once every look is known. */
  async finish() {
    if (this.looks.size === 0) return this.material.dispose();
    const side = Palette.CELLS * Palette.CELL;
    const color = Buffer.alloc(side * side * 3), surface = Buffer.alloc(side * side * 3, 255);
    for (const look of this.looks.values()) {
      const cx = look.index % Palette.CELLS, cy = Math.floor(look.index / Palette.CELLS);
      for (let y = cy * Palette.CELL; y < (cy + 1) * Palette.CELL; y++) for (let x = cx * Palette.CELL; x < (cx + 1) * Palette.CELL; x++) {
        const at = (y * side + x) * 3;
        for (let c = 0; c < 3; c++) color[at + c] = toSrgb(look.color[c]);
        surface[at + 1] = Math.round(look.rough * 255);   // glTF: roughness in green, metalness in blue
        surface[at + 2] = Math.round(look.metal * 255);
      }
    }
    const png = (raw) => sharp(raw, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer();
    this.material
      .setBaseColorTexture(this.doc.createTexture('trim_color').setImage(await png(color)).setMimeType('image/png'))
      .setMetallicRoughnessTexture(this.doc.createTexture('trim_surface').setImage(await png(surface)).setMimeType('image/png'));
  }
}

/** A box as one primitive, already in the game's axes. `yaw` turns it about the vertical, `pitch` tips it. */
function boxPrimitive(doc, { size, at, yaw = 0, pitch = 0 }) {
  const half = size.map((v) => v / 2);
  // [normal axis, sign, u axis, v axis] with u x v = normal, so the corners run anticlockwise seen from outside.
  const faces = [[0, 1, 1, 2], [0, -1, 2, 1], [1, 1, 2, 0], [1, -1, 0, 2], [2, 1, 0, 1], [2, -1, 1, 0]];
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const turn = ([x, y, z]) => {
    const y1 = y * cp - z * sp, z1 = y * sp + z * cp;
    return [x * cy + z1 * sy, y1, -x * sy + z1 * cy];
  };
  const positions = [], normals = [], indices = [];
  for (const [n, sign, u, v] of faces) {
    const normal = [0, 0, 0];
    normal[n] = sign;
    const base = positions.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const corner = [0, 0, 0];
      corner[n] = sign * half[n];
      corner[u] = su * half[u];
      corner[v] = sv * half[v];
      positions.push(...turn(corner).map((value, i) => value + at[i]));
      normals.push(...turn(normal));
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const buffer = doc.getRoot().listBuffers()[0];
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  return doc.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
    .setIndices(accessor('SCALAR', new Uint16Array(indices)));
}

/** A flat rectangle facing +z before it is turned, with texture coordinates covering the whole picture once.
    For panels the game draws on, such as the instruments and number plates. */
function quadPrimitive(doc, { size, at, yaw = 0, pitch = 0 }) {
  const [w, h] = size;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const turn = ([x, y, z]) => {
    const y1 = y * cp - z * sp, z1 = y * sp + z * cp;
    return [x * cy + z1 * sy, y1, -x * sy + z1 * cy];
  };
  const corners = [[-1, -1, 0, 1], [1, -1, 1, 1], [1, 1, 1, 0], [-1, 1, 0, 0]];   // x, y, u, v (v runs down the picture)
  const normal = turn([0, 0, 1]);
  const positions = [], normals = [], uvs = [];
  for (const [sx, sy2, u, v] of corners) {
    positions.push(...turn([sx * w / 2, sy2 * h / 2, 0]).map((value, i) => value + at[i]));
    normals.push(...normal);
    uvs.push(u, v);
  }
  const buffer = doc.getRoot().listBuffers()[0];
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  return doc.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
    .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array(uvs)))
    .setIndices(accessor('SCALAR', new Uint16Array([0, 1, 2, 0, 2, 3])));
}

/** Split off the triangles of `primitive` that `rule` picks (by the way they face, or by where they sit in the
    model's texture) into a primitive of their own. Returns it, or null if none match. */
function splitFaces(doc, primitive, rule) {
  const position = primitive.getAttribute('POSITION'), uv = primitive.getAttribute('TEXCOORD_0'), indices = primitive.getIndices();
  const picked = [], rest = [];
  const p = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], q = [0, 0];
  for (let t = 0; t < indices.getCount(); t += 3) {
    const v = [indices.getScalar(t), indices.getScalar(t + 1), indices.getScalar(t + 2)];
    let hit = true;
    if (rule.facing) {
      for (let k = 0; k < 3; k++) position.getElement(v[k], p[k]);
      const a = [0, 1, 2].map((i) => p[1][i] - p[0][i]), b = [0, 1, 2].map((i) => p[2][i] - p[0][i]);
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const length = Math.hypot(...n) || 1;
      hit = (n[0] * rule.facing[0] + n[1] * rule.facing[1] + n[2] * rule.facing[2]) / length > rule.minDot;
    }
    if (hit && rule.uv) {
      const [u0, v0, u1, v1] = rule.uv;
      hit = uv !== null && v.every((i) => { uv.getElement(i, q); return q[0] >= u0 && q[0] <= u1 && q[1] >= v0 && q[1] <= v1; });
    }
    (hit ? picked : rest).push(...v);
  }
  if (picked.length === 0) return null;
  const buffer = doc.getRoot().listBuffers()[0];
  const list = (values) => doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(values)).setBuffer(buffer);
  const split = primitive.clone();
  for (const semantic of split.listSemantics()) split.setAttribute(semantic, split.getAttribute(semantic).clone());
  split.setIndices(list(picked));
  primitive.setIndices(list(rest));
  compactPrimitive(split);
  compactPrimitive(primitive);
  return split;
}

/** Texture coordinates laid flat across a nearly flat primitive: u runs to the right and v down, seen from the side
    its normals face, with right = up x normal. The game uses the same axes (src/render/mirrors.ts). */
function planarUv(doc, primitive) {
  const position = primitive.getAttribute('POSITION'), normal = primitive.getAttribute('NORMAL');
  const count = position.getCount();
  const p = [0, 0, 0], n = [0, 0, 0], sum = [0, 0, 0];
  for (let i = 0; i < count; i++) { normal.getElement(i, n); for (let k = 0; k < 3; k++) sum[k] += n[k]; }
  const length = Math.hypot(...sum);
  const f = sum.map((x) => x / length);
  // right = up x normal; down the picture = -(normal x right)
  const right = [f[2], 0, -f[0]].map((x, _, a) => x / Math.hypot(...a));
  const up = [f[1] * right[2] - f[2] * right[1], f[2] * right[0] - f[0] * right[2], f[0] * right[1] - f[1] * right[0]];
  const along = [], high = [];
  for (let i = 0; i < count; i++) {
    position.getElement(i, p);
    along.push(p[0] * right[0] + p[1] * right[1] + p[2] * right[2]);
    high.push(p[0] * up[0] + p[1] * up[1] + p[2] * up[2]);
  }
  const [a0, a1, h0, h1] = [Math.min(...along), Math.max(...along), Math.min(...high), Math.max(...high)];
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    uv[i * 2] = (along[i] - a0) / (a1 - a0);
    uv[i * 2 + 1] = (h1 - high[i]) / (h1 - h0);
  }
  primitive.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uv).setBuffer(doc.getRoot().listBuffers()[0]));
}

/** The direction in which the points of `primitives` spread least: the axle of a wheel-shaped part. */
function thinAxis(primitives) {
  const points = [];
  const p = [0, 0, 0];
  for (const primitive of primitives) {
    const position = primitive.getAttribute('POSITION');
    for (let i = 0; i < position.getCount(); i++) points.push([...position.getElement(i, p)]);
  }
  const centre = [0, 1, 2].map((i) => points.reduce((sum, q) => sum + q[i], 0) / points.length);
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const q of points) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i][j] += (q[i] - centre[i]) * (q[j] - centre[j]);
  // Power iteration on (trace - C): its largest direction is C's smallest.
  const trace = c[0][0] + c[1][1] + c[2][2];
  let v = [0.3, 0.5, 0.8];
  for (let n = 0; n < 200; n++) {
    const next = [0, 1, 2].map((i) => trace * v[i] - (c[i][0] * v[0] + c[i][1] * v[1] + c[i][2] * v[2]));
    const length = Math.hypot(...next);
    v = next.map((x) => x / length);
  }
  return v;
}

/** Column-major rotation matrix that turns +z onto the unit vector `a`, and the same turn as a quaternion. */
function turnZOnto(a) {
  let q = [-a[1], a[0], 0, 1 + a[2]];
  const length = Math.hypot(...q);
  q = q.map((x) => x / length);
  const [x, y, z, w] = q;
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
  return { q, m };
}
const transpose = (m) => [0, 1, 2, 3].flatMap((c) => [0, 1, 2, 3].map((r) => m[r * 4 + c]));

/** Work out vertex normals again from the triangles as they now are. Thinning a mesh leaves each kept vertex with
    the normal it had before, which can belong to a face that no longer exists (a door's folded edge, say), and
    the panel then shines in streaks. Corners sharper than about 40 degrees stay sharp. */
function recomputeNormals(primitive) {
  const position = primitive.getAttribute('POSITION'), indices = primitive.getIndices();
  if (!indices || !primitive.getAttribute('NORMAL')) return;
  const count = position.getCount();
  const own = new Float32Array(count * 3);   // area-weighted sum of the normals of each vertex's own triangles
  const p = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < indices.getCount(); t += 3) {
    const v = [indices.getScalar(t), indices.getScalar(t + 1), indices.getScalar(t + 2)];
    for (let k = 0; k < 3; k++) position.getElement(v[k], p[k]);
    const a = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], b = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    for (const i of v) for (let c = 0; c < 3; c++) own[i * 3 + c] += n[c];
  }
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const dirs = [];
  const groups = new Map();   // vertices at the same place (split there for texture seams or sharp edges)
  for (let i = 0; i < count; i++) {
    dirs.push(unit(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]));
    const key = position.getElement(i, p[0]).map((value) => Math.round(value * 1e5)).join(',');
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const normals = new Float32Array(count * 3);
  for (const group of groups.values()) {
    for (const i of group) {
      const sum = [0, 0, 0];
      for (const j of group) {
        if (dirs[i][0] * dirs[j][0] + dirs[i][1] * dirs[j][1] + dirs[i][2] * dirs[j][2] < 0.77) continue;
        for (let c = 0; c < 3; c++) sum[c] += own[j * 3 + c];
      }
      normals.set(unit(...sum), i * 3);
    }
  }
  primitive.getAttribute('NORMAL').setArray(normals);
}

const hasTexture = (material) => Boolean(material.getBaseColorTexture() || material.getNormalTexture() ||
  material.getMetallicRoughnessTexture() || material.getOcclusionTexture() || material.getEmissiveTexture());

/** Rebuild a downloaded model as named parts under the scene root. Each part is an empty node (the handle the
    game moves) holding one child node with the part's mesh, one primitive per material.
    `size` is the texture size being built: it picks the level of detail from `spec.detail`.
    Returns the triangle count. */
async function rebuildAsParts(doc, name, spec, size) {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const turn = FACE_FORWARD[spec.front];
  if (!turn) throw new Error(`${name}: unknown "front" ${spec.front}`);
  const place = multiply(scaling(spec.scale ?? 1), turn);

  // Put posed joints back (a rigged car saved with its front wheels turned, say) before anything is measured.
  for (const [nodeName, rotation] of Object.entries(spec.pose ?? {})) {
    const node = root.listNodes().find((n) => n.getName() === nodeName);
    if (!node) throw new Error(`${name}: no node "${nodeName}" to pose`);
    node.setRotation(rotation);
  }

  // Find which named source node each mesh hangs under.
  const sources = new Map();
  scene.traverse((node) => {
    if (!node.getMesh()) return;
    const key = sourceKey(node, name, spec);
    sources.set(key, [...(sources.get(key) ?? []), node]);
  });
  const claimed = [...spec.drop, ...Object.values(spec.parts).flatMap((p) => p.nodes)];
  for (const key of sources.keys()) {
    if (!matches(key, claimed)) throw new Error(`${name}: source node "${key}" is not listed under parts or drop`);
  }

  // Edit pictures that cannot ship as they are, or that the game needs in another form.
  for (const texture of root.listTextures()) {
    const fix = spec.textures?.[texture.getURI()];
    if (fix) texture.setImage(await fix(Buffer.from(texture.getImage()), sharp));
  }

  const palette = new Palette(doc);
  const trims = new Map();   // source material -> its look in the trim palette
  for (const material of root.listMaterials()) {
    const rule = spec.materials[material.getName()];
    if (typeof rule === 'string') material.setName(rule);
    if (rule && typeof rule === 'object' && rule.name) {
      // A material the game keeps, coloured per piece by `tints`: only its normal map stays.
      material.setName(rule.name).setBaseColorTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null)
        .setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(rule.rough ?? 1);
    } else if (rule && typeof rule === 'object') {
      const factor = material.getBaseColorFactor();
      trims.set(material, {
        key: material.getName(),
        color: rule.color ?? factor.slice(0, 3),
        rough: rule.rough ?? material.getRoughnessFactor(),
        metal: rule.metal ?? material.getMetallicFactor(),
      });
    }
    // The specular-colour add-on brings three more textures for a difference nobody would see on a car.
    material.getExtension('KHR_materials_specular')?.dispose();
    if (spec.clearcoat?.includes(material.getName())) {
      const coat = doc.createExtension(KHRMaterialsClearcoat).createClearcoat().setClearcoatFactor(1).setClearcoatRoughnessFactor(0.05);
      // The coat must follow the same normal map as the paint under it, or it shines off the raw polygons
      // (seen as silver streaks along panel edges whose shading the normal map corrects).
      if (material.getNormalTexture()) coat.setClearcoatNormalTexture(material.getNormalTexture());
      material.setExtension('KHR_materials_clearcoat', coat);
    }
  }
  root.listExtensionsUsed().find((e) => e.extensionName === 'KHR_materials_specular')?.dispose();

  const renamed = new Map();   // a part's own material, by name: made once and shared
  const keepsUv = new Set([palette.material]);
  /** The shared material called `materialName`: a copy of `from`, or a new plain one. */
  const own = (materialName, from) => {
    if (!renamed.has(materialName)) {
      const made = from ? from.clone().setName(materialName) : doc.createMaterial(materialName).setRoughnessFactor(0.6).setMetallicFactor(0);
      const look = spec.looks?.[materialName];
      if (look?.rough !== undefined) made.setRoughnessFactor(look.rough);
      if (look?.sheen) {
        made.setExtension('KHR_materials_sheen', doc.createExtension(KHRMaterialsSheen).createSheen()
          .setSheenColorFactor(look.sheen).setSheenRoughnessFactor(look.sheenRough ?? 0.8));
      }
      renamed.set(materialName, made);
    }
    return renamed.get(materialName);
  };
  /** Colour a primitive per vertex by the first `tints` rule matching its source node; may move it to another material. */
  const tint = (primitive, key) => {
    const rules = spec.tints?.[primitive.getMaterial().getName()];
    if (!rules) return;
    const [, color = [1, 1, 1], moveTo] = rules.find(([pattern]) => matches(key, [pattern])) ?? [];
    if (moveTo) primitive.setMaterial(own(moveTo, primitive.getMaterial()));
    const count = primitive.getAttribute('POSITION').getCount();
    const array = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) array.set(color, i * 3);
    primitive.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(array).setBuffer(root.listBuffers()[0]));
  };
  /** A lamp piece: its lens colour per vertex, and its lamp number in the alpha channel (number / LAMP_SCALE). */
  const lamp = (primitive, key, rules) => {
    const rule = rules.find(([pattern]) => matches(key, [pattern]));
    if (!rule) throw new Error(`${name}: lamp piece "${key}" has no lamp rule`);
    const [, color, id] = rule;
    primitive.setMaterial(own('lamps'));
    const count = primitive.getAttribute('POSITION').getCount();
    const array = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) array.set([...color, id / LAMP_SCALE], i * 4);
    primitive.setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(array).setBuffer(root.listBuffers()[0]));
  };
  const detail = spec.detail?.[size] ?? { error: 0.01, rules: [] };
  const built = [];
  let total = 0;
  for (const [partName, part] of Object.entries(spec.parts)) {
    // Bake every source mesh into the game's axes, then group the pieces by material.
    const byMaterial = new Map();
    const collect = (primitive) => {
      const material = primitive.getMaterial();
      // Only what every piece has, so pieces can be joined: tangents and extra sets are rebuilt or unused in the game.
      for (const semantic of primitive.listSemantics()) {
        const keep = semantic === 'POSITION' || semantic === 'NORMAL' || semantic === 'COLOR_0' ||
          (semantic === 'TEXCOORD_0' && (keepsUv.has(material) || hasTexture(material)));
        if (!keep) primitive.setAttribute(semantic, null);
      }
      byMaterial.set(material, [...(byMaterial.get(material) ?? []), primitive]);
    };
    for (const [key, nodes] of sources) {
      if (!matches(key, part.nodes)) continue;
      const [, ratio = 1, error = detail.error] = detail.rules.find(([pattern]) => pattern.test(key)) ?? [];
      for (const node of nodes) {
        const mesh = node.getMesh().clone();
        // Each mesh needs vertex data of its own before it is changed: clone() shares the buffers.
        for (const primitive of mesh.listPrimitives()) {
          for (const semantic of primitive.listSemantics()) primitive.setAttribute(semantic, primitive.getAttribute(semantic).clone());
          if (primitive.getIndices()) primitive.setIndices(primitive.getIndices().clone());
          if (ratio < 1) {
            weldPrimitive(primitive, {});
            // lockBorder: open edges stay put, or gaps open between panels.
            simplifyPrimitive(primitive, { simplifier: MeshoptSimplifier, ratio, error, lockBorder: true });
            recomputeNormals(primitive);
          }
        }
        transformMesh(mesh, multiply(place, node.getWorldMatrix()));
        for (const primitive of mesh.listPrimitives()) {
          if (triangles(primitive) === 0) continue;
          const material = primitive.getMaterial();
          const trim = trims.get(material);
          // Faces given a look of their own (a mirror's glass inside a painted shell, a screen in the dashboard).
          for (const rule of (spec.faces ?? []).filter((r) => matches(key, [r.nodes]))) {
            const split = splitFaces(doc, primitive, rule);
            if (split && rule.material) {
              // A face the game draws on (a mirror's glass): a material of its own, and texture coordinates laid flat
              // across it.
              planarUv(doc, split);
              split.setMaterial(own(rule.material));
              keepsUv.add(split.getMaterial());
              collect(split);
            } else if (split) {
              palette.apply(split, rule.name, rule.look);
              collect(split);
            }
          }
          if (triangles(primitive) === 0) continue;
          if (part.lamp) {
            lamp(primitive, key, part.lamp);
          } else if (part.material) {
            primitive.setMaterial(own(part.material, material).setBaseColorTexture(null));
          } else if (trim) {
            palette.apply(primitive, trim.key, trim);
          } else {
            tint(primitive, key);
          }
          collect(primitive);
        }
      }
    }
    // Pieces made here, such as a mirror housing the model lacks. Given in the game's axes and metres.
    for (const extra of (spec.add ?? []).filter((a) => a.part === partName)) {
      if (extra.quad) {
        // A panel the game paints at run time, with a material of its own.
        const primitive = quadPrimitive(doc, extra.quad).setMaterial(own(extra.material));
        keepsUv.add(primitive.getMaterial());
        collect(primitive);
        continue;
      }
      const primitive = boxPrimitive(doc, extra.box);
      palette.apply(primitive, extra.name, extra.look);
      collect(primitive);
    }
    if (byMaterial.size === 0) throw new Error(`${name}: part "${partName}" matched no source node`);
    const merged = doc.createMesh(partName);
    for (const primitives of byMaterial.values()) {
      const primitive = primitives.length === 1 ? primitives[0] : joinPrimitives(primitives);
      total += triangles(primitive);
      merged.addPrimitive(primitive);
    }
    const holder = doc.createNode(`${partName}_mesh`).setMesh(merged);
    const handle = doc.createNode(partName).addChild(holder);
    built.push({ handle, merged, pivot: part.pivot === true, axis: part.axis === true });
  }
  await palette.finish();

  // Replace the original scene graph with the parts.
  for (const child of scene.listChildren()) scene.removeChild(child);
  for (const { handle, merged, pivot, axis } of built) {
    scene.addChild(handle);
    if (!pivot) continue;
    const { min, max } = getBounds(handle);
    const centre = [0, 1, 2].map((i) => (min[i] + max[i]) / 2);
    transformMesh(merged, translation(-centre[0], -centre[1], -centre[2]));
    handle.setTranslation(centre);
    if (!axis) continue;
    // Turn the part so its own +z is the axle it spins about (pointing rearward, at the driver for a steering
    // wheel): the game then spins it with one angle about z.
    let a = thinAxis(merged.listPrimitives());
    if (a[2] < 0) a = a.map((x) => -x);
    const { q, m } = turnZOnto(a);
    transformMesh(merged, transpose(m));
    handle.setRotation(q);
  }
  return total;
}

/** Resize every texture to at most `size` pixels a side and compress it to KTX2 inside the document. */
async function compressTextures(doc, size, ktx) {
  doc.createExtension(KHRTextureBasisu).setRequired(true);
  let index = 0;
  for (const texture of doc.getRoot().listTextures()) {
    const slots = listTextureSlots(texture);
    const kind = slots.some((slot) => /baseColor|emissive/i.test(slot)) ? 'color' : slots.some((slot) => /normal/i.test(slot)) ? 'normal' : 'orm';
    const meta = await sharp(texture.getImage()).metadata();
    const side = Math.min(size, Math.max(meta.width, meta.height));
    const stem = join(tmpdir(), `rts-model-${process.pid}-${index++}`);
    // Small pictures (the trim palette) are exact cells of flat colour: resizing would only blur them.
    const picture = side === meta.width && side === meta.height ? sharp(texture.getImage())
      : sharp(texture.getImage()).resize(side, side, { kernel: 'lanczos3', fit: 'fill' });
    await picture.removeAlpha().toColourspace('srgb').png().toFile(`${stem}.png`);
    execFileSync(ktx, ['create', ...ENCODE[kind], '--generate-mipmap', `${stem}.png`, `${stem}.ktx2`], { stdio: ['ignore', 'ignore', 'inherit'] });
    texture.setImage(readFileSync(`${stem}.ktx2`)).setMimeType('image/ktx2');
    rmSync(`${stem}.png`);
    rmSync(`${stem}.ktx2`);
  }
}

const newerThanAll = (target, sources) => existsSync(target) && sources.every((s) => statSync(target).mtimeMs >= statSync(s).mtimeMs);

/** Build every model. Returns manifest entries: { name, file, bytes, generated?, size?, source? }.
    A downloaded model is rebuilt only when its source, these scripts or the config are newer than the output. */
export async function buildModels({ src, out, ktx, models, sizes, force, previous = [] }) {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  mkdirSync(join(out, 'models'), { recursive: true });
  const compress = () => [dedup({ keepUniqueNames: true }), weld(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' })];
  const entries = [];

  const cone = generatedCone();
  await cone.transform(...compress());
  await io.write(join(out, 'models/cone.glb'), cone);
  entries.push({ name: 'cone', file: 'models/cone.glb', bytes: statSync(join(out, 'models/cone.glb')).size, generated: true });
  console.log(`model    cone      ${(entries[0].bytes / 1e3).toFixed(1)} kB  (generated)`);

  const scripts = ['scripts/lib/models.mjs', 'scripts/lib/textures.mjs', 'scripts/assets.config.mjs'];
  for (const [name, spec] of Object.entries(models)) {
    if (spec.build === false) continue;   // kept in the config for a later milestone
    const source = join(src, spec.source);
    if (!existsSync(source)) throw new Error(`Missing ${source}. ASSETS.md says where to download it (it needs a login).`);
    for (const size of sizes) {
      const file = `models/${name}_${size}.glb`;
      const target = join(out, file);
      const known = previous.find((e) => e.file === file && e.source === spec.source && e.triangles);
      let triangleCount = known?.triangles;
      if (force || !known || !newerThanAll(target, [source, ...scripts])) {
        const doc = await io.read(source);
        triangleCount = await rebuildAsParts(doc, name, spec, size);
        await doc.transform(dedup({ keepUniqueNames: true }), prune({ keepAttributes: true }));   // drops the left-out parts' textures before any are compressed
        await compressTextures(doc, size, ktx);
        await doc.transform(...compress());
        await io.write(target, doc);
      }
      const bytes = statSync(target).size;
      console.log(`model    ${name.padEnd(9)} ${String(size).padStart(4)} px  ${(bytes / 1e6).toFixed(2)} MB  ${triangleCount} triangles`);
      entries.push({ name, size, file, bytes, triangles: triangleCount, source: spec.source });
    }
  }
  return entries;
}
