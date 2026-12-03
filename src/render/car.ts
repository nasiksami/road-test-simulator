import * as THREE from 'three';
import type { CarTuning } from '../config/tuning';
import type { Car } from '../sim/types';

/* The player's car, built from the model that `npm run assets` writes as named parts
   (scripts/assets.config.mjs lists them): body, glass, steering_wheel, lamps, wheel_fl, wheel_fr, wheel_rear.
   Parts that never move apart share a mesh, because every mesh is a draw call in every pass.
   The model faces -z with its origin on the ground under the middle of the car.

   This class only reads the sim's car: it turns and spins the wheels, leans the body, and sets paint and glass
   from the F1 sliders. Interior, lamps and mirrors are later stages of R2. */

const DEG = Math.PI / 180;
/** Height the body leans about (m). Roughly axle height: the tyres stay planted while the body moves. */
const LEAN_HEIGHT = 0.3;
/** The one material that casts a shadow: the painted shell, which is the car's whole outline. Everything else sits
    inside it, flush against it or tucked under it. Every caster is drawn again for each shadow cascade, so one
    caster keeps the car inside the draw budget. */
const CASTS_SHADOW = new Set(['paint']);
const GLASS_TINT = 0x0d1417;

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
  private distance = 0;
  private lastSimTime = Number.NaN;
  private pitch = 0;
  private roll = 0;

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
      }
    }

    // The parts now hang under this.group, not under `model`.
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const material = o.material as THREE.MeshStandardMaterial;
      if (!CASTS_SHADOW.has(material.name)) material.userData.noCast = true;
      if (material.name === 'paint' && material instanceof THREE.MeshPhysicalMaterial) this.paint = material;
      if (material.name === 'glass') this.glass = material;
    });
    if (this.glass) {
      this.glass.color.set(GLASS_TINT);
      this.glass.transparent = true;
      this.glass.depthWrite = false;   // glass must not hide the interior or the far windows behind it
      this.glass.roughness = 0.2;   // spreads the sun's glint on the windscreen so bloom does not turn it into a white blob
      this.glass.metalness = 0;
    }
    if (this.wheels.length !== 3) console.warn(`Car model has ${this.wheels.length} wheel parts, expected 3 (two front, one rear pair)`);
  }

  /** Follow the sim's car. `simTime` drives wheel spin, so a paused or frozen sim does not spin the wheels.
      `dt` is real frame time and only smooths the body lean. `inside` is the driver's-seat camera. */
  update(car: Car, simTime: number, dt: number, t: CarTuning, inside: boolean): void {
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
    this.body.rotation.set(this.pitch, 0, this.roll);

    if (this.paint) {
      this.paint.color.setHSL(t.paintHue / 360, t.paintSaturation, t.paintLightness, THREE.SRGBColorSpace);
      this.paint.roughness = t.paintRoughness;
      this.paint.metalness = t.paintMetalness;
      this.paint.clearcoat = t.clearcoat;
      this.paint.clearcoatRoughness = t.clearcoatRoughness;
    }
    if (this.glass) this.glass.opacity = inside ? t.glassOpacityInside : t.glassOpacity;
  }

  private dispose(): void {
    if (!this.model) return;
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      (o.geometry as THREE.BufferGeometry).dispose();
      const material = o.material as THREE.MeshStandardMaterial;
      for (const map of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap, material.aoMap]) map?.dispose();
      material.dispose();
    });
    this.group.clear();
    this.model = null;
    this.paint = null;
    this.glass = null;
  }
}
