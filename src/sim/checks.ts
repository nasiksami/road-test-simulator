import type { DriverTuning } from '../config/tuning';
import type { CheckKind, Input, MirrorId, SimState } from './types';

/* Shoulder and mirror checks, read from where the driver's head points (R3).
   The head angle comes in with the input, so a check is the same whichever camera the player is watching. */

const DEG = Math.PI / 180;
/** Hold times are sums of tick lengths: allow for rounding, so 21 ticks of 1/60 s make 0.35 s. */
const EPS = 1e-6;
export const MIRROR_IDS: readonly MirrorId[] = ['rear', 'left', 'right'];
const MIRROR_KIND: Record<MirrorId, CheckKind> = { rear: 'mirrorRear', left: 'mirrorLeft', right: 'mirrorRight' };

/** Angle (radians) between two gaze directions given as head yaw and pitch. */
function angleBetween(yawA: number, pitchA: number, yawB: number, pitchB: number): number {
  const dot = Math.cos(pitchA) * Math.cos(pitchB) * Math.cos(yawA - yawB) + Math.sin(pitchA) * Math.sin(pitchB);
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

/** The mirror the head is pointed at, within the check cone, or null. The nearest wins if cones overlap. */
export function gazeAt(yaw: number, pitch: number, d: DriverTuning): MirrorId | null {
  const where: Record<MirrorId, [number, number]> = {
    rear: [d.mirrorRearYawDeg, d.mirrorRearPitchDeg],
    left: [d.mirrorLeftYawDeg, d.mirrorLeftPitchDeg],
    right: [d.mirrorRightYawDeg, d.mirrorRightPitchDeg],
  };
  let best: MirrorId | null = null;
  let bestAngle = d.mirrorCheckConeDeg * DEG;
  for (const id of MIRROR_IDS) {
    const [y, p] = where[id];
    const a = angleBetween(yaw, pitch, y * DEG, p * DEG);
    if (a <= bestAngle) {
      best = id;
      bestAngle = a;
    }
  }
  return best;
}

/** Track the head for one tick: shoulder checks (scored by the pull-out and pull-over rules) and mirror checks
    (recorded only, until score sheet v2). Each completed check is logged once, when its hold time is reached. */
export function updateHeadChecks(s: SimState, inp: Input, dt: number): void {
  const d = s.tuning.driver;
  const yaw = Number.isFinite(inp.headYaw) ? inp.headYaw : 0;
  const pitch = Number.isFinite(inp.headPitch) ? inp.headPitch : 0;
  s.headYaw = yaw;
  s.headPitch = pitch;

  const turned = d.shoulderCheckDeg * DEG;
  s.look = yaw <= -turned ? -1 : yaw >= turned ? 1 : 0;
  const shoulder = (held: boolean, hold: number, kind: CheckKind): number => {
    if (!held) return 0;
    const next = hold + dt;
    if (next >= d.shoulderCheckHoldS - EPS) {
      if (hold < d.shoulderCheckHoldS - EPS) s.checks.push({ kind, t: s.t });
      if (kind === 'shoulderLeft') s.lastLookL = s.t;
      else s.lastLookR = s.t;
    }
    return next;
  };
  s.holdL = shoulder(s.look === -1, s.holdL, 'shoulderLeft');
  s.holdR = shoulder(s.look === 1, s.holdR, 'shoulderRight');

  // A head turned far enough for a shoulder check is looking past the door mirror, not into it.
  const gaze = s.look === 0 ? gazeAt(yaw, pitch, d) : null;
  const before = gaze !== null && gaze === s.gaze ? s.gazeHold : 0;
  s.gaze = gaze;
  s.gazeHold = gaze === null ? 0 : before + dt;
  if (gaze !== null && s.gazeHold >= d.mirrorCheckHoldS - EPS) {
    if (before < d.mirrorCheckHoldS - EPS) s.checks.push({ kind: MIRROR_KIND[gaze], t: s.t });
    s.lastMirror[gaze] = s.t;
  }
}
