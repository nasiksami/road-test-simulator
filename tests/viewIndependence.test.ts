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

describe('chase camera and the head turn', () => {
  const DEG = Math.PI / 180;
  const sim = (): SimState => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
    startSim(s);
    return s;
  };

  it('sits behind the car, facing the way it faces, with the head straight ahead', () => {
    const s = sim();
    const pose = new CameraRig().update('chase', s, s.tuning, 1 / 60);
    expect(pose.z - s.car.z).toBeCloseTo(s.tuning.camera.chaseBack, 6);   // heading north: behind is south (+z)
    expect(pose.x).toBeCloseTo(s.car.x, 6);
    expect(pose.yaw).toBeCloseTo(-s.car.h, 6);
  });

  it('a right shoulder check swings it round to the right front, looking back down the right side', () => {
    const s = sim();
    s.headYaw = 75 * DEG;
    const rig = new CameraRig();
    for (let i = 0; i < 120; i++) rig.update('chase', s, s.tuning, 1 / 60);
    const pose = rig.pose;
    expect(pose.x).toBeGreaterThan(s.car.x + 4);   // east of the car: its right
    expect(pose.z).toBeLessThan(s.car.z);          // north of the car: ahead of it
    // Facing between south and south-east: Three.js yaw for compass bearing B is -B.
    const bearing = ((-pose.yaw / DEG) % 360 + 360) % 360;
    expect(bearing).toBeGreaterThan(180);
    expect(bearing).toBeLessThan(270);
  });
});
