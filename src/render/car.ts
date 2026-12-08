import * as THREE from 'three';
import type { CarTuning } from '../config/tuning';
import { lamps } from '../sim/lamps';
import type { SimState } from '../sim/types';
import { Instruments, instrumentInput } from './instruments';
import type { MirrorName } from './mirrors';
import { plateTexture } from './plates';

/* The player's car, built from the model that `npm run assets` writes as named parts
   (scripts/assets.config.mjs lists them): body, glass, steering_wheel, gauges, plates, lamps, wheel_fl, wheel_fr,
   wheel_rear.
   Parts that never move apart share a mesh, because every mesh is a draw call in every pass.
   The model faces -z with its origin on the ground under the middle of the car.

   This class only reads the sim: it turns and spins the wheels and the steering wheel, leans the body, drives the
   instruments and the lamps, and sets paint, glass and cabin light from the F1 sliders. The mirror glass is handed
   to src/render/mirrors.ts, which draws the mirror pictures. */

const DEG = Math.PI / 180;
/** Height the body leans about (m). Roughly axle height: the tyres stay planted while the body moves. */
const LEAN_HEIGHT = 0.3;
const LEAN_PIVOT = new THREE.Matrix4();
const LEAN_LIFT = new THREE.Matrix4();
/** The one material that casts a shadow: the painted shell, which is the car's whole outline. Everything else sits
    inside it, flush against it or tucked under it. Every caster is drawn again for each shadow cascade, so one
    caster keeps the car inside the draw budget. */
const CASTS_SHADOW = new Set(['paint']);
const GLASS_TINT = 0x0d1417;
/** Number on the plates: invented, in no province's format. */
const PLATE_TEXT = 'LRN 274';
/** Colour (linear) of the inside of the painted shell where the cabin has no lining of its own: the windscreen
    header, door frames. Seen from inside these are the back faces of the paint. */
const LINING = new THREE.Color(0.16, 0.155, 0.145);
/** Where the cabin fill light sits, in the car's frame (m): beside the driver's head, so it lights the dash and wheel
    from the seat side and stays clear of the headliner (close to the roof it burnt the headliner white). */
const CABIN_LIGHT_AT = new THREE.Vector3(0, 0.98, 0.05);
const CABIN_MATERIALS = new Set(['interior', 'fabric']);
const MIRROR_MATERIALS: Record<string, MirrorName> = { mirror_rear: 'rear', mirror_left: 'left', mirror_right: 'right' };

/** Lamp numbers, stored in the lamps' vertex colours by the asset build. Must match LAMP in scripts/assets.config.mjs. */
const LAMP = { none: 0, tailLeft: 1, reverse: 2, left: 3, right: 4, lowBeam: 5, position: 6, tailRight: 7 } as const;
const LAMP_COUNT = 8;
/** The colour of each lamp's light (linear RGB, before brightness). */
const RED = new THREE.Color(1, 0.004, 0.002);   // any more green and the tone curve turns a bright red lamp orange
const AMBER = new THREE.Color(1, 0.42, 0.02);
const WHITE = new THREE.Color(1, 1, 1);
const HEADLAMP = new THREE.Color(1, 0.97, 0.9);
/** The headlight beams, in the car's frame (m): from each headlamp, aimed at the road this far ahead. */
const BEAM_FROM = { x: 0.58, y: 0.6, z: -1.95 };
const BEAM_AIM_AHEAD = 18;

interface Wheel {
  /** Turns about the vertical with the steering (front wheels only). */
  steer: THREE.Object3D | null;
  /** Spins about the axle. */
  spin: THREE.Object3D;
  radius: number;
}

export class PlayerCar {
  /** Placed at the sim car's position and heading by the view. */
  readonly group = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private body = new THREE.Group();
  private wheels: Wheel[] = [];
  private paint: THREE.MeshPhysicalMaterial | null = null;
  private glass: THREE.MeshStandardMaterial | null = null;
  private gauges: THREE.MeshStandardMaterial | null = null;
  private cabin: THREE.MeshStandardMaterial[] = [];
  private steeringWheel: THREE.Object3D | null = null;
  private readonly instruments = new Instruments();
  private readonly plates = plateTexture(PLATE_TEXT);
  private readonly cabinLight = new THREE.PointLight(0xfff6ea, 0.6, 2.4, 2);
  private lampMaterial: THREE.MeshStandardMaterial | null = null;
  /** The mirrors' glass, by mirror. */
  mirrorGlass: Partial<Record<MirrorName, THREE.Mesh>> = {};
  /** Light given off by each lamp number, set every frame; read by the lamp material's shader. */
  private readonly lampGlow = Array.from({ length: LAMP_COUNT }, () => new THREE.Color(0, 0, 0));
  private readonly beams = [-1, 1].map((side) => {
    const beam = new THREE.SpotLight(0xfff4e0, 0, 60, 0.4, 0.7, 2);
    beam.position.set(side * BEAM_FROM.x, BEAM_FROM.y, BEAM_FROM.z);
    beam.target.position.set(side * BEAM_FROM.x * 1.6, 0, BEAM_FROM.z - BEAM_AIM_AHEAD);
    beam.visible = false;
    return beam;
  });
  private distance = 0;
  private lastSimTime = Number.NaN;
  private bodyRestY: number | null = null;
  private pitch = 0;
  private roll = 0;

  /** The body lean as a world-space transform: it takes a point fixed to the car (unleaned) to where the leaning
      body carries it. Needs the group's world matrix to be current. */
  bodyLean(out: THREE.Matrix4): THREE.Matrix4 {
    this.body.updateWorldMatrix(true, false);
    const unleaned = LEAN_PIVOT.copy(this.group.matrixWorld).multiply(LEAN_LIFT.makeTranslation(0, LEAN_HEIGHT, 0));
    return out.copy(this.body.matrixWorld).multiply(unleaned.invert());
  }

  get loaded(): boolean {
    return this.model !== null;
  }

  /** Use `model` (a loaded car file) as the car. Replaces and frees any earlier one. */
  setModel(model: THREE.Object3D): void {
    this.dispose();
    this.model = model;
    this.wheels = [];
    this.body = new THREE.Group();
    this.body.position.y = LEAN_HEIGHT;
    const shell = new THREE.Group();
    shell.position.y = -LEAN_HEIGHT;
    this.body.add(shell);
    this.group.add(this.body);

    for (const part of [...model.children]) {
      if (part.name.startsWith('wheel_')) {
        // The part's origin is on the axle line. Front wheels get an extra turning joint above the spin.
        // The rear pair is one part turning about the middle of its axle.
        const front = part.name === 'wheel_fl' || part.name === 'wheel_fr';
        const mount = new THREE.Group();
        mount.position.copy(part.position);
        part.position.set(0, 0, 0);
        mount.add(part);
        this.group.add(mount);
        this.wheels.push({ steer: front ? mount : null, spin: part, radius: mount.position.y });
      } else {
        shell.add(part);
        if (part.name === 'steering_wheel') {
          // The part's own +z is its column (set by the asset build), so turning it is one angle about z.
          const spin = new THREE.Group();
          spin.add(...part.children);
          part.add(spin);
          this.steeringWheel = spin;
        }
      }
    }
    this.cabinLight.position.copy(CABIN_LIGHT_AT);
    shell.add(this.cabinLight);
    for (const beam of this.beams) shell.add(beam, beam.target);

    // The parts now hang under this.group, not under `model`.
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const material = o.material as THREE.MeshStandardMaterial;
      if (!CASTS_SHADOW.has(material.name)) material.userData.noCast = true;
      if (material.name === 'paint' && material instanceof THREE.MeshPhysicalMaterial) this.paint = material;
      if (material.name === 'glass') this.glass = material;
      if (CABIN_MATERIALS.has(material.name) && !this.cabin.includes(material)) this.cabin.push(material);
      if (material.name === 'gauges') this.gauges = material;
      if (material.name === 'lamps') this.lampMaterial = material;
      const mirror = MIRROR_MATERIALS[material.name];
      if (mirror) this.mirrorGlass[mirror] = o;
      if (material.name === 'plate') {
        material.map = this.plates;
        material.color.set(0xffffff);
        material.roughness = 0.45;
        material.metalness = 0;
      }
    });
    if (this.gauges) {
      // Back-lit: the picture is light, not a reflection.
      this.gauges.map = null;
      this.gauges.color.set(0x000000);
      this.gauges.emissive.set(0xffffff);
      this.gauges.emissiveMap = this.instruments.texture;
      // Needles and indicator arrows are drawn by the shader (see instruments.ts).
      this.gauges.userData.patch = (shader: { uniforms: Record<string, unknown>; fragmentShader: string }): void => this.instruments.patch(shader);
      this.gauges.customProgramCacheKey = () => 'car-gauges';
      this.gauges.roughness = 0.35;
    }
    if (this.paint) liningPatch(this.paint);
    if (this.lampMaterial) lampPatch(this.lampMaterial, this.lampGlow);
    if (this.glass) {
      this.glass.color.set(GLASS_TINT);
      this.glass.transparent = true;
      this.glass.depthWrite = false;   // glass must not hide the interior or the far windows behind it
      this.glass.roughness = 0.2;   // spreads the sun's glint on the windscreen so bloom does not turn it into a white blob
      this.glass.metalness = 0;
    }
    if (this.wheels.length !== 3) console.warn(`Car model has ${this.wheels.length} wheel parts, expected 3 (two front, one rear pair)`);
  }

  /** Follow the sim. Sim time drives wheel spin, so a paused or frozen sim does not spin the wheels.
      `dt` is real frame time and only smooths the body lean. `inside` is the driver's-seat camera. */
  update(sim: SimState, dt: number, t: CarTuning, redline: number, inside: boolean, beams: boolean): void {
    const car = sim.car, simTime = sim.t;
    const step = simTime - this.lastSimTime;
    this.lastSimTime = simTime;
    if (step > 0 && step < 0.5) this.distance += car.v * step;

    for (const wheel of this.wheels) {
      // Rolling forward (toward -z) turns the top of the wheel forward: a negative turn about +x.
      wheel.spin.rotation.x = -(this.distance / wheel.radius) % (Math.PI * 2);
      // The sim's steering angle is positive to the right; a positive turn about +y is to the left.
      if (wheel.steer) wheel.steer.rotation.y = -car.steerAngle;
    }

    // The body leans against the acceleration: nose down under braking, outward in a corner.
    const follow = dt > 0 ? Math.min(1, dt * t.bodyEase) : 1;
    this.pitch += (car.ax * t.bodyPitchDeg * DEG - this.pitch) * follow;
    this.roll += (car.ay * t.bodyRollDeg * DEG - this.roll) * follow;
    // Curbs (the real map): a jolt per wheel strike, and the body rides higher with wheels up on the curb.
    this.body.rotation.set(this.pitch + sim.curb.pitch, 0, this.roll + sim.curb.roll);
    this.bodyRestY ??= this.body.position.y;
    this.body.position.y = this.bodyRestY + sim.curb.lift;

    if (this.paint) {
      this.paint.color.setHSL(t.paintHue / 360, t.paintSaturation, t.paintLightness, THREE.SRGBColorSpace);
      this.paint.roughness = t.paintRoughness;
      this.paint.metalness = t.paintMetalness;
      this.paint.clearcoat = t.clearcoat;
      this.paint.clearcoatRoughness = t.clearcoatRoughness;
    }
    if (this.glass) this.glass.opacity = inside ? t.glassOpacityInside : t.glassOpacity;

    // Full lock is half the lock-to-lock turns each way; turning right is clockwise seen from the seat,
    // which is a negative turn about the column (its +z points at the driver).
    if (this.steeringWheel) this.steeringWheel.rotation.z = -car.steer * t.steeringTurns * Math.PI;

    this.instruments.update(instrumentInput(sim, redline));
    if (this.gauges) this.gauges.emissiveIntensity = t.gaugeBrightness;
    this.cabinLight.intensity = t.cabinLight;
    for (const material of this.cabin) material.envMapIntensity = t.cabinSky;
    this.updateLamps(sim, t, beams);
  }

  private updateLamps(sim: SimState, t: CarTuning, beams: boolean): void {
    const on = lamps(sim);
    const glow = this.lampGlow;
    // The rear indicators are the red tail lamps (the model has no amber lens at the back that can be seen): the
    // signalling side flashes between off and full, whatever the brake is doing; the other side is tail or brake.
    // Off, a red lens still glows faintly with daylight coming through it and off the reflector behind (lampTailIdle).
    const rear = (indicating: boolean, flash: boolean): number =>
      indicating ? (flash ? t.lampBrake : t.lampTailIdle) : on.brake ? t.lampBrake : on.lowBeam ? t.lampTail : t.lampTailIdle;
    glow[LAMP.tailLeft]!.copy(RED).multiplyScalar(rear(sim.signal === -1, on.left));
    glow[LAMP.tailRight]!.copy(RED).multiplyScalar(rear(sim.signal === 1, on.right));
    // The boot-lid lenses are red; reversing, their white light outshines the red.
    if (on.reverse) glow[LAMP.reverse]!.copy(WHITE).multiplyScalar(t.lampReverse);
    else glow[LAMP.reverse]!.copy(RED).multiplyScalar(t.lampTailIdle);
    glow[LAMP.left]!.copy(AMBER).multiplyScalar(on.left ? t.lampIndicator : 0);
    glow[LAMP.right]!.copy(AMBER).multiplyScalar(on.right ? t.lampIndicator : 0);
    glow[LAMP.lowBeam]!.copy(HEADLAMP).multiplyScalar(on.lowBeam ? t.lampLowBeam : 0);
    glow[LAMP.position]!.copy(HEADLAMP).multiplyScalar(on.lowBeam ? t.lampPosition : 0);
    // A light that is switched off is hidden rather than dimmed to zero, so it costs nothing per pixel. Switching
    // changes the scene's light count, which picks another compiled shader: a short pause the first time only.
    const lit = on.lowBeam && beams && t.headlightIntensity > 0;
    for (const beam of this.beams) {
      beam.visible = lit;
      beam.intensity = t.headlightIntensity;
      beam.distance = t.headlightRange;
      beam.angle = t.headlightAngleDeg * DEG;
    }
  }

  private dispose(): void {
    if (!this.model) return;
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      (o.geometry as THREE.BufferGeometry).dispose();
      const material = o.material as THREE.MeshStandardMaterial;
      for (const map of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap, material.aoMap]) {
        if (map !== this.plates) map?.dispose();   // the plate picture is made once and kept
      }
      material.dispose();
    });
    this.group.clear();
    this.model = null;
    this.paint = null;
    this.glass = null;
    this.gauges = null;
    this.lampMaterial = null;
    this.mirrorGlass = {};
    this.cabin = [];
    this.steeringWheel = null;
  }
}

/** The lamps are one mesh with one material. Each vertex colour carries its lens colour, and in its alpha which lamp
    it belongs to (number / 8); the shader adds that lamp's light from `glow`. One draw call for every lamp. */
function lampPatch(material: THREE.MeshStandardMaterial, glow: THREE.Color[]): void {
  material.color.set(0xffffff);
  material.metalness = 0;
  material.userData.patch = (shader: { uniforms: Record<string, unknown>; fragmentShader: string }): void => {
    shader.uniforms.lampGlow = { value: glow };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 lampGlow[ ${LAMP_COUNT} ];`)
      // The alpha is the lamp number, not see-through-ness: only the colour multiplies.
      .replace('#include <color_fragment>', [
        '#ifdef USE_COLOR_ALPHA',
        'diffuseColor.rgb *= vColor.rgb;',
        `int lampId = clamp( int( vColor.a * 8.0 + 0.5 ), 0, ${LAMP_COUNT - 1} );`,
        '#else',
        'int lampId = 0;',
        '#endif',
      ].join('\n'))
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += lampGlow[ lampId ];');
  };
  material.customProgramCacheKey = () => 'car-lamps';
}

/** Seen from inside, the painted shell shows its back faces wherever the model has no cabin lining. Shade those
    as plain lining instead of glossy body colour. */
function liningPatch(paint: THREE.MeshPhysicalMaterial): void {
  paint.userData.patch = (shader: { uniforms: Record<string, unknown>; fragmentShader: string }): void => {
    shader.uniforms.cabinLining = { value: LINING };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 cabinLining;')
      .replace('#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nif ( !gl_FrontFacing ) { diffuseColor.rgb = cabinLining; metalnessFactor = 0.0; roughnessFactor = 0.95; }')
      .replace('#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nif ( !gl_FrontFacing ) material.clearcoat = 0.0;\n#endif');
  };
  // Without this, Three.js could reuse a compiled shader between a patched and an unpatched material.
  paint.customProgramCacheKey = () => 'paint-lining';
}
