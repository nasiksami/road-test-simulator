import type { AiCar } from '../sim/types';

/* How a traffic car looks this frame, from what the sim says it is doing (R6 stage (b)). Pure: no Three.js, so it is
   unit tested. The renderer keeps one PoseState per car and turns the pose into instance matrices and lamp bits.

   Conventions (CLAUDE.md): metres, seconds, radians; x = east, z = south; heading 0 = north, positive = clockwise.
   The models face -z. Pitch is about the car's own x axis, positive = nose up; roll is about its own z axis, positive =
   right side up. Braking (ax < 0) dips the nose; a right turn (ay > 0) leans the body out to the left. */

/** Lamp bits, as the shader reads them from the instance colour's alpha. `left` and `right` are "lit this frame", so
    the renderer blinks them, not the shader. */
export const LAMP_BITS = { brake: 1, left: 2, right: 4, reverse: 8, lights: 16 } as const;

/** Indicator flash rate (Hz); lit for the first half of each cycle. */
export const INDICATOR_HZ = 1.5;

/** What the renderer needs to know about one traffic car this frame. */
export interface PoseInput {
  x: number;
  z: number;
  heading: number;
  /** Speed along the heading, m/s (negative when reversing). */
  v: number;
  /** Front wheel angle, radians, positive = to the right. */
  steer: number;
  braking: boolean;
  /** -1 left, 0 none, 1 right. */
  signal: -1 | 0 | 1;
  reverse: boolean;
  /** Tail and head lamps on (night, from R7); daytime running lamps glow regardless. */
  lights: boolean;
  /** The sim's own longitudinal and sideways acceleration (m/s²). When given, the body leans from these; otherwise
      from the change in speed and heading between frames (screenshot props). */
  ax?: number;
  ay?: number;
}

export interface PoseTuning {
  /** Body pitch per m/s² of longitudinal acceleration, radians. */
  pitchPerAccel: number;
  /** Body roll per m/s² of lateral acceleration, radians. */
  rollPerAccel: number;
  /** How fast the body follows (1/s). */
  ease: number;
  /** Most the body tips either way, radians. */
  maxTilt: number;
}

export interface PoseState {
  spin: number;
  pitch: number;
  roll: number;
  /** Last frame's speed and heading, for the accelerations. */
  v: number;
  heading: number;
  started: boolean;
}

export interface TrafficPose {
  x: number;
  z: number;
  heading: number;
  steer: number;
  /** Wheel rotation about the axle, radians (wraps). */
  spin: number;
  pitch: number;
  roll: number;
  lamps: number;
}

export const newPoseState = (): PoseState => ({ spin: 0, pitch: 0, roll: 0, v: 0, heading: 0, started: false });

/** An AI car as the sim has it (R6 stage (c1)): pitch, roll, brake lamps and indicators come from what it does. */
export function aiInput(ai: AiCar): PoseInput {
  return { x: ai.x, z: ai.z, heading: ai.h, v: ai.v, steer: ai.steer, braking: ai.braking, signal: ai.signal, reverse: false, lights: false, ax: ai.a, ay: ai.ay };
}

/** Is an indicator lit at sim time t? `phase` (0 to 1) staggers cars so they do not all blink together. */
export function indicatorLit(t: number, phase = 0): boolean {
  const cycle = t * INDICATOR_HZ + phase;
  return cycle - Math.floor(cycle) < 0.5;
}

export function lampBits(input: PoseInput, t: number, phase = 0): number {
  const blink = input.signal !== 0 && indicatorLit(t, phase);
  return (input.braking ? LAMP_BITS.brake : 0)
    | (blink && input.signal < 0 ? LAMP_BITS.left : 0)
    | (blink && input.signal > 0 ? LAMP_BITS.right : 0)
    | (input.reverse ? LAMP_BITS.reverse : 0)
    | (input.lights ? LAMP_BITS.lights : 0);
}

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Advance one car's pose by dt (real frame time is fine: this is looks only). `wheelRadius` in metres. */
export function stepPose(state: PoseState, input: PoseInput, dt: number, wheelRadius: number, tune: PoseTuning, t: number, phase = 0): TrafficPose {
  if (!state.started || dt <= 0) {
    state.started = true;
    state.v = input.v;
    state.heading = input.heading;
  }
  const yawRate = dt > 0 ? wrapAngle(input.heading - state.heading) / dt : 0;
  const ax = input.ax ?? (dt > 0 ? (input.v - state.v) / dt : 0);
  const ay = input.ay ?? input.v * yawRate;
  const follow = Math.min(1, dt * tune.ease);
  const clamp = (a: number): number => Math.max(-tune.maxTilt, Math.min(tune.maxTilt, a));
  state.pitch += (clamp(ax * tune.pitchPerAccel) - state.pitch) * follow;
  state.roll += (clamp(ay * tune.rollPerAccel) - state.roll) * follow;
  state.spin = wrapAngle(state.spin + (input.v * dt) / wheelRadius);
  state.v = input.v;
  state.heading = input.heading;
  return { x: input.x, z: input.z, heading: input.heading, steer: input.steer, spin: state.spin, pitch: state.pitch, roll: state.roll, lamps: lampBits(input, t, phase) };
}
