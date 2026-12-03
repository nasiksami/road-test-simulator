import type { SimState } from '../../sim/types';
import { rectanglesOverlap } from '../../world/parking';
import { record } from '../scoring';

const NEAR = 6;   // m: only cars this close are tested exactly

/** Automatic fail for driving into a parked car (R5 stage (d)): the player's footprint against each parked car's. */
export function detectParkedCollision(s: SimState): void {
  const c = s.car;
  const player = { x: c.x, z: c.z, heading: c.h, length: s.world.vehicle.length, width: s.world.vehicle.width };
  for (const p of s.parked) {
    if (Math.abs(p.x - c.x) > NEAR || Math.abs(p.z - c.z) > NEAR) continue;
    if (rectanglesOverlap(player, p)) {
      record(s, 'collision.parked');
      return;
    }
  }
}
