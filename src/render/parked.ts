import * as THREE from 'three';
import type { QualityTuning, RenderTuning } from '../config/tuning';
import { townParkedCars, type ParkedCar } from '../world/parking';
import type { Grid } from '../world/types';
import type { Assets } from './assets';
import { BatchCuller, PASS_MAIN, PASS_SHADOW, PASS_SHADOWS } from './batchCull';

/* Parked cars (R5 stage (d)): the Kiri '86 and the station wagon from models/parked.glb, each at three detail
   levels, all in one BatchedMesh (one draw call per pass). Where they stand is the same list the simulation makes
   solid (src/world/parking.ts), so what you see is what you can hit.

   Every vertex says which surface it is (_mat, see MAT): paint takes the car's own colour (its instance colour),
   the rest keep their vertex colour and get their own roughness and shine. The glass is opaque and dark, which hides
   the cabin the build left out. */

/** Surface classes in `_mat`. Must match MAT_IDS in scripts/lib/parked.mjs. */
const MAT = { paint: 0, glass: 1, trim: 2, metal: 3, lens: 4 } as const;

const VERTEX_DECLARE = /* glsl */ `
attribute float _mat;
varying float vParkedMat;
`;
// Only paint takes the instance colour; everything else keeps the colour the build baked in.
const VERTEX_COLOUR = /* glsl */ `
vParkedMat = _mat;
if ( _mat > 0.5 ) vColor.xyz = color.xyz;
#ifdef USE_COLOR_ALPHA
vColor.a = 1.0;
#endif
`;
const FRAGMENT_DECLARE = /* glsl */ `
uniform vec2 parkedLook;    // paint roughness, glass reflection (metalness)
varying float vParkedMat;
`;
const FRAGMENT_ROUGHNESS = /* glsl */ `
{
  int pm = int( vParkedMat + 0.5 );
  roughnessFactor = pm == ${MAT.paint} ? parkedLook.x : pm == ${MAT.glass} ? 0.06 : pm == ${MAT.metal} ? 0.28 : pm == ${MAT.lens} ? 0.18 : 0.78;
}
`;
const FRAGMENT_METALNESS = /* glsl */ `
{
  int pm = int( vParkedMat + 0.5 );
  metalnessFactor = pm == ${MAT.glass} ? parkedLook.y : pm == ${MAT.metal} ? 1.0 : 0.0;
}
`;

/** The source cars have open gaps (round the grille, the lower corners of the bumpers, above a wheel arch) and no
    inside. Drawn one-sided you see straight through them, to the far wheel or the house behind. Drawn two-sided with
    the inside dark and dull, a gap reads as the inside of a car.
    Glass and lamp lenses are the exception: some lamp covers face inward, so drawn from behind they would black out
    the lamp under them. Seen from behind they are not drawn at all, as before.
    `matVarying`: the varying that carries the surface class. In both cars' tables glass is 1 and every class from 4
    up is a lens or a lamp. */
export function patchCarInside(fragmentShader: string, matVarying: string): string {
  return fragmentShader
    .replace('#include <color_fragment>', /* glsl */ `
#include <color_fragment>
if ( !gl_FrontFacing ) {
  int insideMat = int( ${matVarying} + 0.5 );
  if ( insideMat == 1 || insideMat >= 4 ) discard;
  diffuseColor.rgb *= 0.06;
}
`)
    .replace('#include <lights_physical_fragment>', /* glsl */ `
if ( !gl_FrontFacing ) { metalnessFactor = 0.0; roughnessFactor = 1.0; }
#include <lights_physical_fragment>
`);
}

interface Level { geometry: number }

export class Parked {
  readonly group = new THREE.Group();
  readonly cars: ParkedCar[];
  private readonly material: THREE.MeshStandardMaterial;
  private readonly uniforms = { parkedLook: { value: new THREE.Vector2(0.32, 0.55) } };
  private mesh: THREE.BatchedMesh | null = null;
  /** Geometry ids per model, by detail level. */
  private levels: Level[][] = [];
  private instances: Array<{ id: number; car: ParkedCar; level: number; shown: boolean; on: boolean }> = [];
  private culler: BatchCuller | null = null;
  /** The sim's parked list last seen, and the spaces in it (a car that pulls out leaves the list: R6 stage (c2)). */
  private seenList: readonly ParkedCar[] | null = null;
  private seenLength = -1;

  /** `cars` parks a real map's cars in place of the practice town's. */
  constructor(private readonly world: Grid, cars?: ParkedCar[]) {
    this.cars = cars ?? townParkedCars(world);
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, side: THREE.DoubleSide });
    this.material.userData.patch = (shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <color_vertex>', `#include <color_vertex>\n${VERTEX_COLOUR}`);
      shader.fragmentShader = patchCarInside(shader.fragmentShader, 'vParkedMat')
        .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLARE}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAGMENT_ROUGHNESS}`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAGMENT_METALNESS}`);
    };
    this.material.customProgramCacheKey = () => 'parked';
  }

  async load(assets: Assets, onProgress: (fraction: number) => void = () => {}): Promise<void> {
    const scene = await assets.model('parked', onProgress);
    scene.updateMatrixWorld(true);
    const ids = this.world.parkingPlan.models.map((m) => m.id);
    const found: THREE.BufferGeometry[][] = ids.map(() => []);
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const { car, level } = o.userData as { car: string; level: number };
      const index = ids.indexOf(car);
      if (index >= 0) found[index]![level] = unpack(o.geometry as THREE.BufferGeometry, o.matrixWorld);
    });
    found.forEach((levels, i) => {
      if (levels.length === 0 || levels.some((g) => !g)) throw new Error(`parked.glb has no "${ids[i]}" model or is missing a level. Run "npm run assets".`);
    });

    let vertices = 0, indices = 0;
    for (const levels of found) for (const g of levels) { vertices += g.getAttribute('position').count; indices += g.getIndex()!.count; }
    const mesh = new THREE.BatchedMesh(this.cars.length, vertices, indices, this.material);
    mesh.name = 'parked';
    this.levels = found.map((levels) => levels.map((g) => ({ geometry: mesh.addGeometry(g) })));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    const colour = new THREE.Color();
    for (const car of this.cars) {
      const id = mesh.addInstance(this.levels[car.model]![0]!.geometry);
      // Heading 0 = north (-z), clockwise; the models face -z.
      mesh.setMatrixAt(id, m.compose(v.set(car.x, 0, car.z), q.setFromAxisAngle(up, -car.heading), one));
      mesh.setColorAt(id, colour.set(this.world.parkingPlan.colours[car.colour] ?? '#888888'));
      this.instances.push({ id, car, level: 0, shown: true, on: false });
    }
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    for (const levels of found) for (const g of levels) g.dispose();
    const culler = new BatchCuller(mesh, this.instances.map((i) => i.id), (id) => this.levels[this.instances[id]!.car.model]![0]!.geometry);
    this.culler = culler;
    const render = mesh.onBeforeRender.bind(mesh);
    const shadow = mesh.onBeforeShadow.bind(mesh);
    mesh.onBeforeRender = (...args) => { culler.prepare(args[2], PASS_MAIN); render(...args); };
    mesh.onBeforeShadow = (...args) => { culler.prepare(args[3], PASS_SHADOW); shadow(...args); };
    this.mesh = mesh;
    this.group.add(mesh);
    onProgress(1);
  }

  /** Pick each car's detail level by its distance from the camera, and hide the cars no longer in the sim's parked list
      (`parked`: they pulled out and are traffic now). */
  update(t: RenderTuning, q: QualityTuning, camera: THREE.Camera, parked?: readonly ParkedCar[]): void {
    this.uniforms.parkedLook.value.set(t.parkedPaintRoughness, t.parkedGlassReflection);
    const mesh = this.mesh, culler = this.culler;
    if (!mesh || !culler) return;
    if (parked && (parked !== this.seenList || parked.length !== this.seenLength)) {
      this.seenList = parked;
      this.seenLength = parked.length;
      const present = new Set(parked.map((p) => p.space));
      for (const inst of this.instances) {
        const shown = inst.car.space === undefined || present.has(inst.car.space);
        inst.shown = shown;
      }
    }
    const cx = camera.position.x, cz = camera.position.z;
    for (const inst of this.instances) {
      const d = Math.hypot(inst.car.x - cx, inst.car.z - cz);
      const levels = this.levels[inst.car.model]!;
      const r = q.detailRange;
      const level = Math.min(levels.length - 1, d < t.parkedLodNear * r ? 0 : d < t.parkedLodFar * r ? 1 : 2);
      if (level !== inst.level) {
        mesh.setGeometryIdAt(inst.id, levels[level]!.geometry);
        inst.level = level;
      }
      if (inst.shown !== inst.on) { inst.on = inst.shown; culler.mask[inst.id] = inst.on ? PASS_MAIN | PASS_SHADOWS : 0; }
    }
    culler.touch();
  }
}

/** A loaded mesh's geometry in plain float attributes with its node transform applied (the file stores them packed).
    Keeps position, normal, color and _mat. */
export function unpack(source: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = source.getAttribute('position'), nrm = source.getAttribute('normal'), col = source.getAttribute('color'), mat = source.getAttribute('_mat');
  if (!pos || !nrm || !col || !mat) throw new Error('car model: a mesh is missing position, normal, colour or _mat (run "npm run assets")');
  const p = new Float32Array(pos.count * 3), n = new Float32Array(pos.count * 3), c = new Float32Array(pos.count * 3), s = new Float32Array(pos.count);
  const vec = new THREE.Vector3(), normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < pos.count; i++) {
    vec.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    p.set([vec.x, vec.y, vec.z], i * 3);
    vec.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
    n.set([vec.x, vec.y, vec.z], i * 3);
    c.set([col.getX(i), col.getY(i), col.getZ(i)], i * 3);
    s[i] = mat.getX(i);
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('_mat', new THREE.BufferAttribute(s, 1));
  g.setIndex(Array.from(source.getIndex()!.array));
  return g;
}
