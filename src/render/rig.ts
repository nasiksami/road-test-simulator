import type { CameraTuning, Tuning } from '../config/tuning';
import type { SimState } from '../sim/types';

/* Where each game camera sits and points, as plain numbers (R3). No Three.js here, so the cameras can run in Node
   beside a replayed drive: tests/viewIndependence.test.ts checks that no view changes the sim or the score.
   The rig only reads the sim. Its own easing state lives here, never in the sim. */

export type CameraMode = 'cockpit' | 'bonnet' | 'bumper' | 'chaseNear' | 'chaseFar' | 'topDown' | 'orbit';
/** The driving cameras, in the order the camera key cycles through; number keys 1 to 6 pick them in this order.
    The orbit camera is the pause screen's and is not in the cycle. */
export const CAMERA_MODES: readonly CameraMode[] = ['cockpit', 'bonnet', 'bumper', 'chaseNear', 'chaseFar', 'topDown'];
export const CAMERA_NAMES: Record<CameraMode, string> = {
  cockpit: "Driver's seat",
  bonnet: 'Bonnet',
  bumper: 'Bumper',
  chaseNear: 'Near chase',
  chaseFar: 'Far chase',
  topDown: 'Top-down',
  orbit: 'Orbit',
};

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
  /** True when the player's car would block the view and is not drawn. */
  hideCar: boolean;
  /** Near clipping distance, m. */
  near: number;
}

/** The driver's head, radians, as in Input (yaw positive right, pitch positive up). */
export interface Head {
  yaw: number;
  pitch: number;
}

const DEG = Math.PI / 180;
/** Height on the car the chase cameras keep in frame, m. */
const CAR_AIM_HEIGHT = 0;
/** Height on the car the orbit camera turns about, m. */
const ORBIT_AIM_HEIGHT = 0.8;
const ORBIT_PITCH_MIN = 3 * (Math.PI / 180);
const ORBIT_PITCH_MAX = 80 * (Math.PI / 180);
/** A chase spring that falls further behind than this (a restart, a teleport) snaps instead, m. */
const SNAP_DISTANCE = 30;
/** Near clipping distance outside the car, m. */
const OUTSIDE_NEAR = 0.2;

function wrapAngle(a: number): number {
  return a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
}

/** Critically damped spring, solved exactly so any frame time is stable. Returns [value, velocity]. */
export function spring(value: number, velocity: number, target: number, omega: number, dt: number): [number, number] {
  const e = value - target;
  const k = (velocity + omega * e) * dt;
  const decay = Math.exp(-omega * dt);
  return [target + (e + k) * decay, (velocity - omega * k) * decay];
}

/** Smoothstep from 0 at `a` to 1 at `b`. */
function ease(x: number, a: number, b: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / Math.max(b - a, 1e-6)));
  return t * t * (3 - 2 * t);
}

/** How far the driver leans (m, forward and toward the checked side) at a head turn, from the tuning config. */
export function lean(yaw: number, k: CameraTuning): { forward: number; side: number } {
  const amount = ease(Math.abs(yaw) / DEG, k.leanStartDeg, k.leanFullDeg);
  return { forward: amount * k.leanForward, side: Math.sign(yaw) * amount * k.leanSide };
}

export class CameraRig {
  readonly pose: CameraPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 60, inside: true, hideCar: false, near: OUTSIDE_NEAR };
  /** Extra head turn (rad, positive left) in the driver's seat, for screenshots of the mirrors. The game leaves it 0. */
  peekYaw = 0;
  private mode: CameraMode | null = null;
  /** The chase camera's swing round the car (rad, positive for a right check), eased. */
  private swing = 0;
  /** Chase spring state: the heading the camera follows, and its distance behind. */
  private heading = 0;
  private headingV = 0;
  private back = 0;
  private backV = 0;
  private topHeight = -1;
  /** Orbit camera: compass bearing from the car to the camera, height angle, distance; seconds since last touched. */
  private orbitBearing = 0;
  private orbitPitch = 0;
  private orbitDist = 0;
  private orbitIdle = 0;

  /** Clear the easing when a new test starts: the next frame places every camera exactly. */
  reset(): void {
    this.mode = null;
    this.swing = 0;
  }

  /** Mouse-wheel zoom in the top-down view: positive `steps` zoom out. */
  zoom(steps: number, k: CameraTuning): void {
    const height = this.topHeight > 0 ? this.topHeight : k.topHeight;
    this.topHeight = Math.max(k.topMinHeight, Math.min(k.topMaxHeight, height * Math.pow(1.1, steps)));
  }

  /** Drag the orbit camera: pixels across turn it round the car, pixels down raise it. */
  orbitDrag(dx: number, dy: number, k: CameraTuning): void {
    this.orbitBearing -= dx * k.orbitDegPerPx * DEG;
    this.orbitPitch = Math.max(ORBIT_PITCH_MIN, Math.min(ORBIT_PITCH_MAX, this.orbitPitch + dy * k.orbitDegPerPx * DEG));
    this.orbitIdle = 0;
  }

  /** Mouse-wheel zoom for the orbit camera: positive `steps` zoom out. */
  orbitZoom(steps: number, k: CameraTuning): void {
    this.orbitDist = Math.max(k.orbitMinDist, Math.min(k.orbitMaxDist, this.orbitDist * Math.pow(1.1, steps)));
    this.orbitIdle = 0;
  }

  /** Place the camera for this frame. `dt` is real frame time, for easing only. `live` is the head as the controls
      have it this frame (smoother than the sim's 60 Hz sample); without it the sim's head is used. */
  update(mode: CameraMode, sim: SimState, tuning: Tuning, dt: number, live?: Head): CameraPose {
    const c = sim.car;
    const k = tuning.camera;
    const p = this.pose;
    const fresh = this.mode !== mode;
    this.mode = mode;
    // The head is straight ahead outside the driving phase.
    const driving = sim.phase === 'driving';
    const headYaw = driving ? (live?.yaw ?? sim.headYaw) : 0;
    const headPitch = driving ? (live?.pitch ?? sim.headPitch) : 0;
    const fX = Math.sin(c.h), fZ = -Math.cos(c.h), rX = Math.cos(c.h), rZ = Math.sin(c.h);
    p.inside = false;
    p.hideCar = false;
    p.near = OUTSIDE_NEAR;

    if (mode === 'cockpit') {
      // Driver's eye, from the tuning config: left of centre, behind the car's middle, above the road; leaning forward
      // and toward the side being checked as the head turns far round.
      const e = tuning.car;
      const l = lean(headYaw, k);
      const left = e.eyeLeft - l.side;
      const ahead = l.forward - e.eyeBack;
      p.x = c.x - rX * left + fX * ahead;
      p.y = e.eyeUp;
      p.z = c.z - rZ * left + fZ * ahead;
      p.yaw = -c.h - headYaw + this.peekYaw;
      p.pitch = e.eyePitchDeg * DEG + headPitch;
      p.fov = e.cockpitFov;
      p.inside = true;
      p.near = k.cockpitNear;
    } else if (mode === 'bonnet' || mode === 'bumper') {
      const bonnet = mode === 'bonnet';
      const forward = bonnet ? k.bonnetForward : k.bumperForward;
      p.x = c.x + fX * forward;
      p.y = bonnet ? k.bonnetUp : k.bumperUp;
      p.z = c.z + fZ * forward;
      p.yaw = -c.h - headYaw;
      p.pitch = (bonnet ? k.bonnetPitchDeg : k.bumperPitchDeg) * DEG + headPitch;
      p.fov = bonnet ? k.bonnetFov : k.bumperFov;
      p.hideCar = !bonnet || Math.abs(headYaw) > 90 * DEG;
    } else if (mode === 'chaseNear' || mode === 'chaseFar') {
      const near = mode === 'chaseNear';
      const kmh = Math.abs(c.v) * 3.6;
      const pull = Math.min(k.chasePullMax, kmh * k.chasePullPerKmh);
      const backTarget = (near ? k.nearBack : k.farBack) + pull;
      const omega = near ? k.nearSpring : k.farSpring;
      const swingTarget = Math.max(-Math.PI, Math.min(Math.PI, headYaw * k.chaseLookSwing));
      if (fresh) {
        this.heading = c.h;
        this.headingV = 0;
        this.back = backTarget;
        this.backV = 0;
        this.swing = swingTarget;
      }
      [this.heading, this.headingV] = spring(this.heading, this.headingV, this.heading + wrapAngle(c.h - this.heading), omega, dt);
      [this.back, this.backV] = spring(this.back, this.backV, backTarget, omega, dt);
      if (Math.abs(this.back - backTarget) > SNAP_DISTANCE) [this.back, this.backV] = [backTarget, 0];
      this.swing += (swingTarget - this.swing) * Math.min(1, dt * k.chaseSwingEase);

      // Behind the car; a check to the right swings it round the car's left, so it looks across the car toward the
      // right and the blind spot behind it, the car staying in the lower middle of the picture.
      const bearing = this.heading + Math.PI + this.swing;
      p.x = c.x + Math.sin(bearing) * this.back;
      p.y = near ? k.nearUp : k.farUp;
      p.z = c.z - Math.cos(bearing) * this.back;
      p.yaw = -Math.atan2(c.x - p.x, -(c.z - p.z));
      const flat = Math.hypot(c.x - p.x, c.z - p.z);
      p.fov = (near ? k.nearFov : k.farFov) + (k.chasePullMax > 0 ? (pull / k.chasePullMax) * k.chaseFovGain : 0);
      // Tip the camera so the ground under the car's middle lands chaseCarFromBottom up the picture.
      const below = Math.atan(Math.tan((p.fov * DEG) / 2) * (1 - 2 * k.chaseCarFromBottom));
      p.pitch = -Math.atan2(p.y - CAR_AIM_HEIGHT, flat) + below;
    } else if (mode === 'orbit') {
      if (fresh) {
        // Starts behind the car, a little above it.
        this.orbitBearing = c.h + Math.PI;
        this.orbitPitch = k.orbitStartPitchDeg * DEG;
        this.orbitDist = k.orbitStartDist;
        this.orbitIdle = 0;
      }
      // Turn on its own only for the part of this frame after the idle time ran out.
      const idleBefore = this.orbitIdle;
      this.orbitIdle += dt;
      const spinTime = Math.min(dt, Math.max(0, this.orbitIdle - Math.max(idleBefore, k.orbitIdleS)));
      this.orbitBearing += k.orbitIdleSpinDeg * DEG * spinTime;
      const flat = Math.cos(this.orbitPitch) * this.orbitDist;
      p.x = c.x + Math.sin(this.orbitBearing) * flat;
      p.y = ORBIT_AIM_HEIGHT + Math.sin(this.orbitPitch) * this.orbitDist;
      p.z = c.z - Math.cos(this.orbitBearing) * flat;
      p.yaw = -(this.orbitBearing + Math.PI);
      p.pitch = -this.orbitPitch;
      p.fov = k.orbitFov;
    } else {
      if (this.topHeight < 0) this.topHeight = k.topHeight;
      const height = Math.max(k.topMinHeight, Math.min(k.topMaxHeight, this.topHeight));
      // A head turn slides the view that way (a look back slides it behind the car), so the checks show here too.
      const shift = height * k.topLookShift * Math.min(1, Math.abs(headYaw) / (90 * DEG));
      const toward = c.h + headYaw;
      p.x = c.x + Math.sin(toward) * shift;
      p.y = height;
      p.z = c.z - Math.cos(toward) * shift;
      p.yaw = -c.h;   // with order YXZ and pitch straight down, the car's nose points up the picture
      p.pitch = -Math.PI / 2;
      p.fov = k.topFov;
    }
    return p;
  }
}
