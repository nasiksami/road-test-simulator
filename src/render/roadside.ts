import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Barrier } from '../world/boundary';
import { NAME_SIGN, type NameSign } from '../world/streetNames';

/* The real map's street-name signs and road-closed barriers (map polish pack A1), all in one mesh with one
   material: one draw call a pass for every one of them on the map.

   The lettering is drawn here, once, onto a canvas that becomes the mesh's texture: the names come from the map
   data, so there is no picture file to make or download. Blades are white on blue, as Saskatoon's are, with no
   crest or logo. A barrier is a row of striped barricades across the road with a "ROAD CLOSED" plate over it. */

type Cell = [u0: number, v0: number, u1: number, v1: number];

const CELL_W = 512, CELL_H = 112, COLUMNS = 2, INSET = 3;
const CLOSED = 'ROAD CLOSED';
const C = (hex: string): THREE.Color => new THREE.Color(hex);
const POST = C(NAME_SIGN.post), BACK = C('#8d949a'), ORANGE = C('#ef6a1a'), WHITE = C('#f1f1ec'), LEG = C('#d9dadb');

/** The lettering for every name, and where each sits on the texture. */
function drawAtlas(names: string[]): { texture: THREE.CanvasTexture; cells: Map<string, Cell> } {
  // Cell 0 is plain white (posts and boards take their colour from the vertices), the next two rows are the
  // road-closed plate, then one cell per name.
  const rows = Math.ceil((names.length + 1) / COLUMNS) + 2;
  let height = 256;
  while (height < rows * CELL_H) height *= 2;
  const canvas = document.createElement('canvas');
  canvas.width = CELL_W * COLUMNS;
  canvas.height = height;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  const cells = new Map<string, Cell>();
  const cell = (x: number, y: number, w: number, h: number): Cell => [(x + INSET) / canvas.width, 1 - (y + INSET) / canvas.height, (x + w - INSET) / canvas.width, 1 - (y + h - INSET) / canvas.height];
  cells.set('white', cell(0, 0, CELL_W, CELL_H));
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const fit = (text: string, w: number, size: number): void => {
    for (let s = size; s > 20; s -= 2) { g.font = `700 ${s}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`; if (g.measureText(text).width <= w) break; }
  };
  names.forEach((name, i) => {
    const k = i + 1, x = (k % COLUMNS) * CELL_W, y = Math.floor(k / COLUMNS) * CELL_H;
    g.fillStyle = NAME_SIGN.blade;
    g.fillRect(x, y, CELL_W, CELL_H);
    g.strokeStyle = NAME_SIGN.text;
    g.lineWidth = 4;
    g.strokeRect(x + 9, y + 9, CELL_W - 18, CELL_H - 18);
    g.fillStyle = NAME_SIGN.text;
    fit(name, CELL_W - 56, 78);
    g.fillText(name, x + CELL_W / 2, y + CELL_H / 2 + 3);
    cells.set(name, cell(x, y, CELL_W, CELL_H));
  });
  // The plate: black on white with a black edge, two cells high.
  const py = (rows - 2) * CELL_H, pw = CELL_W, ph = CELL_H * 2;
  g.fillStyle = '#ffffff';
  g.fillRect(0, py, pw, ph);
  g.strokeStyle = '#111111';
  g.lineWidth = 10;
  g.strokeRect(12, py + 12, pw - 24, ph - 24);
  g.fillStyle = '#111111';
  g.font = '800 84px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  g.fillText('ROAD', pw / 2, py + ph * 0.3 + 4);
  g.fillText('CLOSED', pw / 2, py + ph * 0.7 + 2);
  cells.set(CLOSED, cell(0, py, pw, ph));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { texture, cells };
}

/** A flat upright plate, w by h, standing on y = 0 and facing +z: its face on `cell`, and its back either the same
    lettering (readable from behind) or plain `back`. */
function plate(w: number, h: number, cell: Cell, white: Cell, back: THREE.Color | null): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const corners: Array<[number, number]> = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]];
  const [u0, v0, u1, v1] = cell, wu = (white[0] + white[2]) / 2, wv = (white[1] + white[3]) / 2;
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (const [x, y] of corners) {
      pos.push(x, y, side * 0.008);
      nrm.push(0, 0, side);
      if (side > 0 || !back) {
        const s = side > 0 ? x : -x;
        uv.push(u0 + (s / w + 0.5) * (u1 - u0), v1 + (y / h) * (v0 - v1));
        col.push(1, 1, 1);
      } else {
        uv.push(wu, wv);
        col.push(back.r, back.g, back.b);
      }
    }
    if (side > 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** A box or cylinder in one colour, its texture coordinates on the white cell. */
function solid(g: THREE.BufferGeometry, colour: THREE.Color, white: Cell): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  const uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    uv[i * 2] = (white[0] + white[2]) / 2; uv[i * 2 + 1] = (white[1] + white[3]) / 2;
    col[i * 3] = colour.r; col[i * 3 + 1] = colour.g; col[i * 3 + 2] = colour.b;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const UNIT = 2.4;
const BOARDS = [0.55, 1.0, 1.45], BOARD_H = 0.2, STRIPES = 8;

/** One barricade, `w` wide, centred on x, facing +z: two legs on feet and three boards in orange and white. */
function barricade(w: number, white: Cell): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const at = (g: THREE.BufferGeometry, x: number, y: number, z: number): THREE.BufferGeometry => g.translate(x, y, z);
  for (const side of [-1, 1]) {
    const x = side * (w / 2 - 0.25);
    parts.push(solid(at(new THREE.BoxGeometry(0.07, 1.6, 0.07), x, 0.8, 0), LEG, white));
    parts.push(solid(at(new THREE.BoxGeometry(0.09, 0.07, 1.1), x, 0.035, 0), LEG, white));
  }
  BOARDS.forEach((y, row) => {
    const sw = w / STRIPES;
    for (let k = 0; k < STRIPES; k++) parts.push(solid(at(new THREE.BoxGeometry(sw, BOARD_H, 0.03), -w / 2 + sw * (k + 0.5), y, 0.05), (k + row) % 2 ? WHITE : ORANGE, white));
  });
  return parts;
}

/** Turn about y so a piece built facing +z faces bearing `facing` (0 = north, clockwise), and put it at (x, y, z). */
function placed(x: number, y: number, z: number, facing: number): THREE.Matrix4 {
  return new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY(Math.PI - facing));
}

export class Roadside {
  readonly group = new THREE.Group();
  readonly counts: { nameSigns: number; barriers: number; triangles: number };

  /** `ground`: height of the boulevards the name signs stand on; barriers stand on the road, at 0. */
  constructor(nameSigns: readonly NameSign[], barriers: readonly Barrier[], ground: number) {
    const names = [...new Set(nameSigns.flatMap((s) => s.blades.map((b) => b.name)))].sort();
    const { texture, cells } = drawAtlas(names);
    const white = cells.get('white')!;
    const parts: THREE.BufferGeometry[] = [];
    const S = NAME_SIGN;
    for (const sign of nameSigns) {
      const top = S.height + sign.blades.length * (S.bladeHeight + S.gap);
      parts.push(solid(new THREE.CylinderGeometry(0.04, 0.04, top, 8).translate(0, top / 2, 0), POST, white).applyMatrix4(new THREE.Matrix4().makeTranslation(sign.x, ground, sign.z)));
      sign.blades.forEach((b, i) => {
        // A blade runs along the street it names: its length (local x) turned onto that bearing.
        const m = new THREE.Matrix4().makeTranslation(sign.x, ground + S.height + i * (S.bladeHeight + S.gap), sign.z).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2 - b.along));
        parts.push(plate(S.bladeLength, S.bladeHeight, cells.get(b.name)!, white, null).applyMatrix4(m));
      });
    }
    for (const b of barriers) {
      const n = Math.max(1, Math.round(b.width / UNIT)), w = b.width / n;
      for (let k = 0; k < n; k++) {
        const m = placed(b.x, 0, b.z, b.facing).multiply(new THREE.Matrix4().makeTranslation(-b.width / 2 + w * (k + 0.5), 0, 0));
        for (const g of barricade(w - 0.12, white)) parts.push(g.applyMatrix4(m));
      }
      // The plate over the middle, on two posts of its own just behind the boards.
      const m = placed(b.x, 0, b.z, b.facing);
      for (const x of [-0.45, 0.45]) parts.push(solid(new THREE.BoxGeometry(0.06, 2.45, 0.06).translate(x, 1.225, -0.06), LEG, white).applyMatrix4(m));
      parts.push(plate(1.3, 0.75, cells.get(CLOSED)!, white, BACK).translate(0, 1.72, 0).applyMatrix4(m));
    }
    const material = new THREE.MeshStandardMaterial({ map: texture, vertexColors: true, roughness: 0.55, metalness: 0 });
    let triangles = 0;
    if (parts.length) {
      const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
      for (const p of parts) p.dispose();
      if (!merged) throw new Error('roadside: could not merge');
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = 'roadside';
      triangles = merged.getAttribute('position').count / 3;
      this.group.add(mesh);
    }
    this.counts = { nameSigns: nameSigns.length, barriers: barriers.length, triangles };
  }
}
