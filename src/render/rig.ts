import type { Tuning } from '../config/tuning';
import type { SimState } from '../sim/types';

/* Where each game camera sits and points, as plain numbers (R3). No Three.js here, so the cameras can run in Node
   beside a replayed drive: tests/viewIndependence.test.ts checks that no view changes the sim or the score.
   The rig only reads the sim. Its own easing state lives here, never in the sim. */

export type CameraMode = 'cockpit' | 'chase';
/** The order the camera key cycles through. */
export const CAMERA_MODES: readonly CameraMode[] = ['cockpit', 'chase'];

/** A camera pose in world space. `yaw` and `pitch` are Three.js Euler angles (order YXZ): yaw positive turns left. */
export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** Vertical field of view, degrees. */
  fov: number;
  /** True when the camera is in the driver's seat (cabin drawn from inside, mirrors live). */
  inside: boolean;
}

const DEG = Math.PI / 180;

export class CameraRig {
  readonly pose: CameraPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 60, inside: true };
  /** Extra head turn (rad, positive left) in the driver's seat, for screenshots of the mirrors. The game leaves it 0. */
  peekYaw = 0;
  /** The chase camera's swing round the car (rad, positive = toward the car's right), eased. */
  private swing = 0;

  /** Clear any easing when a new test starts. */
  reset(): void {
    this.swing = 0;
  }

  /** Place the camera for this frame. `dt` is real frame time, for easing only. */
  update(mode: CameraMode, sim: SimState, tuning: Tuning, dt: number): CameraPose {
    const c = sim.car;
    const p = this.pose;
    const fX = Math.sin(c.h), fZ = -Math.cos(c.h), rX = Math.cos(c.h), rZ = Math.sin(c.h);
    // The sim's head is straight ahead outside the driving phase.
    const headYaw = sim.phase === 'driving' ? sim.headYaw : 0;
    const headPitch = sim.phase === 'driving' ? sim.headPitch : 0;
    if (mode === 'chase') {
      const k = tuning.camera;
      const target = Math.max(-Math.PI, Math.min(Math.PI, headYaw * k.chaseLookSwing));
      this.swing += (target - this.swing) * Math.min(1, dt * k.chaseSwingEase);
      // Behind the car, swung round toward the side the driver checks; looking at the car, or once swung, at a point
      // behind the car on that side.
      const camBearing = c.h + Math.PI - this.swing;
      p.x = c.x + Math.sin(camBearing) * k.chaseBack;
      p.y = k.chaseUp;
      p.z = c.z - Math.cos(camBearing) * k.chaseBack;
      const lookBearing = c.h + Math.PI - this.swing / 4;
      const reach = (k.chaseLookReach * Math.abs(this.swing)) / Math.PI;
      const tx = c.x + Math.sin(lookBearing) * reach, tz = c.z - Math.cos(lookBearing) * reach;
      p.yaw = -Math.atan2(tx - p.x, -(tz - p.z));
      p.pitch = k.chasePitchDeg * DEG;
      p.fov = k.chaseFov;
      p.inside = false;
    } else {
      // Driver's eye, from the tuning config: left of centre, behind the car's middle, above the road.
      const e = tuning.car;
      p.x = c.x - rX * e.eyeLeft - fX * e.eyeBack;
      p.y = e.eyeUp;
      p.z = c.z - rZ * e.eyeLeft - fZ * e.eyeBack;
      p.yaw = -c.h - headYaw + this.peekYaw;
      p.pitch = e.eyePitchDeg * DEG + headPitch;
      p.fov = e.cockpitFov;
      p.inside = true;
    }
    return p;
  }
}
