import { describe, expect, it } from 'vitest';
import { defaultTuning } from '../src/config/tuning';
import { CAMERA_MODES, CameraRig, type CameraMode } from '../src/render/rig';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { createSim, startSim, step, toggleGear, setSignal, FIXED_DT, type SimState } from '../src/sim';
import { phase0World } from '../src/world';
import { runDrive } from './drivers';

/* Changing view must never affect scoring or the sim. The camera rig is the part of the renderer that reads the sim
   every frame to place the camera; here it runs beside a replayed drive in every view, and the drives must come out
   identical, events and points included. */

function snapshot(s: SimState): unknown {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { rng, world, rules, ...rest } = s;
  return JSON.parse(JSON.stringify(rest));
}

/** Replay the careful driver's input log (with its signal and gear presses) while the rig follows in `mode`. */
function replayIn(mode: CameraMode | 'none'): { sim: SimState; poses: number } {
  const original = runDrive(4, 'careful');
  const s = createSim({ seed: 4, world: phase0World, rules: saskatchewan });
  startSim(s);
  const rig = new CameraRig();
  let poses = 0;
  original.inputs.forEach((inp, i) => {
    if (original.gearPresses.includes(i)) toggleGear(s);
    const signal = original.signals[i];
    if (signal !== undefined) setSignal(s, signal);
    step(s, inp, FIXED_DT);
    if (mode === 'none') return;
    // Several frames per tick and one frame of a whole second, as a slow or fast display would give.
    for (const dt of i % 97 === 0 ? [1] : [1 / 144, 1 / 144]) {
      const before = i % 120 === 0 ? JSON.stringify(snapshot(s)) : '';
      const pose = rig.update(mode, s, s.tuning, dt);
      if (before) expect(JSON.stringify(snapshot(s))).toBe(before);
      expect(Number.isFinite(pose.x + pose.y + pose.z + pose.yaw + pose.pitch + pose.fov)).toBe(true);
      poses++;
    }
  });
  return { sim: s, poses };
}

describe('view independence', () => {
  it('the replay without any camera matches the original drive', () => {
    const original = runDrive(4, 'careful').sim;
    expect(snapshot(replayIn('none').sim)).toEqual(snapshot(original));
    expect(original.events).toEqual([]);
    expect(original.checks.length).toBeGreaterThan(0);
  });

  it.each(CAMERA_MODES)('the same input log gives the same drive and score in the %s view', (mode) => {
    const reference = snapshot(replayIn('none').sim);
    const { sim, poses } = replayIn(mode);
    expect(poses).toBeGreaterThan(1000);
    expect(snapshot(sim)).toEqual(reference);
  });

  it('switching view every second mid-drive changes nothing either', () => {
    const reference = snapshot(replayIn('none').sim);
    const original = runDrive(4, 'careful');
    const s = createSim({ seed: 4, world: phase0World, rules: saskatchewan, tuning: defaultTuning() });
    startSim(s);
    const rig = new CameraRig();
    original.inputs.forEach((inp, i) => {
      if (original.gearPresses.includes(i)) toggleGear(s);
      const signal = original.signals[i];
      if (signal !== undefined) setSignal(s, signal);
      step(s, inp, FIXED_DT);
      rig.update(CAMERA_MODES[Math.floor(i / 60) % CAMERA_MODES.length]!, s, s.tuning, FIXED_DT);
    });
    expect(snapshot(s)).toEqual(reference);
  });
});

describe('cameras', () => {
  const DEG = Math.PI / 180;
  const sim = (): SimState => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
    startSim(s);
    return s;
  };
  /** Compass bearing (degrees, 0 = north, clockwise) the pose looks along. Three.js yaw for bearing B is -B. */
  const bearingOf = (yaw: number): number => (((-yaw / DEG) % 360) + 360) % 360;
  /** Compass bearing from the camera to the car. */
  const toCar = (s: SimState, x: number, z: number): number => (((Math.atan2(s.car.x - x, -(s.car.z - z)) / DEG) % 360) + 360) % 360;

  it('the chase views sit behind the car and keep it a third up the picture, in the middle', () => {
    const s = sim();
    for (const mode of ['chaseNear', 'chaseFar'] as const) {
      const pose = new CameraRig().update(mode, s, s.tuning, 1 / 60);
      const back = mode === 'chaseNear' ? s.tuning.camera.nearBack : s.tuning.camera.farBack;
      expect(pose.z - s.car.z).toBeCloseTo(back, 6);   // heading north: behind is south (+z)
      expect(pose.x).toBeCloseTo(s.car.x, 6);
      expect(bearingOf(pose.yaw)).toBeCloseTo(0, 6);
      // The ground under the car's middle lands one third up the picture: project it with the camera's tilt.
      const below = Math.atan2(pose.y, back) + pose.pitch;   // angle under the picture's middle
      const fromBottom = (1 - Math.tan(below) / Math.tan((pose.fov * DEG) / 2)) / 2;
      expect(fromBottom).toBeCloseTo(s.tuning.camera.chaseCarFromBottom, 6);
    }
  });

  it.each([['right', 105, 1], ['left', -105, -1]] as const)(
    'a %s check swings the chase camera round so it looks across the car toward that side, car still centred',
    (_side, yawDeg, sign) => {
      const s = sim();
      s.headYaw = yawDeg * DEG;
      const rig = new CameraRig();
      rig.update('chaseNear', s, s.tuning, 1 / 60);   // enters the view with the head already turned
      s.headYaw = 0;
      rig.update('chaseNear', s, s.tuning, 1 / 60);
      s.headYaw = yawDeg * DEG;
      for (let i = 0; i < 120; i++) rig.update('chaseNear', s, s.tuning, 1 / 60);
      const pose = rig.pose;
      // The camera is on the far side from the check, ahead of the car...
      expect(Math.sign(s.car.x - pose.x)).toBe(sign);
      expect(pose.z).toBeLessThan(s.car.z);
      // ...looking straight at the car, so the car stays in the middle across the picture.
      expect(bearingOf(pose.yaw)).toBeCloseTo(toCar(s, pose.x, pose.z), 6);
      // and beyond it, toward the checked side and behind (south-east for a right check, south-west for left).
      const look = bearingOf(pose.yaw);
      const [lo, hi] = sign > 0 ? [90, 180] : [180, 270];
      expect(look).toBeGreaterThan(lo);
      expect(look).toBeLessThan(hi);
    });

  it('the chase camera follows a turn on a spring, and pulls back with speed', () => {
    const s = sim();
    const rig = new CameraRig();
    rig.update('chaseFar', s, s.tuning, 1 / 60);
    s.car.h = 90 * DEG;
    rig.update('chaseFar', s, s.tuning, 1 / 60);
    expect(bearingOf(rig.pose.yaw)).toBeLessThan(10);       // lags at first
    for (let i = 0; i < 180; i++) rig.update('chaseFar', s, s.tuning, 1 / 60);
    expect(bearingOf(rig.pose.yaw)).toBeCloseTo(90, 1);     // settled within 3 s
    s.car.v = 100 / 3.6;
    for (let i = 0; i < 300; i++) rig.update('chaseFar', s, s.tuning, 1 / 60);
    const k = s.tuning.camera;
    expect(Math.hypot(rig.pose.x - s.car.x, rig.pose.z - s.car.z)).toBeCloseTo(k.farBack + k.chasePullMax, 2);
    expect(rig.pose.fov).toBeCloseTo(k.farFov + k.chaseFovGain, 6);
  });

  it('the top-down view looks straight down with the car pointing up the picture, and zooms between its limits', () => {
    const s = sim();
    s.car.h = 30 * DEG;
    const rig = new CameraRig();
    const pose = rig.update('topDown', s, s.tuning, 1 / 60);
    expect(pose.pitch).toBeCloseTo(-Math.PI / 2, 9);
    expect(bearingOf(pose.yaw)).toBeCloseTo(30, 6);   // the picture's up is the car's forward
    expect(pose.y).toBe(s.tuning.camera.topHeight);
    for (let i = 0; i < 50; i++) rig.zoom(1, s.tuning.camera);
    expect(rig.update('topDown', s, s.tuning, 1 / 60).y).toBe(s.tuning.camera.topMaxHeight);
    for (let i = 0; i < 50; i++) rig.zoom(-1, s.tuning.camera);
    expect(rig.update('topDown', s, s.tuning, 1 / 60).y).toBe(s.tuning.camera.topMinHeight);
  });

  it('the orbit camera starts behind the car, turns when dragged, zooms within its limits, and turns slowly when idle', () => {
    const s = sim();
    const k = s.tuning.camera;
    const rig = new CameraRig();
    const before = JSON.stringify(snapshot(s));
    let pose = rig.update('orbit', s, s.tuning, 1 / 60);
    expect(Math.hypot(pose.x - s.car.x, pose.y - 0.8, pose.z - s.car.z)).toBeCloseTo(k.orbitStartDist, 6);
    expect(pose.z).toBeGreaterThan(s.car.z);                       // behind (south of) a north-facing car
    expect(bearingOf(pose.yaw)).toBeCloseTo(toCar(s, pose.x, pose.z), 6);
    rig.orbitDrag(300, 0, k);              // 300 px right at 0.3°/px: 90° round, to the car's east side, looking west
    pose = rig.update('orbit', s, s.tuning, 1 / 60);
    expect(pose.x).toBeGreaterThan(s.car.x + 5);
    expect(bearingOf(pose.yaw)).toBeCloseTo(270, 4);
    for (let i = 0; i < 40; i++) rig.orbitZoom(1, k);
    pose = rig.update('orbit', s, s.tuning, 1 / 60);
    expect(Math.hypot(pose.x - s.car.x, pose.y - 0.8, pose.z - s.car.z)).toBeCloseTo(k.orbitMaxDist, 6);
    for (let i = 0; i < 40; i++) rig.orbitZoom(-1, k);
    pose = rig.update('orbit', s, s.tuning, 1 / 60);
    expect(Math.hypot(pose.x - s.car.x, pose.y - 0.8, pose.z - s.car.z)).toBeCloseTo(k.orbitMinDist, 6);
    const still = bearingOf(rig.update('orbit', s, s.tuning, k.orbitIdleS / 2).yaw);
    expect(bearingOf(rig.update('orbit', s, s.tuning, k.orbitIdleS / 2 - 0.1).yaw)).toBeCloseTo(still, 6);
    // Idle time is now just short of the limit; the next second turns it for all but 0.1 s of it (less the 2 ticks above).
    const spun = bearingOf(rig.update('orbit', s, s.tuning, 1).yaw) - still;
    expect(spun).toBeGreaterThan(k.orbitIdleSpinDeg * 0.85);
    expect(spun).toBeLessThan(k.orbitIdleSpinDeg * 0.95);
    expect(JSON.stringify(snapshot(s))).toBe(before);
  });

  it('the bumper view hides the car; the bonnet view hides it only when looking back past 90°', () => {
    const s = sim();
    const rig = new CameraRig();
    expect(rig.update('bumper', s, s.tuning, 1 / 60).hideCar).toBe(true);
    expect(rig.update('bonnet', s, s.tuning, 1 / 60).hideCar).toBe(false);
    s.headYaw = 160 * DEG;
    expect(rig.update('bonnet', s, s.tuning, 1 / 60).hideCar).toBe(true);
    expect(rig.update('cockpit', s, s.tuning, 1 / 60).inside).toBe(true);
  });

  it("the driver leans forward and toward the checked side as the head turns past 45°", () => {
    const s = sim();
    const rig = new CameraRig();
    const k = s.tuning.camera;
    const at = (deg: number) => ({ ...rig.update('cockpit', s, s.tuning, 1 / 60, { yaw: deg * DEG, pitch: 0 }) });
    const ahead = at(0), mild = at(40), left = at(-105), right = at(105);
    expect([mild.x, mild.z]).toEqual([ahead.x, ahead.z]);   // no lean below 45°
    // Heading north: forward is -z, the car's left is -x.
    expect(ahead.z - left.z).toBeCloseTo(k.leanForward, 6);
    expect(ahead.x - left.x).toBeCloseTo(k.leanSide, 6);
    expect(ahead.z - right.z).toBeCloseTo(k.leanForward, 6);
    expect(right.x - ahead.x).toBeCloseTo(k.leanSide, 6);
    const half = at(-75);
    expect(ahead.z - half.z).toBeGreaterThan(0);
    expect(ahead.z - half.z).toBeLessThan(k.leanForward);
  });

  it('the camera follows the live head between sim ticks; the sim keeps its own 60 Hz sample', () => {
    const s = sim();
    s.headYaw = 10 * DEG;
    const rig = new CameraRig();
    const live = rig.update('cockpit', s, s.tuning, 1 / 144, { yaw: 13 * DEG, pitch: 2 * DEG });
    expect(bearingOf(live.yaw)).toBeCloseTo(13, 6);
    expect(s.headYaw).toBeCloseTo(10 * DEG, 12);
    expect(bearingOf(rig.update('cockpit', s, s.tuning, 1 / 144).yaw)).toBeCloseTo(10, 6);
  });
});
