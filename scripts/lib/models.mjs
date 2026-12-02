// Models: every .glb / .gltf in assets-src/models is cleaned up and written as a Meshopt-compressed .glb.
// Until real models arrive (R2, R5) the pipeline is proven with one generated model, a traffic cone,
// which goes through exactly the same steps.

import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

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

/** Build every model. Returns manifest entries: { name, file, bytes, generated }. */
export async function buildModels({ src, out }) {
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, KHRTextureBasisu])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const dir = join(out, 'models');
  mkdirSync(dir, { recursive: true });

  const jobs = [{ name: 'cone', document: generatedCone(), generated: true }];
  const from = join(src, 'models');
  if (existsSync(from)) {
    for (const file of readdirSync(from).filter((f) => ['.glb', '.gltf'].includes(extname(f).toLowerCase()))) {
      jobs.push({ name: basename(file, extname(file)), document: await io.read(join(from, file)), generated: false });
    }
  }

  const entries = [];
  for (const { name, document, generated } of jobs) {
    await document.transform(dedup(), weld(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    const file = `models/${name}.glb`;
    await io.write(join(out, file), document);
    const bytes = statSync(join(out, file)).size;
    console.log(`model    ${name.padEnd(9)} ${(bytes / 1e3).toFixed(1)} kB${generated ? '  (generated)' : ''}`);
    entries.push({ name, file, bytes, generated });
  }
  return entries;
}
