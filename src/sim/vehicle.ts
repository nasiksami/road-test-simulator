import type { VehicleTuning } from '../config/tuning';
import { clamp, wrapAngle } from './math';
import type { Car, Input } from './types';

/* Vehicle model: a dynamic bicycle model (one front and one rear tyre) with a simple automatic
   drivetrain. Every number comes from the tuning config, so the F1 panel can change it live.

   Axes in the car's frame: u = forward speed, vy = sideways speed (positive to the right),
   r = yaw rate (positive clockwise, i.e. turning right), delta = road-wheel angle (positive right).
   The car's position is its centre of gravity. */

/** Distance from the car's reference point to the front bumper. */
export const FRONT_OFFSET = 2.2;

const G = 9.81;
const AIR_DENSITY = 1.2;
const SUBSTEPS = 4;
const DEG = Math.PI / 180;
const RPM_PER_RAD_S = 60 / (2 * Math.PI);
const HOLD_SPEED = 0.02;         // m/s, below this the brakes can hold the car still
const SHIFT_LOCKOUT = 0.6;       // s between gear changes, to stop hunting
const SHIFT_THROTTLE_TAU = 0.6;  // s, smoothing of the throttle the gearbox reacts to
const GEAR_COUNT = 4;

export function newCar(x: number, z: number, heading: number): Car {
  return {
    x, z, h: heading, v: 0, vy: 0, r: 0,
    steer: 0, steerAngle: 0,
    gear: 1, park: false, gearNum: 1, rpm: 0, throttle: 0, shiftThrottle: 0, shiftCut: 0, shiftLock: 0,
    ax: 0, ay: 0,
  };
}

function smoothstep(lo: number, hi: number, x: number): number {
  if (hi <= lo) return x >= hi ? 1 : 0;
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function gearRatio(c: Car, t: VehicleTuning): number {
  if (c.gear === -1) return t.reverseRatio;
  return [t.gear1, t.gear2, t.gear3, t.gear4][c.gearNum - 1] ?? t.gear1;
}

/** Understeer gradient in rad per m/s^2: how much extra steer angle a given cornering load needs. */
export function understeerGradient(t: VehicleTuning): number {
  const L = t.cgToFront + t.cgToRear;
  return (t.mass * (t.cgToRear * t.corneringRear - t.cgToFront * t.corneringFront)) / (L * t.corneringFront * t.corneringRear);
}

/** The largest road-wheel angle full steering input asks for at this speed (rad). */
export function steerLimit(speed: number, t: VehicleTuning): number {
  const L = t.cgToFront + t.cgToRear;
  const u2 = Math.max(speed * speed, 0.01);
  const forCornering = ((L + Math.max(0, understeerGradient(t)) * u2) * t.latAccelCmd) / u2;
  return Math.min(t.maxSteerDeg * DEG, forCornering);
}

function substep(c: Car, th: number, br: number, st: number, t: VehicleTuning, h: number): number {
  const m = t.mass, a = t.cgToFront, b = t.cgToRear, L = a + b;
  const speed = Math.abs(c.v);
  const loadFront = (m * G * b) / L, loadRear = (m * G * a) / L;

  // ---- steering: follow the input at a limited rate; unwinding toward centre is helped by self-centring
  const dMax = t.maxSteerDeg * DEG;
  const target = st * steerLimit(speed, t);
  const diff = target - c.steerAngle;
  const unwinding = c.steerAngle !== 0 && diff * c.steerAngle < 0;
  const rate = (t.steerRateDeg + (unwinding ? t.selfCentreBaseDeg + t.selfCentrePerSpeedDeg * speed : 0)) * DEG;
  c.steerAngle += clamp(diff, -rate * h, rate * h);
  c.steer = c.steerAngle / dMax;
  const delta = c.steerAngle;

  // ---- engine and gearbox
  c.throttle += (th - c.throttle) * Math.min(1, h / Math.max(t.throttleLag, 1e-3));
  c.shiftThrottle += (th - c.shiftThrottle) * Math.min(1, h / SHIFT_THROTTLE_TAU);
  c.shiftCut = Math.max(0, c.shiftCut - h);
  c.shiftLock = Math.max(0, c.shiftLock - h);

  let overall = gearRatio(c, t) * t.finalDrive;
  let wheelRpm = (speed / t.wheelRadius) * overall * RPM_PER_RAD_S;
  if (c.gear === 1 && c.shiftLock === 0) {
    const upAt = lerp(t.upshiftRpmLight, t.upshiftRpmFull, c.shiftThrottle);
    const downAt = lerp(t.downshiftRpmLight, t.downshiftRpmFull, c.shiftThrottle);
    let shifted = false;
    if (wheelRpm > upAt && c.gearNum < GEAR_COUNT) { c.gearNum++; shifted = true; }
    else if (wheelRpm < downAt && c.gearNum > 1) { c.gearNum--; shifted = true; }
    if (shifted) {
      c.shiftCut = t.shiftTime;
      c.shiftLock = SHIFT_LOCKOUT;
      overall = gearRatio(c, t) * t.finalDrive;
      wheelRpm = (speed / t.wheelRadius) * overall * RPM_PER_RAD_S;
    }
  }
  // The torque converter lets the engine rev above wheel speed when pulling away.
  const stall = t.idleRpm + c.throttle * (t.stallRpm - t.idleRpm);
  c.rpm = clamp(Math.max(wheelRpm, stall), t.idleRpm, t.redlineRpm);
  const off = (c.rpm - t.peakTorqueRpm) / t.peakTorqueRpm;
  const torque = wheelRpm >= t.redlineRpm ? 0 : t.peakTorque * Math.max(0, 1 - t.torqueFalloff * off * off);
  const throttleForce = c.shiftCut > 0 ? 0 : (c.throttle * torque * overall * t.efficiency) / t.wheelRadius;

  // Creep: with no pedals the car settles at creepSpeed on level ground.
  const rollForce = t.rollingResistance * m * G;
  const creepFade = (t.creepSpeedKmh / 3.6) / (1 - Math.min(0.9, rollForce / Math.max(t.creepForce, 1)));
  const alongGear = Math.max(0, c.v * c.gear);
  const creepForce = creepFade > 0 ? t.creepForce * Math.max(0, 1 - alongGear / creepFade) * (1 - c.throttle) : 0;

  // Front-wheel drive: the driven axle cannot push harder than its grip.
  const driveForce = c.gear * Math.min(throttleForce + creepForce, t.grip * loadFront);

  // ---- brakes and resistance (both capped by what the tyres can hold)
  const brakeForce = Math.min(Math.pow(br, t.brakeExponent) * t.maxBrakeDecel * m, t.grip * m * G);
  const resist = brakeForce + rollForce;
  const drag = 0.5 * AIR_DENSITY * t.dragArea * c.v * c.v;

  // ---- lateral: tyre model at speed, pure rolling (kinematic) when slow or reversing
  const usage = Math.min(1, Math.abs(Math.abs(driveForce) - brakeForce) / (t.grip * m * G));
  const latShare = Math.max(t.gripUnderBraking, Math.sqrt(1 - usage * usage));
  const w = c.v <= 0 ? 0 : smoothstep(t.blendStart, t.blendEnd, c.v);
  const rKin = (c.v * Math.tan(delta)) / L;
  const vyKin = b * rKin;
  let coupling = 0;
  if (w > 0) {
    const slipF = delta - Math.atan2(c.vy + a * c.r, c.v);
    const slipR = -Math.atan2(c.vy - b * c.r, c.v);
    const capF = t.grip * loadFront * latShare, capR = t.grip * loadRear * latShare;
    const fyF = clamp(t.corneringFront * slipF, -capF, capF);
    const fyR = clamp(t.corneringRear * slipR, -capR, capR);
    const cosD = Math.cos(delta);
    const latAccel = (fyF * cosD + fyR) / m;
    const vyDyn = c.vy + (latAccel - c.v * c.r) * h;
    const rDyn = c.r + ((a * fyF * cosD - b * fyR) / t.yawInertia) * h;
    coupling = c.vy * c.r * w;
    c.vy = lerp(vyKin, vyDyn, w);
    c.r = lerp(rKin, rDyn, w);
    c.ay = lerp(c.v * rKin, latAccel, w);
  } else {
    c.vy = vyKin;
    c.r = rKin;
    c.ay = c.v * rKin;
  }

  // ---- longitudinal
  if (speed < HOLD_SPEED && Math.abs(driveForce) <= resist) {
    c.v = 0;
  } else {
    c.v += (driveForce / m + coupling) * h;
    const dec = ((resist + drag) / m) * h;
    if (Math.abs(c.v) <= dec) c.v = 0;
    else c.v -= Math.sign(c.v) * dec;
  }

  // ---- move
  c.h = wrapAngle(c.h + c.r * h);
  const fX = Math.sin(c.h), fZ = -Math.cos(c.h);
  const rX = Math.cos(c.h), rZ = Math.sin(c.h);
  c.x += (fX * c.v + rX * c.vy) * h;
  c.z += (fZ * c.v + rZ * c.vy) * h;
  return Math.hypot(c.v, c.vy) * h;
}

/** What the gear display shows: P, R, or D with the current forward gear. */
export function gearLabel(c: Car): string {
  if (c.park) return 'P';
  return c.gear === 1 ? `D${c.gearNum}` : 'R';
}

/** In Park the car is held still. The engine still answers the throttle and the wheels still steer. */
function stepParked(c: Car, th: number, st: number, t: VehicleTuning, dt: number): void {
  const rate = t.steerRateDeg * DEG * dt;
  c.steerAngle += clamp(st * t.maxSteerDeg * DEG - c.steerAngle, -rate, rate);
  c.steer = c.steerAngle / (t.maxSteerDeg * DEG);
  c.throttle += (th - c.throttle) * Math.min(1, dt / Math.max(t.throttleLag, 1e-3));
  c.shiftThrottle = 0;
  c.rpm = t.idleRpm + c.throttle * (t.redlineRpm - t.idleRpm) * 0.6;
  c.v = 0; c.vy = 0; c.r = 0; c.ax = 0; c.ay = 0;
  c.gearNum = 1;
}

/** Advance the car by one tick. Returns the distance travelled. */
export function stepVehicle(c: Car, inp: Input, t: VehicleTuning, dt: number): number {
  const th = clamp(inp.throttle || 0, 0, 1);
  const br = clamp(inp.brake || 0, 0, 1);
  const st = clamp(inp.steer || 0, -1, 1);
  if (c.park) {
    stepParked(c, th, st, t, dt);
    return 0;
  }
  const before = c.v;
  const h = dt / SUBSTEPS;
  let distance = 0;
  for (let i = 0; i < SUBSTEPS; i++) distance += substep(c, th, br, st, t, h);
  c.ax = (c.v - before) / dt;
  return distance;
}
