import { describe, expect, it } from 'vitest';
import { IndicatorRelay } from '../src/audio/indicatorRelay';
import { saskatchewan } from '../src/rules/packs/saskatchewan';
import { FIXED_DT, createSim, indicatorLit, lamps, setSignal, startSim, step, toggleGear, toggleLowBeam, type Input } from '../src/sim';
import { phase0World } from '../src/world';

const newSim = () => {
  const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
  startSim(s);
  return s;
};
const input = (over: Partial<Input> = {}): Input => ({ throttle: 0, brake: 0, steer: 0, lookL: false, lookR: false, ...over });
const run = (s: ReturnType<typeof newSim>, seconds: number, i: Input = input()) => {
  for (let n = Math.round(seconds / FIXED_DT); n > 0; n--) step(s, i, FIXED_DT);
};

describe('lamps', () => {
  it('all off when the drive starts', () => {
    const l = lamps(newSim());
    expect(l).toEqual({ lowBeam: false, brake: false, reverse: false, left: false, right: false });
  });

  it('brake lamps follow the pedal', () => {
    const s = newSim();
    run(s, 0.2, input({ brake: 0.6 }));
    expect(lamps(s).brake).toBe(true);
    run(s, 0.5, input());
    expect(lamps(s).brake).toBe(false);
  });

  it('reverse lamps light in R only, not in Park or Drive', () => {
    const s = newSim();
    run(s, 0.2, input({ brake: 0.6 }));
    toggleGear(s);                      // P -> D
    expect(s.car.gear).toBe(1);
    expect(lamps(s).reverse).toBe(false);
    toggleGear(s);                      // D -> R
    expect(s.car.gear).toBe(-1);
    expect(lamps(s).reverse).toBe(true);
  });

  it('the low-beam switch toggles, and only while driving', () => {
    const s = createSim({ seed: 1, world: phase0World, rules: saskatchewan });
    toggleLowBeam(s);
    expect(s.lowBeam).toBe(false);      // not started yet
    startSim(s);
    toggleLowBeam(s);
    expect(lamps(s).lowBeam).toBe(true);
    toggleLowBeam(s);
    expect(lamps(s).lowBeam).toBe(false);
  });

  it('the indicator lights at once, then flashes at the tuned rate on its own side', () => {
    const s = newSim();
    run(s, 1.23);                       // an arbitrary moment, not on a flash boundary
    setSignal(s, 1);
    expect(indicatorLit(s)).toBe(true);
    expect(lamps(s).right).toBe(true);
    expect(lamps(s).left).toBe(false);
    // Count switch-ons over 10 s at 1.5 Hz: 15 flashes.
    const relay = new IndicatorRelay();
    relay.update(s);
    let ons = 1;
    let was = true;
    for (let n = Math.round(10 / FIXED_DT) - 1; n > 0; n--) {
      step(s, input(), FIXED_DT);
      relay.update(s);
      const lit = indicatorLit(s);
      if (lit && !was) ons++;
      was = lit;
    }
    expect(ons).toBe(15);
    expect(relay.clicks).toBe(30);      // a click at every switch on and off: the 15th off is at 9.67 s
  });

  it('cancelling the indicator puts it out, and the relay clicks off', () => {
    const s = newSim();
    const clicks: boolean[] = [];
    const relay = new IndicatorRelay((on) => clicks.push(on));
    setSignal(s, -1);
    relay.update(s);
    setSignal(s, -1);                   // pressing the same side again cancels
    relay.update(s);
    expect(indicatorLit(s)).toBe(false);
    expect(clicks).toEqual([true, false]);
  });
});
