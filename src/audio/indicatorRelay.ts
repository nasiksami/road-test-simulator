import { indicatorLit } from '../sim/lamps';
import type { SimState } from '../sim/types';

/* The indicator's flasher relay: calls `click(on)` each time the indicator lamps switch on or off, which is when a
   real car's relay clicks. This is the hook the indicator sound attaches to in R4; until then nothing plays. */
export class IndicatorRelay {
  private lit = false;
  /** Clicks so far, for tests and the e2e check. */
  clicks = 0;

  constructor(private readonly click: (on: boolean) => void = () => undefined) {}

  /** Call after every sim tick. */
  update(s: SimState): void {
    const lit = indicatorLit(s);
    if (lit === this.lit) return;
    this.lit = lit;
    this.clicks++;
    this.click(lit);
  }

  reset(): void {
    this.lit = false;
    this.clicks = 0;
  }
}
