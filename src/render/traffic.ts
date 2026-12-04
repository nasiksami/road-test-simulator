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
  else if ( pm == ${MAT.indL} ) glow = left ? amber * trafficLook.w : vec3( 0.0 );
  else if ( pm == ${MAT.indR} ) glow = right ? amber * trafficLook.w : vec3( 0.0 );
  else if ( pm == ${MAT.tailL} || pm == ${MAT.tailR} ) glow = red * ( brake ? trafficLook.w : tail );
  else if ( pm == ${MAT.reverse} ) glow = reversing ? white * trafficLook.w : vec3( 0.0 );
  // Red rear lamps that are brake light and indicator in one (the wagon): the indicator wins on its side.
  else if ( pm == ${MAT.tailIndL} ) glow = red * ( left || ( brake && !right ) ? trafficLook.w : tail );
  else if ( pm == ${MAT.tailIndR} ) glow = red * ( right || ( brake && !left ) ? trafficLook.w : tail );
  if ( gl_FrontFacing ) totalEmissiveRadiance += glow;   // not on the inside of a lamp
}
`;

/** One car to draw this frame. `id` is stable while the car lives; `hue` picks its paint. */
export interface TrafficCar {
  id: number;
  hue: number;
  input: PoseInput;
}

interface Model {
  bodies: number[];
  /** Wheel geometry per detail level, left and right. */
  wheelL: number[];
  wheelR: number[];
  /** Front left, front right, rear left, rear right: axle centre and radius. */
  wheels: Array<{ x: number; y: number; z: number; r: number }>;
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
  private readonly uniforms = { trafficLook: { value: new THREE.Vector4(0.32, 0.55, 0.6, 1.4) }, trafficTail: { value: 0.5 } };
  private mesh: THREE.BatchedMesh | null = null;
  private models: Model[] = [];
  private slots: Slot[] = [];
  private readonly props: TrafficCar[] = [];
  private readonly tune: PoseTuning = { pitchPerAccel: 0, rollPerAccel: 0, ease: 1, maxTilt: 0 };
  private readonly m = new THREE.Matrix4();
  private readonly base = new THREE.Matrix4();
  private readonly part = new THREE.Matrix4();
  private readonly colour4 = new THREE.Vector4();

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
    this.models = found.map((f) => ({ bodies: f.bodies.map(add), wheelL: f.wheelL.map(add), wheelR: f.wheelR.map(add), wheels: f.wheels! }));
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
      if (wheelLevel >= 0) {
        model.wheels.forEach((w, k) => {
          this.m.copy(this.base).multiply(this.part.makeTranslation(w.x, w.y, w.z));
          if (k < 2) this.m.multiply(this.part.makeRotationY(-pose.steer));
          // Rolling forward (-z) turns the top of the wheel forward: a negative turn about x.
          this.m.multiply(this.part.makeRotationX(-pose.spin));
          mesh.setMatrixAt(slot.wheels[k]!, this.m);
        });
      }
      if (pose.lamps !== slot.lamps) {
        slot.lamps = pose.lamps;
        const v = this.colour4.set(slot.colour.r, slot.colour.g, slot.colour.b, pose.lamps);
        for (const id of [slot.body, ...slot.wheels]) mesh.setColorAt(id, v);
      }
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
    slot.model = modelFor(car.id, this.models.length);
    slot.colour.set(plan.colours[((car.hue % plan.colours.length) + plan.colours.length) % plan.colours.length] ?? '#888888');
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
