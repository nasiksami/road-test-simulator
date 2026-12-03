// Prints what a downloaded model is made of: node tree, triangle counts, materials and sizes.
// Usage: node scripts/inspect-model.mjs assets-src/models/<folder>/scene.gltf [name filter]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';

const [file, filter = ''] = process.argv.slice(2);
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file);
const root = doc.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];
const tris = (p) => (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
const f = (v) => v.map((n) => n.toFixed(2)).join(', ');

let total = 0;
const walk = (node, depth) => {
  const mesh = node.getMesh();
  let line = `${'  '.repeat(depth)}${node.getName() || '(unnamed)'}`;
  if (mesh) {
    const { min, max } = getBounds(node);
    const parts = mesh.listPrimitives().map((p) => `${p.getMaterial()?.getName()}:${tris(p)}`);
    total += mesh.listPrimitives().reduce((n, p) => n + tris(p), 0);
    line += `  [${parts.join(' | ')}]  min(${f(min)}) max(${f(max)})`;
  }
  if (!filter || line.toLowerCase().includes(filter.toLowerCase())) console.log(line);
  for (const child of node.listChildren()) walk(child, depth + 1);
};
for (const child of scene.listChildren()) walk(child, 0);
const { min, max } = getBounds(scene);
console.log(`\ntriangles ${total}; bounds min(${f(min)}) max(${f(max)}); size ${f(max.map((v, i) => v - min[i]))}`);
console.log('\nmaterials:');
for (const m of root.listMaterials()) {
  console.log(`  ${m.getName()}  base(${f(m.getBaseColorFactor())}) alpha=${m.getAlphaMode()} rough=${m.getRoughnessFactor()} metal=${m.getMetallicFactor()}` +
    ` map=${m.getBaseColorTexture()?.getURI() ?? '-'} normal=${m.getNormalTexture()?.getURI() ?? '-'} emissive=${m.getEmissiveTexture()?.getURI() ?? '-'}`);
}
