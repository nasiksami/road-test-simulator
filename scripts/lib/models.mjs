// Models, written as Meshopt-compressed .glb files.
// - A traffic cone generated here, which proved the pipeline before real models arrived.
// - Downloaded models listed under MODELS in assets.config.mjs. Each is rebuilt into a flat list of named parts
//   (body, wheel_fl, steering_wheel, ...) facing the game's way, with its textures resized and compressed to KTX2
//   inside the file. One file is written per texture size, so each quality preset downloads only its own.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, getBounds, joinPrimitives, listTextureSlots, meshopt, prune, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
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
/** Turns about the vertical that bring a model's nose to -z (the game's "ahead" for a heading of 0). */
const FACE_FORWARD = {
  '-z': translation(0, 0, 0),
  '+z': [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1],
  '+x': [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1],
  '-x': [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1],
};

/** Rebuild a downloaded model as named parts under the scene root. Each part is an empty node (the handle the
    game moves) holding one child node with the part's mesh, one primitive per material. */
function rebuildAsParts(doc, name, spec) {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const turn = FACE_FORWARD[spec.front];
  if (!turn) throw new Error(`${name}: unknown "front" ${spec.front}`);

  // Find which named source node each mesh hangs under.
  const sources = new Map();
  scene.traverse((node) => {
    if (!node.getMesh()) return;
    // The outermost prefixed node is the part; the mesh node under it repeats the prefix with the material name added.
    let owner = null;
    for (let n = node; n; n = n.getParentNode()) if (n.getName().startsWith(spec.prefix)) owner = n;
    if (!owner) throw new Error(`${name}: mesh "${node.getName()}" is not under a "${spec.prefix}" node`);
    const key = owner.getName().slice(spec.prefix.length);
    sources.set(key, [...(sources.get(key) ?? []), node]);
  });
  const wanted = new Set([...spec.drop, ...Object.values(spec.parts).flatMap((p) => p.nodes)]);
  for (const key of sources.keys()) {
    if (!wanted.has(key)) throw new Error(`${name}: source node "${key}" is not listed under parts or drop`);
  }

  for (const material of root.listMaterials()) {
    const renamed = spec.materials[material.getName()];
    if (renamed) material.setName(renamed);
    // The specular-colour add-on brings three more textures for a difference nobody would see on this car.
    material.getExtension('KHR_materials_specular')?.dispose();
  }
  root.listExtensionsUsed().find((e) => e.extensionName === 'KHR_materials_specular')?.dispose();

  const built = [];
  for (const [partName, part] of Object.entries(spec.parts)) {
    // Bake every source mesh into the game's axes, then group the pieces by material.
    const byMaterial = new Map();
    for (const key of part.nodes) {
      const nodes = sources.get(key);
      if (!nodes) throw new Error(`${name}: no source node "${key}" for part "${partName}"`);
      for (const node of nodes) {
        const mesh = node.getMesh().clone();
        // Each mesh needs vertex data of its own before it is moved: clone() shares the buffers.
        for (const primitive of mesh.listPrimitives()) {
          for (const semantic of primitive.listSemantics()) primitive.setAttribute(semantic, primitive.getAttribute(semantic).clone());
          if (primitive.getIndices()) primitive.setIndices(primitive.getIndices().clone());
        }
        transformMesh(mesh, multiply(turn, node.getWorldMatrix()));
        for (const primitive of mesh.listPrimitives()) {
          let material = primitive.getMaterial();
          if (part.material) {
            material = root.listMaterials().find((m) => m.getName() === part.material) ??
              material.clone().setName(part.material).setBaseColorTexture(null);
            primitive.setMaterial(material);
          }
          byMaterial.set(material, [...(byMaterial.get(material) ?? []), primitive]);
        }
      }
    }
    const merged = doc.createMesh(partName);
    for (const primitives of byMaterial.values()) {
      merged.addPrimitive(primitives.length === 1 ? primitives[0] : joinPrimitives(primitives));
    }
    const holder = doc.createNode(`${partName}_mesh`).setMesh(merged);
    const handle = doc.createNode(partName).addChild(holder);
    built.push({ handle, merged, pivot: part.pivot === true });
  }

  // Replace the original scene graph with the parts.
  for (const child of scene.listChildren()) scene.removeChild(child);
  for (const { handle, merged, pivot } of built) {
    scene.addChild(handle);
    if (!pivot) continue;
    const { min, max } = getBounds(handle);
    const centre = [0, 1, 2].map((i) => (min[i] + max[i]) / 2);
    transformMesh(merged, translation(-centre[0], -centre[1], -centre[2]));
    handle.setTranslation(centre);
  }
}

/** Resize every texture to at most `size` pixels a side and compress it to KTX2 inside the document. */
async function compressTextures(doc, size, ktx) {
  doc.createExtension(KHRTextureBasisu).setRequired(true);
  let index = 0;
  for (const texture of doc.getRoot().listTextures()) {
    const slots = listTextureSlots(texture);
    const kind = slots.some((slot) => /baseColor|emissive/i.test(slot)) ? 'color' : 'orm';
    const meta = await sharp(texture.getImage()).metadata();
    const side = Math.min(size, Math.max(meta.width, meta.height));
    const stem = join(tmpdir(), `rts-model-${process.pid}-${index++}`);
    await sharp(texture.getImage()).resize(side, side, { kernel: 'lanczos3', fit: 'fill' }).removeAlpha().toColourspace('srgb')
      .png().toFile(`${stem}.png`);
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
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  mkdirSync(join(out, 'models'), { recursive: true });
  const compress = () => [dedup(), weld(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' })];
  const entries = [];

  const cone = generatedCone();
  await cone.transform(...compress());
  await io.write(join(out, 'models/cone.glb'), cone);
  entries.push({ name: 'cone', file: 'models/cone.glb', bytes: statSync(join(out, 'models/cone.glb')).size, generated: true });
  console.log(`model    cone      ${(entries[0].bytes / 1e3).toFixed(1)} kB  (generated)`);

  const scripts = ['scripts/lib/models.mjs', 'scripts/lib/textures.mjs', 'scripts/assets.config.mjs'];
  for (const [name, spec] of Object.entries(models)) {
    const source = join(src, spec.source);
    if (!existsSync(source)) throw new Error(`Missing ${source}. ASSETS.md says where to download it (it needs a login).`);
    for (const size of sizes) {
      const file = `models/${name}_${size}.glb`;
      const target = join(out, file);
      const known = previous.some((e) => e.file === file && e.source === spec.source);
      if (force || !known || !newerThanAll(target, [source, ...scripts])) {
        const doc = await io.read(source);
        rebuildAsParts(doc, name, spec);
        await doc.transform(dedup(), prune());   // drops the left-out parts' textures before any are compressed
        await compressTextures(doc, size, ktx);
        await doc.transform(...compress());
        await io.write(target, doc);
      }
      const bytes = statSync(target).size;
      console.log(`model    ${name.padEnd(9)} ${String(size).padStart(4)} px  ${(bytes / 1e6).toFixed(2)} MB`);
      entries.push({ name, size, file, bytes, source: spec.source });
    }
  }
  return entries;
}
