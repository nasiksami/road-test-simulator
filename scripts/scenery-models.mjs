/* Writes src/world/sceneryModels.json: the footprint of every house model and the trunk and crown of every tree,
   read from the built model files (public/assets/models/houses.glb, trees.glb).
   The sim needs them to know where the buildings and tree trunks stand (they are solid), and it may not wait for,
   or depend on, the renderer loading the models. A test checks this file against the model files.
     node scripts/scenery-models.mjs        (also run by `npm run assets`) */
/* global URL */
import { readFileSync, writeFileSync } from 'node:fs';

const meshes = (file) => {
  const glb = readFileSync(new URL(`../public/assets/models/${file}`, import.meta.url));
  return JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')).meshes;
};
const houses = meshes('houses.glb').filter((m) => !m.extras.lodOf).map((m) => ({ name: m.name, ...m.extras }));
const trees = meshes('trees.glb').filter((m) => m.extras.level === 0 && m.extras.part === 'leaves').map((m) => m.extras);
writeFileSync(new URL('../src/world/sceneryModels.json', import.meta.url), `${JSON.stringify({ houses, trees }, null, 1)}\n`);
console.log(`sceneryModels.json: ${houses.length} house models, ${trees.length} trees`);
