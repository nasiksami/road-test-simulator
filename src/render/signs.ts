import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { signFacing } from '../world/sight';
import type { Grid, World, WorldSign } from '../world/types';
import type { Assets, Manifest } from './assets';

/* Road signs (R5 stage (d)): every sign face, its grey back, its square galvanised post and the street name blades,
   merged into one mesh with one material over the sign atlas (`npm run assets` draws the faces). One draw call per
   pass for all the signs in the world.

   Mounting follows common Canadian urban practice: the bottom of the sign 2.1 m above the boulevard, the face just in
   front of a 64 mm square post, the post 1.4 m behind the curb (from the world data). A school sign sits over its
   tab; the stop signs at the corner carry the two street name blades crossed on top of the post, each blade parallel
   to the street it names. No-parking plates face the road, parallel to the curb, so their arrows point along it. */

type Cells = Manifest['signs']['cells'];
type Cell = Cells[string];

const SIGN_BOTTOM = 2.1;         // m above the ground to the bottom of the sign (or of the tab under it)
const POST = 0.064;              // m: square post
const FACE_OFFSET = POST / 2 + 0.012;
const TAB_GAP = 0.04;            // m between a sign and the tab under it
const TAB = { width: 0.6, height: 0.45 };
const BLADE = { length: 0.9, height: 0.15, gap: 0.05, above: 0.06 };
const POST_COLOUR = '#a5aaae';
const BACK_COLOUR = '#8d949a';

type Shape = 'octagon' | 'rect' | 'pentagon' | 'diamond';
const SHAPE: Record<WorldSign['kind'], Shape> = { stop: 'octagon', max50: 'rect', school: 'pentagon', playground: 'diamond', noParking: 'rect' };

/** Outline of a sign face, counter-clockwise seen from the front, x across from the centre, y up from the bottom. */
function outline(shape: Shape, w: number, h: number): Array<[number, number]> {
  const hw = w / 2;
  switch (shape) {
    case 'rect': return [[-hw, 0], [hw, 0], [hw, h], [-hw, h]];
    case 'pentagon': return [[-hw, 0], [hw, 0], [hw, h * 0.6], [0, h], [-hw, h * 0.6]];
    case 'diamond': return [[0, 0], [hw, h / 2], [0, h], [-hw, h / 2]];
    case 'octagon': {
      const e = hw * Math.tan(Math.PI / 8), c = h / 2;
      return [[-e, 0], [e, 0], [hw, c - e], [hw, c + e], [e, h], [-e, h], [-hw, c + e], [-hw, c - e]];
    }
  }
}

const linear = (hex: string): THREE.Color => new THREE.Color(hex);

/** A flat convex plate: the face mapped onto its atlas cell, and its back (grey, the atlas' white cell). */
function plate(points: Array<[number, number]>, w: number, h: number, cell: Cell, white: Cell, matrix: THREE.Matrix4, backColour: THREE.Color | null, mirrorBack = false): THREE.BufferGeometry {
  const n = points.length;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const [u0, v0, u1, v1] = cell;
  const wc = [(white[0] + white[2]) / 2, (white[1] + white[3]) / 2];
  for (const side of backColour ? [1, -1] : [1]) {
    const base = pos.length / 3;
    for (const [x, y] of points) {
      pos.push(x, y, side * 0.0015);
      nrm.push(0, 0, side);
      if (side > 0 || mirrorBack) {
        // The back of a street blade carries the name too, readable from behind: mirrored across.
        const s = side > 0 ? x : -x;
        uv.push(u0 + (s / w + 0.5) * (u1 - u0), v0 + (1 - y / h) * (v1 - v0));
        col.push(1, 1, 1);
      } else {
        uv.push(wc[0]!, wc[1]!);
        col.push(backColour!.r, backColour!.g, backColour!.b);
      }
    }
    for (let i = 1; i < n - 1; i++) {
      if (side > 0) idx.push(base, base + i, base + i + 1);
      else idx.push(base, base + i + 1, base + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g.applyMatrix4(matrix);
}

/** A box (posts), coloured, its texture coordinates all on the atlas' white cell. */
function box(w: number, h: number, d: number, matrix: THREE.Matrix4, colour: THREE.Color, white: Cell): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const count = g.getAttribute('position').count;
  const uv = new Float32Array(count * 2), col = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    uv[i * 2] = (white[0] + white[2]) / 2; uv[i * 2 + 1] = (white[1] + white[3]) / 2;
    col[i * 3] = colour.r; col[i * 3 + 1] = colour.g; col[i * 3 + 2] = colour.b;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.applyMatrix4(matrix);
}

/** Bearing the sign's face looks toward (radians about y, 0 = the face looks south, +z). */
function faceAngle(sign: WorldSign, world: World): number {
  if (sign.kind === 'noParking') {
    // Parallel to the curb, facing the road it stands beside.
    return Math.abs(sign.x) < Math.abs(sign.z) || Math.abs(sign.x) < world.road.halfWidth + 4
      ? (sign.x < 0 ? Math.PI / 2 : -Math.PI / 2)
      : (sign.z < 0 ? 0 : Math.PI);
  }
  // Rotating about y by a turns the face from +z (south) to (sin a, cos a).
  return { south: 0, north: Math.PI, east: Math.PI / 2, west: -Math.PI / 2 }[signFacing(sign)];
}

/** The geometry of every sign in the world, merged. */
export function signGeometry(world: Grid, cells: Cells): THREE.BufferGeometry {
  const white = cells.white;
  if (!white) throw new Error('Sign atlas has no white cell');
  const cell = (key: string): Cell => {
    const c = cells[key];
    if (!c) throw new Error(`Sign atlas has no "${key}" face. Run "npm run assets".`);
    return c;
  };
  const ground = world.road.grassHeight;
  const back = linear(BACK_COLOUR), post = linear(POST_COLOUR);
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4(), turn = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0);
  // Each intersection's own signs, moved into place, with its own street's name on the blades.
  const town = world.intersections.flatMap((g) => g.signs.map((s) => ({ sign: { ...s, z: s.z + g.z }, local: s, ew: g.street })));
  for (const { sign, local, ew } of town) {
    const base = new THREE.Matrix4().makeTranslation(sign.x, ground, sign.z).multiply(turn.makeRotationAxis(up, faceAngle(local, world)));
    const w = sign.width, h = sign.height;
    let bottom = SIGN_BOTTOM;
    const key = sign.kind === 'max50' ? 'max' : sign.kind === 'noParking' ? `noParking-${sign.arrow ?? 'both'}` : sign.kind;
    if (sign.kind === 'school') {
      parts.push(plate(outline('rect', TAB.width, TAB.height), TAB.width, TAB.height, cell('schoolTab'), white, m.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, bottom, FACE_OFFSET)), back));
      bottom += TAB.height + TAB_GAP;
    }
    parts.push(plate(outline(SHAPE[sign.kind], w, h), w, h, cell(key), white, m.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, bottom, FACE_OFFSET)), back));
    let top = bottom + h;
    if (sign.blades) {
      // Two blades crossed on the post top: the lower one parallel to the north-south street (facing east and west),
      // the upper one parallel to the east-west street. Each is centred on the post.
      const b1 = top + BLADE.above, b2 = b1 + BLADE.height + BLADE.gap;
      const blade = (name: string, y: number, angle: number): THREE.BufferGeometry => plate(
        outline('rect', BLADE.length, BLADE.height), BLADE.length, BLADE.height, cell(`blade:${name}`), white,
        new THREE.Matrix4().makeTranslation(sign.x, ground + y, sign.z).multiply(new THREE.Matrix4().makeRotationAxis(up, angle)), back, true);
      parts.push(blade(world.streets.ns, b1, Math.PI / 2), blade(ew, b2, 0));
      top = b2 + BLADE.height;
    }
    const postTop = top + (sign.blades ? 0.02 : -0.05);
    parts.push(box(POST, postTop, POST, m.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, postTop / 2, 0)), post, white));
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Could not merge the sign geometry');
  return merged;
}

export class Signs {
  readonly group = new THREE.Group();
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 });
  private sizeIndex = -1;

  constructor(private readonly world: Grid) {}

  /** Build the signs from the atlas layout in the manifest and fetch the atlas for a texture size index. */
  async load(assets: Assets, sizeIndex: number, onProgress?: (fraction: number) => void): Promise<void> {
    const mesh = new THREE.Mesh(signGeometry(this.world, assets.signCells), this.material);
    mesh.name = 'signs';
    this.group.add(mesh);
    await this.loadTextures(assets, sizeIndex, onProgress);
  }

  /** Swap the atlas for another size. The newest request wins. */
  async loadTextures(assets: Assets, sizeIndex: number, onProgress?: (fraction: number) => void): Promise<void> {
    if (sizeIndex === this.sizeIndex) return;
    this.sizeIndex = sizeIndex;
    const texture = await assets.signAtlas(sizeIndex, onProgress);
    if (sizeIndex !== this.sizeIndex) { texture.dispose(); return; }
    const old = this.material.map;
    this.material.map = texture;
    this.material.needsUpdate = true;
    old?.dispose();
  }
}
