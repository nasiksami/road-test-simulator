import type { SimState } from './types';

/* Which of the car's lamps are lit. Pure: the renderer, the instrument panel and the indicator relay (sound) all read
   this, so the dashboard arrows, the outside lamps and the relay click stay in step. */

/** Brake lamps light above this much brake pedal (0 to 1). */
const BRAKE_LAMP_PEDAL = 0.05;

export interface Lamps {
  /** Low-beam headlights, which also light the tail lamps and front position lamps. */
  lowBeam: boolean;
  brake: boolean;
  reverse: boolean;
  /** The left and right indicators, in their on half of the flash. */
  left: boolean;
  right: boolean;
}

/** True in the lit half of the indicator's flash. The first flash starts the moment the stalk is moved. */
export function indicatorLit(s: SimState): boolean {
  if (s.signal === 0) return false;
  const halfPeriods = (s.t - s.sigT) * s.tuning.vehicle.indicatorHz * 2;
  return Math.floor(halfPeriods + 1e-6) % 2 === 0;
}

export function lamps(s: SimState): Lamps {
  const flash = indicatorLit(s);
  return {
    lowBeam: s.lowBeam,
    brake: s.brake > BRAKE_LAMP_PEDAL,
    reverse: !s.car.park && s.car.gear === -1,
    left: flash && s.signal === -1,
    right: flash && s.signal === 1,
  };
}
