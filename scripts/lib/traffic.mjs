// Traffic cars (R6 stage (b)): models/traffic.glb.
// Like the parked cars (parked.mjs), each source car is flattened into plain meshes in metres, front toward -z,
// centred on its footprint and standing on y = 0, with a colour (COLOR_0, linear) and a surface class (_MAT) per
// vertex and no materials or textures. Unlike them:
//   - the wheels are cut out and stored once per side, centred on their axle, so the game can spin and steer four
//     copies; the body's far level keeps its wheels baked in (at that distance nobody sees them turn);
//   - each lamp is its own surface class, so the game can light brake, tail, indicator, reverse and head lamps.
// Meshes: `<car>_body_<level>` (three levels) and `<car>_wheelL_<level>`, `<car>_wheelR_<level>` (two levels).
// The body's extras carry the car's size and its four wheel centres and radii (front left, front right, rear left,
// rear right; game frame, metres).

import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Document } from '@gltf-transform/core';
import { dedup, meshopt, prune, simplifyPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { FACE, apply, det3, hexLinear, newerThanAll, sampler, windsAgainst, repaintRule, checkRepaints, repaintColour } from './parked.mjs';

/** Surface classes stored in `_MAT`. Must match TRAFFIC_MAT in src/render/traffic.ts.
    tail* are tail and brake lamps; tailInd* also flash as the indicator on their side (cars with red rear signals). */
export const TRAFFIC_MAT = {
  paint: 0, glass: 1, trim: 2, metal: 3, lens: 4, head: 5, indL: 6, indR: 7, tailL: 8, tailR: 9, reverse: 10, tailIndL: 11, tailIndR: 12,
};
/** Rule classes that are lamps; the side (left = -x in the game's frame) is decided per triangle. */
const LAMPS = { head: () => 'head', reverse: () => 'reverse', blinker: (l) => (l ? 'indL' : 'indR'), brake: (l) => (l ? 'tailL' : 'tailR'), brakeInd: (l) => (l ? 'tailIndL' : 'tailIndR') };
const LAMP_CLASSES = new Set(['head', 'indL', 'indR', 'tailL', 'tailR', 'reverse', 'tailIndL', 'tailIndR']);
/** A lamp's glass cover takes the class of the nearest lamp part behind it, if one is this close (m). */
const GLASS_REACH = 0.2;

const emptyGroup = () => ({ positions: [], normals: [], colours: [], indices: [] });
const pushTri = (g, tri) => {
  const base = g.positions.length / 3;
  for (const v of tri) { g.positions.push(...v.p); g.normals.push(...v.n); g.colours.push(...v.c); }
  g.indices.push(base, base + 1, base + 2);
};
const centroid = (tri) => [0, 1, 2].map((a) => (tri[0].p[a] + tri[1].p[a] + tri[2].p[a]) / 3);

/** Every triangle of one car in the game's frame, with its rule class (lamp sides resolved, glass covers matched). */
async function gatherTriangles(doc, spec) {
  const face = FACE[spec.front];
  if (!face) throw new Error(`traffic car: unknown "front" ${spec.front}`);
  const tris = [];   // { cls, wheel, v: [{p, n, c}] }
  const textures = new Map();
  const unmatched = new Set();
  const used = new Set();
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
      used.add(rule);
      let [, cls, colour] = rule;
      if (cls === 'drop') continue;
      const wheel = cls.startsWith('wheel:');
      if (wheel) cls = cls.slice(6);
      const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0');
      const factor = material?.getBaseColorFactor() ?? [1, 1, 1, 1];
      const sample = colour || cls === 'paint' ? null : await sampler(doc, material?.getBaseColorTexture(), textures);
      const fixed = colour ? hexLinear(colour) : null;
      const vertex = (i) => {
        const p = apply(m, pos.getElement(i, []), 1), n = apply(m, nrm.getElement(i, []), 0);
        const len = Math.hypot(...n) || 1;
        const [px, pz] = face([p[0], p[2]]), [nx, nz] = face([n[0] / len, n[2] / len]);
        let c = fixed ?? (cls === 'paint' ? [1, 1, 1] : factor.slice(0, 3));
        if (sample && uv) { const t = sample(...uv.getElement(i, [])); c = [c[0] * t[0], c[1] * t[1], c[2] * t[2]]; }
        return { p: [px, p[1], pz], n: [nx, n[1] / len, nz], c, s: p };
      };
      const idx = prim.getIndices();
      const count = idx ? idx.getCount() : pos.getCount();
      for (let i = 0; i < count; i += 3) {
        const k = [0, 1, 2].map((j) => (idx ? idx.getScalar(i + j) : i + j));
        let v = k.map(vertex);
        const centre = [0, 1, 2].map((a) => (v[0].s[a] + v[1].s[a] + v[2].s[a]) / 3);
        const r = repaintRule(spec, label, centre, repainted);
        if (r) v = v.map((x) => ({ ...x, c: repaintColour(r) }));
        const w = flip ? [v[0], v[2], v[1]] : v;
        tris.push({ cls: r ? r.cls : cls, wheel, v: windsAgainst(w.map((x) => x.p), w.map((x) => x.n)) ? [w[0], w[2], w[1]] : w });
      }
    }
  }
  if (unmatched.size) throw new Error(`traffic car ${spec.source}: no rule for ${[...unmatched].join(', ')}`);
  for (const rule of spec.rules) if (!used.has(rule)) throw new Error(`traffic car ${spec.source}: rule ${rule[0]} matches nothing`);
  checkRepaints(spec, repainted, `traffic car ${spec.source}`);

  // Lamp sides, and front indicators cut from the outer ends of a head lamp where the car has no separate ones.
  for (const t of tris) {
    const lamp = LAMPS[t.cls];
    if (!lamp) continue;
    const c = centroid(t.v);
    t.cls = lamp(c[0] < 0);
    if (t.cls === 'head' && spec.headOuterIndicator && Math.abs(c[0]) > spec.headOuterIndicator) t.cls = c[0] < 0 ? 'indL' : 'indR';
  }
  // Glass covers over the lamps: the class of the nearest lamp part.
  const lamps = tris.filter((t) => LAMP_CLASSES.has(t.cls)).map((t) => ({ cls: t.cls, c: centroid(t.v) }));
  for (const t of tris) {
    if (t.cls !== 'lampGlass') continue;
    const c = centroid(t.v);
    let best = null, bestD = GLASS_REACH;
    for (const l of lamps) { const d = Math.hypot(l.c[0] - c[0], l.c[1] - c[1], l.c[2] - c[2]); if (d < bestD) { bestD = d; best = l.cls; } }
    t.cls = best ?? 'lens';
  }
  // Centre on the footprint and stand on the ground (wheels included).
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (const v of t.v) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], v.p[a]); hi[a] = Math.max(hi[a], v.p[a]); }
  const centre = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
  for (const t of tris) for (const v of t.v) v.p = v.p.map((x, a) => x - centre[a]);
  const size = { length: Number((hi[2] - lo[2]).toFixed(3)), width: Number((hi[0] - lo[0]).toFixed(3)), height: Number((hi[1] - lo[1]).toFixed(3)) };
  return { tris, size };
}

/** Split the wheel triangles into the four wheels by quadrant and find each one's axle centre and radius. */
function splitWheels(tris) {
  const quads = { FL: [], FR: [], RL: [], RR: [] };
  for (const t of tris) {
    if (!t.wheel) continue;
    const c = centroid(t.v);
    quads[`${c[2] < 0 ? 'F' : 'R'}${c[0] < 0 ? 'L' : 'R'}`].push(t);
  }
  const wheels = {};
  for (const [k, list] of Object.entries(quads)) {
    if (!list.length) throw new Error(`traffic car: no triangles for wheel ${k}`);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of list) for (const v of t.v) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], v.p[a]); hi[a] = Math.max(hi[a], v.p[a]); }
    const r = Number(((hi[1] - lo[1]) / 2).toFixed(3));
    wheels[k] = { list, centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2].map((x) => Number(x.toFixed(3))), r };
  }
  return wheels;
}

/** Group triangles by class, optionally moved by `offset` (subtracted). */
function grouped(tris, offset = [0, 0, 0]) {
  const groups = new Map();
  for (const t of tris) {
    const g = groups.get(t.cls) ?? emptyGroup();
    groups.set(t.cls, g);
    pushTri(g, t.v.map((v) => ({ p: v.p.map((x, a) => x - offset[a]), n: v.n, c: v.c })));
  }
  return groups;
}

/** One detail level: each class simplified on its own (so colours never bleed), then joined with its _MAT. */
function buildLevel(outDoc, accessor, groups, level) {
  const positions = [], normals = [], colours = [], mats = [], indices = [];
  for (const [cls, g] of groups) {
    const prim = outDoc.createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', new Float32Array(g.positions)))
      .setAttribute('NORMAL', accessor('VEC3', new Float32Array(g.normals)))
      .setAttribute('COLOR_0', accessor('VEC3', new Float32Array(g.colours)))
      .setIndices(accessor('SCALAR', new Uint32Array(g.indices)));
    weldPrimitive(prim, {});
    // Lamps stay whole: they are small, and a lamp simplified away would leave a hole where the light should be.
    const ratio = LAMP_CLASSES.has(cls) && !level.sloppy ? 1 : level.ratio;
    if (ratio < 1 && level.sloppy) {
      const idx = prim.getIndices().getArray(), pos = prim.getAttribute('POSITION').getArray();
      const target = Math.max(3, Math.floor((idx.length * ratio) / 3) * 3);
      const [kept] = MeshoptSimplifier.simplifySloppy(new Uint32Array(idx), new Float32Array(pos), 3, null, target, level.error);
      prim.getIndices().setArray(new Uint32Array(kept));
    } else if (ratio < 1) {
      simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error: level.error, lockBorder: false });
    }
    const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), col = prim.getAttribute('COLOR_0'), idx = prim.getIndices();
    const remap = new Map();
    for (let i = 0; i < idx.getCount(); i++) {
      const v = idx.getScalar(i);
      if (!remap.has(v)) {
        remap.set(v, positions.length / 3);
        positions.push(...pos.getElement(v, []));
        normals.push(...nrm.getElement(v, []));
        colours.push(...col.getElement(v, []));
        mats.push(TRAFFIC_MAT[cls]);
      }
      indices.push(remap.get(v));
    }
    prim.dispose();
  }
  return outDoc.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
    .setAttribute('COLOR_0', accessor('VEC3', new Float32Array(colours)))
    .setAttribute('_MAT', accessor('SCALAR', new Uint8Array(mats)))
    .setIndices(accessor('SCALAR', new Uint32Array(indices)));
}

async function buildTrafficModel({ src, out, io, pack }) {
  const outDoc = new Document();
  const buffer = outDoc.createBuffer();
  const scene = outDoc.createScene('traffic');
  const accessor = (type, array) => outDoc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const cars = [], report = [];
  const add = (name, prim, extras) => {
    scene.addChild(outDoc.createNode(name).setMesh(outDoc.createMesh(name).addPrimitive(prim).setExtras(extras)));
    return prim.getIndices().getCount() / 3;
  };
  for (const [id, spec] of Object.entries(pack.cars)) {
    const doc = await io.read(join(src, spec.source));
    const { tris, size } = await gatherTriangles(doc, spec);
    const wheels = splitWheels(tris);
    const wheelList = ['FL', 'FR', 'RL', 'RR'].map((k) => ({ x: wheels[k].centre[0], y: wheels[k].centre[1], z: wheels[k].centre[2], r: wheels[k].r }));
    const missing = Object.keys(LAMPS_REQUIRED).filter((cls) => !LAMPS_REQUIRED[cls].some((c) => tris.some((t) => t.cls === c)));
    if (missing.length) throw new Error(`traffic car ${id}: no ${missing.join(', ')} lamp`);
    cars.push({ id, ...size, wheels: wheelList });
    const body = tris.filter((t) => !t.wheel);
    const counts = [];
    for (const [li, level] of pack.levels.entries()) {
      // The far level keeps the wheels in place: from that far away a turning wheel cannot be seen.
      const groups = grouped(li === pack.levels.length - 1 ? tris : body);
      counts.push(add(`${id}_body_${li}`, buildLevel(outDoc, accessor, groups, level), { car: id, part: 'body', level: li, levels: pack.levels.length, ...size, wheels: wheelList }));
    }
    const wheelCounts = [];
    for (const [side, key] of [['wheelL', 'FL'], ['wheelR', 'FR']]) {
      for (const [li, level] of pack.wheelLevels.entries()) {
        const n = add(`${id}_${side}_${li}`, buildLevel(outDoc, accessor, grouped(wheels[key].list, wheels[key].centre), level), { car: id, part: side, level: li, levels: pack.wheelLevels.length });
        if (side === 'wheelL') wheelCounts.push(n);
      }
    }
    const lampSet = [...new Set(tris.map((t) => t.cls).filter((c) => LAMP_CLASSES.has(c)))].sort().join(' ');
    report.push(`${id} ${size.length} x ${size.width} m, lamps ${lampSet}, body ${counts.join(' / ')}, wheel ${wheelCounts.join(' / ')} triangles`);
  }
  await outDoc.transform(dedup(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  mkdirSync(dirname(join(out, pack.output)), { recursive: true });
  await io.write(join(out, pack.output), outDoc);
  return { cars, report };
}

/** Every traffic car must be able to show these (any one of the listed classes counts). A reverse lamp is optional:
    the station wagon has none. */
const LAMPS_REQUIRED = { head: ['head'], left: ['indL', 'tailIndL'], right: ['indR', 'tailIndR'], brakeLeft: ['tailL', 'tailIndL'], brakeRight: ['tailR', 'tailIndR'] };

/** Build the traffic-car model. Returns the manifest model entry (with each car's size and wheels). */
export async function buildTraffic({ src, out, io, pack, force, previous }) {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const sources = Object.values(pack.cars).map((c) => join(src, c.source));
  for (const s of sources) if (!existsSync(s)) throw new Error(`Missing ${s}. ASSETS.md says where to download it (it needs a login).`);
  const target = join(out, pack.output);
  let cars = previous?.cars;
  if (force || !cars || !newerThanAll(target, [...sources, 'scripts/lib/traffic.mjs', 'scripts/lib/parked.mjs', 'scripts/assets.config.mjs'])) {
    const built = await buildTrafficModel({ src, out, io, pack });
    cars = built.cars;
    console.log(`model    traffic   ${(statSync(target).size / 1e6).toFixed(2)} MB  ${built.report.join('; ')}`);
  }
  return { name: 'traffic', file: pack.output, bytes: statSync(target).size, cars };
}
