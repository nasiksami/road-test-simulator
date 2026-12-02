import type { AiCar, Direction, SimState, Tick } from './types';

/* Cross traffic on the east-west through road (no stop sign for them).
   Ported unchanged from the Phase 0 prototype. M3 replaces it with lane-graph AI. */

const SPAWN_X = 165;
const DESPAWN_X = 172;
const SPAWN_CLEARANCE = 35;
const SPAWN_SPEED = 13.2;
const CAR_LENGTH_GAP = 4.8;
const MAX_BRAKE = 9.5;
const CORNER_OFFSET = 1.2;       // collision circles sit this far fore and aft of each car's centre
const COLLISION_RADIUS = 1.9;

export interface TrafficReport {
  /** AI cars that braked this tick because the player was in their path, with the deceleration needed. */
  brakedForPlayer: { car: AiCar; decel: number }[];
  /** True if an AI car and the player collided. The tick stops there. */
  collided: boolean;
}

function spawn(s: SimState, dir: Direction): void {
  const x0 = -SPAWN_X * dir;
  for (const other of s.ai) {
    if (other.dir === dir && Math.abs(other.x - x0) < SPAWN_CLEARANCE) return;
  }
  const rng = s.rng;
  s.ai.push({
    id: ++s.aiId,
    x: x0,
    z: s.world.road.laneOffset * dir,
    dir,
    v: SPAWN_SPEED,
    cruise: 12.6 + rng() * 1.8,
    hue: Math.floor(rng() * 6),
    braking: false,
    penalized: false,
  });
}

export function stepTraffic(s: SimState, tick: Tick): TrafficReport {
  const { dt, fX, fZ } = tick;
  const c = s.car;
  const rng = s.rng;
  const report: TrafficReport = { brakedForPlayer: [], collided: false };

  s.spawnE -= dt;
  s.spawnW -= dt;
  if (s.spawnE <= 0) { spawn(s, 1); s.spawnE = 6 + rng() * 7; }
  if (s.spawnW <= 0) { spawn(s, -1); s.spawnW = 6 + rng() * 7; }

  // The player's footprint along each axis.
  const extZ = 2.3 * Math.abs(Math.cos(c.h)) + 0.95 * Math.abs(Math.sin(c.h));
  const extX = 2.3 * Math.abs(Math.sin(c.h)) + 0.95 * Math.abs(Math.cos(c.h));

  for (let k = s.ai.length - 1; k >= 0; k--) {
    const o = s.ai[k] as AiCar;
    let gap = Infinity;
    let byPlayer = false;
    for (const q of s.ai) {
      if (q === o || q.dir !== o.dir) continue;
      const g = (q.x - o.x) * o.dir - CAR_LENGTH_GAP;
      if (g > -2 && g < gap) gap = g;
    }
    if (c.z - extZ < o.z + 1.5 && c.z + extZ > o.z - 1.5) {
      const gp = (c.x - o.x) * o.dir - extX - 2.3;
      if (gp > -3 && gp < 90 && gp < gap) { gap = Math.max(gp, 0); byPlayer = true; }
    }
    o.braking = false;
    if (gap < o.v * 1.2 + (o.v * o.v) / 7 + 3) {
      const need = Math.max(1, Math.min(MAX_BRAKE, (o.v * o.v) / (2 * Math.max(gap - 2, 0.3))));
      o.v = Math.max(0, o.v - need * dt);
      o.braking = true;
      if (byPlayer) report.brakedForPlayer.push({ car: o, decel: need });
    } else if (o.v < o.cruise) {
      o.v = Math.min(o.cruise, o.v + 2 * dt);
    }
    o.x += o.dir * o.v * dt;
    for (let m = -1; m <= 1; m += 2) {
      for (let n = -1; n <= 1; n += 2) {
        const ddx = (c.x + m * CORNER_OFFSET * fX) - (o.x + n * CORNER_OFFSET * o.dir);
        const ddz = (c.z + m * CORNER_OFFSET * fZ) - o.z;
        if (ddx * ddx + ddz * ddz < COLLISION_RADIUS * COLLISION_RADIUS) {
          report.collided = true;
          return report;
        }
      }
    }
    if (o.x * o.dir > DESPAWN_X) s.ai.splice(k, 1);
  }
  return report;
}
