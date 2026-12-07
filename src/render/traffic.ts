import * as THREE from 'three';
import type { QualityTuning, RenderTuning } from '../config/tuning';
import type { Grid } from '../world/types';
import type { Assets } from './assets';
import { patchCarInside, unpack } from './parked';
import { LAMP_BITS, newPoseState, stepPose, type PoseInput, type PoseState, type PoseTuning } from './trafficPose';

/* Moving traffic (R6 stage (b)): the Kiri '86, the Kiri '94 and the station wagon from models/traffic.glb, all in one
   BatchedMesh (one draw call per pass however many cars there are).

   A car is five instances: the body and four wheels. Near cars spin and steer their wheels and lean their body into
   braking and turns (trafficPose.ts works the numbers out); far cars use the coarsest body, which has the wheels
   baked in, and hide the four wheel instances.

   Every vertex says which surface it is (_mat, see MAT). Paint takes the car's colour, the rest keep the colour the
   build baked in. The instance colour's alpha carries the lamp bits (LAMP_BITS), so a brake light costs nothing. */

/** Surface classes in `_mat`. Must match TRAFFIC_MAT in scripts/lib/traffic.mjs. */
const MAT = { paint: 0, glass: 1, trim: 2, metal: 3, lens: 4, head: 5, indL: 6, indR: 7, tailL: 8, tailR: 9, reverse: 10, tailIndL: 11, tailIndR: 12 } as const;

/** Cars on screen at once. Five instances each. */
const POOL = 32;
/** Height the body pitches and rolls about (m). */
const PIVOT_Y = 0.5;

const VERTEX_DECLARE = /* glsl */ `
attribute float _mat;
varying float vTrafficMat;
varying float vTrafficLamps;
`;
const VERTEX_COLOUR = /* glsl */ `
vTrafficMat = _mat;
#ifdef USE_BATCHING_COLOR
  vTrafficLamps = getBatchingColor( getIndirectIndex( gl_DrawID ) ).a;
#else
  vTrafficLamps = 0.0;
#endif
// Only paint takes the instance colour; the alpha is lamp bits, not see-through-ness.
if ( _mat > 0.5 ) vColor.xyz = color.xyz;
vColor.a = 1.0;
`;
const FRAGMENT_DECLARE = /* glsl */ `
uniform vec4 trafficLook;   // paint roughness, glass reflection (metalness), running-lamp glow, lamp glow
uniform float trafficTail;  // tail lamp glow with the lights on
uniform float trafficInd;   // indicator glow while lit
varying float vTrafficMat;
varying float vTrafficLamps;
`;
const FRAGMENT_ROUGHNESS = /* glsl */ `
{
  int pm = int( vTrafficMat + 0.5 );
  roughnessFactor = pm == ${MAT.paint} ? trafficLook.x : pm == ${MAT.glass} ? 0.06 : pm == ${MAT.metal} ? 0.28 : pm >= ${MAT.lens} ? 0.18 : 0.78;
}
`;
const FRAGMENT_METALNESS = /* glsl */ `
{
  int pm = int( vTrafficMat + 0.5 );
  metalnessFactor = pm == ${MAT.glass} ? trafficLook.y : pm == ${MAT.metal} ? 1.0 : 0.0;
}
`;
// Lamps glow in their own colour, whatever colour the lens was modelled in.
const FRAGMENT_EMISSIVE = /* glsl */ `
{
  int pm = int( vTrafficMat + 0.5 );
  int bits = int( vTrafficLamps + 0.5 );
  bool brake = ( bits & ${LAMP_BITS.brake} ) != 0;
  bool left = ( bits & ${LAMP_BITS.left} ) != 0;
  bool right = ( bits & ${LAMP_BITS.right} ) != 0;
  bool reversing = ( bits & ${LAMP_BITS.reverse} ) != 0;
  bool lights = ( bits & ${LAMP_BITS.lights} ) != 0;
  float tail = lights ? trafficTail : 0.0;
  vec3 red = vec3( 1.0, 0.0, 0.0 ), amber = vec3( 1.0, 0.32, 0.0 ), white = vec3( 1.0, 0.95, 0.86 );
  vec3 glow = vec3( 0.0 );
  if ( pm == ${MAT.head} ) glow = white * ( lights ? trafficLook.w : trafficLook.z );
  else if ( pm == ${MAT.indL} ) glow = left ? amber * trafficInd : vec3( 0.0 );
  else if ( pm == ${MAT.indR} ) glow = right ? amber * trafficInd : vec3( 0.0 );
  else if ( pm == ${MAT.tailL} || pm == ${MAT.tailR} ) glow = red * ( brake ? trafficLook.w : tail );
  else if ( pm == ${MAT.reverse} ) glow = reversing ? white * trafficLook.w : vec3( 0.0 );
  // Red rear lamps that are brake light and indicator in one (the wagon): the indicator wins on its side.
  else if ( pm == ${MAT.tailIndL} ) glow = red * ( left ? trafficInd : brake && !right ? trafficLook.w : tail );
  else if ( pm == ${MAT.tailIndR} ) glow = red * ( right ? trafficInd : brake && !left ? trafficLook.w : tail );
  if ( gl_FrontFacing ) totalEmissiveRadiance += glow;   // not on the inside of a lamp
}
`;

/** One car to draw this frame. `id` is stable while the car lives; `hue` picks its paint. `model` and `paint`, when
    given, are used instead (a car that pulled out of a parking space keeps the look it had parked). */
export interface TrafficCar {
  id: number;
  hue: number;
  model?: number;
  paint?: string | null;
  input: PoseInput;
}

interface Model {
  bodies: number[];
  /** Wheel geometry per detail level, left and right. */
  wheelL: number[];
  wheelR: number[];
  /** Front left, front right, rear left, rear right: axle centre and radius. */
  wheels: Array<{ x: number; y: number; z: number; r: number }>;
  /** Indicator lenses (centres in the car's frame), each with its side (-1 left, 1 right) and whether it is red. */
  flares: Array<{ x: number; y: number; z: number; side: -1 | 1; red: boolean }>;
}

interface Slot {
  body: number;
  wheels: number[];
  car: number | null;
  model: number;
  level: number;
  colour: THREE.Color;
  lamps: number;
  phase: number;
  state: PoseState;
}

const WHEEL_SIDE = ['L', 'R', 'L', 'R'] as const;

export class Traffic {
  readonly group = new THREE.Group();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly uniforms = { trafficLook: { value: new THREE.Vector4(0.32, 0.55, 0.6, 1.4) }, trafficTail: { value: 0.5 }, trafficInd: { value: 4 } };
  private mesh: THREE.BatchedMesh | null = null;
  private models: Model[] = [];
  private slots: Slot[] = [];
  private readonly props: TrafficCar[] = [];
  private readonly tune: PoseTuning = { pitchPerAccel: 0, rollPerAccel: 0, ease: 1, maxTilt: 0 };
  private readonly m = new THREE.Matrix4();
  private readonly base = new THREE.Matrix4();
  /** The body's matrix this frame, kept for the indicator glows (`m` goes on to the wheels). */
  private readonly bodyM = new THREE.Matrix4();
  private readonly part = new THREE.Matrix4();
  private readonly colour4 = new THREE.Vector4();
  /** Glows over lit indicators, so they read at 30 m in daylight: camera-facing quads, one draw call for all. */
  private readonly flares: THREE.InstancedMesh;
  private readonly flareMaterial: THREE.MeshBasicMaterial;
  private readonly v3 = new THREE.Vector3();
  private readonly s3 = new THREE.Vector3();
  private readonly flareColour = new THREE.Color();

  constructor(private readonly world: Grid) {
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, side: THREE.DoubleSide });
    this.material.userData.patch = (shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }): void => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_DECLARE}`)
        .replace('#include <color_vertex>', `#include <color_vertex>\n${VERTEX_COLOUR}`);
      shader.fragmentShader = patchCarInside(shader.fragmentShader, 'vTrafficMat')
        .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLARE}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAGMENT_ROUGHNESS}`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAGMENT_METALNESS}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAGMENT_EMISSIVE}`);
    };
    this.material.customProgramCacheKey = () => 'traffic';
    this.flareMaterial = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    this.flares = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.flareMaterial, POOL * 4);
    this.flares.name = 'traffic-indicators';
    this.flares.frustumCulled = false;
    this.flares.count = 0;
    this.flares.renderOrder = 2;
  }

  async load(assets: Assets, onProgress: (fraction: number) => void = () => {}): Promise<void> {
    const scene = await assets.model('traffic', onProgress);
    scene.updateMatrixWorld(true);
    const ids = this.world.trafficPlan.cars.map((c) => c.id);
    type Found = { bodies: THREE.BufferGeometry[]; wheelL: THREE.BufferGeometry[]; wheelR: THREE.BufferGeometry[]; wheels: Model['wheels'] | null };
    const found: Found[] = ids.map(() => ({ bodies: [], wheelL: [], wheelR: [], wheels: null }));
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const data = o.userData as { car: string; part: 'body' | 'wheelL' | 'wheelR'; level: number; wheels?: Model['wheels'] };
      const f = found[ids.indexOf(data.car)];
      if (!f) return;
      const g = unpack(o.geometry as THREE.BufferGeometry, o.matrixWorld);
      if (data.part === 'body') {
        f.bodies[data.level] = g;
        f.wheels = data.wheels ?? f.wheels;
      } else f[data.part][data.level] = g;
    });
    found.forEach((f, i) => {
      const complete = (list: THREE.BufferGeometry[]): boolean => list.length > 0 && !list.some((g) => !g);
      if (!complete(f.bodies) || !complete(f.wheelL) || !complete(f.wheelR) || f.wheels?.length !== 4) {
        throw new Error(`traffic.glb has no complete "${ids[i]}" model (body, wheels and wheel centres). Run "npm run assets".`);
      }
    });

    let vertices = 0, indices = 0;
    for (const f of found) for (const g of [...f.bodies, ...f.wheelL, ...f.wheelR]) { vertices += g.getAttribute('position').count; indices += g.getIndex()!.count; }
    const mesh = new THREE.BatchedMesh(POOL * 5, vertices, indices, this.material);
    mesh.name = 'traffic';
    // The cars move, so the batch as a whole is never culled; each car is still culled on its own.
    mesh.frustumCulled = false;
    const add = (g: THREE.BufferGeometry): number => mesh.addGeometry(g);
    this.models = found.map((f) => ({ bodies: f.bodies.map(add), wheelL: f.wheelL.map(add), wheelR: f.wheelR.map(add), wheels: f.wheels!, flares: lenses(f.bodies[0]!) }));
    for (const f of found) for (const g of [...f.bodies, ...f.wheelL, ...f.wheelR]) g.dispose();
    const first = this.models[0]!;
    for (let i = 0; i < POOL; i++) {
      const body = mesh.addInstance(first.bodies[0]!);
      const wheels = WHEEL_SIDE.map((side) => mesh.addInstance(side === 'L' ? first.wheelL[0]! : first.wheelR[0]!));
      for (const id of [body, ...wheels]) mesh.setVisibleAt(id, false);
      this.slots.push({ body, wheels, car: null, model: 0, level: 0, colour: new THREE.Color(), lamps: -1, phase: 0, state: newPoseState() });
    }
    this.mesh = mesh;
    this.group.add(mesh);
    this.group.add(this.flares);
    onProgress(1);
  }

  /** A car that stands still for good (screenshot props, e.g. one in the blind spot). */
  addProp(x: number, z: number, heading: number): void {
    this.props.push({ id: -1 - this.props.length, hue: 1 + this.props.length, input: { x, z, heading, v: 0, steer: 0, braking: false, signal: 0, reverse: false, lights: false } });
  }

  /** Forget every car's motion (a new test starts). */
  reset(): void {
    for (const slot of this.slots) this.free(slot);
  }

  /** Draw this frame's cars. `t` is sim time (indicator blink), `dt` real frame time (body lean easing). */
  update(cars: readonly TrafficCar[], t: number, dt: number, r: RenderTuning, q: QualityTuning, camera: THREE.Camera): void {
    this.uniforms.trafficLook.value.set(r.parkedPaintRoughness, r.parkedGlassReflection, r.trafficHeadGlow, r.trafficLampGlow);
    this.uniforms.trafficTail.value = r.trafficTailGlow;
    this.uniforms.trafficInd.value = r.trafficIndicatorGlow;
    let flares = 0;
    const flareSize = r.trafficFlareSize;
    Object.assign(this.tune, { pitchPerAccel: r.trafficPitch, rollPerAccel: r.trafficRoll, ease: r.trafficTiltEase, maxTilt: r.trafficMaxTilt });
    const mesh = this.mesh;
    if (!mesh) return;

    const all = this.props.length > 0 ? [...cars, ...this.props] : cars;
    const live = new Set<number>();
    for (const c of all) live.add(c.id);
    for (const slot of this.slots) if (slot.car !== null && !live.has(slot.car)) this.free(slot);

    const near = r.trafficLodNear * q.detailRange, far = r.trafficLodFar * q.detailRange;
    const cx = camera.position.x, cz = camera.position.z;
    for (const car of all) {
      const slot = this.slotFor(car);
      if (!slot) continue;
      const model = this.models[slot.model]!;
      const d = Math.hypot(car.input.x - cx, car.input.z - cz);
      const level = Math.min(model.bodies.length - 1, d < near ? 0 : d < far ? 1 : 2);
      const wheelLevel = level < model.wheelL.length ? level : -1;   // -1: the body has the wheels baked in
      if (level !== slot.level) {
        mesh.setGeometryIdAt(slot.body, model.bodies[level]!);
        slot.wheels.forEach((id, k) => {
          mesh.setVisibleAt(id, wheelLevel >= 0);
          if (wheelLevel >= 0) mesh.setGeometryIdAt(id, (WHEEL_SIDE[k] === 'L' ? model.wheelL : model.wheelR)[wheelLevel]!);
        });
        slot.level = level;
      }

      const pose = stepPose(slot.state, car.input, dt, model.wheels[0]!.r, this.tune, t, slot.phase);
      // Heading 0 = north (-z), clockwise; the models face -z. Pitch about the car's x, roll about its z.
      this.base.makeRotationY(-pose.heading).setPosition(pose.x, 0, pose.z);
      this.m.copy(this.base)
        .multiply(this.part.makeTranslation(0, PIVOT_Y, 0))
        .multiply(this.part.makeRotationX(pose.pitch))
        .multiply(this.part.makeRotationZ(pose.roll))
        .multiply(this.part.makeTranslation(0, -PIVOT_Y, 0));
      mesh.setMatrixAt(slot.body, this.m);
      this.bodyM.copy(this.m);
      if (wheelLevel >= 0) {
        model.wheels.forEach((w, k) => {
          this.m.copy(this.base).multiply(this.part.makeTranslation(w.x, w.y, w.z));
          if (k < 2) this.m.multiply(this.part.makeRotationY(-pose.steer));
          // Rolling forward (-z) turns the top of the wheel forward: a negative turn about x.
          this.m.multiply(this.part.makeRotationX(-pose.spin));
          mesh.setMatrixAt(slot.wheels[k]!, this.m);
        });
      }
      const lit = pose.lamps & (LAMP_BITS.left | LAMP_BITS.right);
      if (lit && flareSize > 0) {
        const side = lit & LAMP_BITS.left ? -1 : 1;
        for (const f of model.flares) {
          if (f.side !== side || flares >= this.flares.instanceMatrix.count) continue;
          this.v3.set(f.x, f.y, f.z).applyMatrix4(this.bodyM);
          this.s3.setScalar(flareSize);
          this.part.compose(this.v3, camera.quaternion, this.s3);
          this.flares.setMatrixAt(flares, this.part);
          this.flareColour.set(f.red ? 0xff1a00 : 0xff7a10).multiplyScalar(r.trafficFlare);
          this.flares.setColorAt(flares, this.flareColour);
          flares++;
        }
      }
      if (pose.lamps !== slot.lamps) {
        slot.lamps = pose.lamps;
        const v = this.colour4.set(slot.colour.r, slot.colour.g, slot.colour.b, pose.lamps);
        for (const id of [slot.body, ...slot.wheels]) mesh.setColorAt(id, v);
      }
    }
    this.flares.count = flares;
    if (flares > 0) {
      this.flares.instanceMatrix.needsUpdate = true;
      if (this.flares.instanceColor) this.flares.instanceColor.needsUpdate = true;
    }
  }

  /** The slot a car is drawn with, claiming a free one (and picking its model and paint) the first time. */
  private slotFor(car: TrafficCar): Slot | null {
    const held = this.slots.find((s) => s.car === car.id);
    if (held) return held;
    const slot = this.slots.find((s) => s.car === null);
    if (!slot) return null;
    const plan = this.world.trafficPlan;
    slot.car = car.id;
    slot.model = car.model !== undefined && car.model < this.models.length ? car.model : modelFor(car.id, this.models.length);
    slot.colour.set(car.paint ?? plan.colours[((car.hue % plan.colours.length) + plan.colours.length) % plan.colours.length] ?? '#888888');
    slot.phase = (Math.abs(car.id) * 0.618034) % 1;
    slot.lamps = -1;
    slot.level = -1;   // forces the geometry to be set
    slot.state = newPoseState();
    this.mesh!.setVisibleAt(slot.body, true);
    return slot;
  }

  private free(slot: Slot): void {
    if (slot.car === null) return;
    slot.car = null;
    for (const id of [slot.body, ...slot.wheels]) this.mesh?.setVisibleAt(id, false);
  }
}

/** Which model a car id gets: the models in turn, so any few cars in a row are all different. (A hash spreads evenly
    only over many cars; over the first handful in a test it can give one model to nearly all of them.) Paint comes
    from the sim's random hue, so the same model does not come round in the same colour. */
export function modelFor(id: number, models: number): number {
  return ((id % models) + models) % models;
}

/** The indicator lenses of a car body (level 0): the middle of each cluster of indicator vertices, pushed 4 cm out of
    the lens so the glow is not buried in it. Front and rear, left and right; the wagon's rear ones are red. Clusters
    are split by where the vertices are (which side of the centre line, front or rear half), not by their material, and
    the middle is the median: an indicator material that strays onto the other side or onto a far-off part of the body
    would otherwise pull the glow into the middle of the car. Which way it blinks is its vertices' material. */
function lenses(body: THREE.BufferGeometry): Model['flares'] {
  const pos = body.getAttribute('position'), mat = body.getAttribute('_mat');
  const groups = new Map<string, { xs: number[]; ys: number[]; zs: number[]; sides: number; red: number }>();
  for (let i = 0; i < pos.count; i++) {
    const m = Math.round(mat.getX(i));
    if (m !== MAT.indL && m !== MAT.indR && m !== MAT.tailIndL && m !== MAT.tailIndR) continue;
    const x = pos.getX(i), z = pos.getZ(i);
    const key = `${x < 0 ? 'l' : 'r'}${z < 0 ? 'f' : 'b'}`;
    const g = groups.get(key) ?? { xs: [], ys: [], zs: [], sides: 0, red: 0 };
    g.xs.push(x); g.ys.push(pos.getY(i)); g.zs.push(z);
    g.sides += m === MAT.indL || m === MAT.tailIndL ? -1 : 1;
    g.red += m === MAT.tailIndL || m === MAT.tailIndR ? 1 : -1;
    groups.set(key, g);
  }
  const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]!; };
  return [...groups.values()].map((g) => {
    const x = median(g.xs), z = median(g.zs);
    return { x: x + Math.sign(x) * 0.03, y: median(g.ys), z: z + Math.sign(z) * 0.04, side: g.sides < 0 ? -1 : 1, red: g.red > 0 };
  });
}

/** A soft round glow, white in the middle (the instance colour tints it), made in code: no asset. */
function glowTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
      const a = Math.max(0, 1 - d);
      const v = Math.round(255 * Math.min(1, a * a * 1.6 + (d < 0.25 ? 0.4 : 0)));
      data.set([v, v, v, v], (y * n + x) * 4);
    }
  }
  const tex = new THREE.DataTexture(data, n, n);
  tex.needsUpdate = true;
  return tex;
}
