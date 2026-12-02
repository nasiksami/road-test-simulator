import { currentHint, type HintId } from '../sim/hint';
import { gearLabel } from '../sim/vehicle';
import { MS_TO_KMH } from '../sim/math';
import type { SimEvent, SimState } from '../sim/types';
import { byId, el } from './dom';

/* Examiner hint, demerit tally, speed cluster and error toasts. Reads sim state only. */

const HINT_TEXT: Record<HintId, string> = {
  selectDrive: 'The car is in Park. Hold the brake and press X to select Drive. Then signal left, check over your left shoulder, and pull out.',
  pullOut: 'Signal left, check over your left shoulder, then pull out from the curb.',
  stopAhead: 'Stop sign ahead. Stop before the white line. Yield to pedestrians and cross traffic.',
  driveNorth: 'Drive north at up to 50 km/h and keep to the right lane.',
  schoolAhead: 'Continue straight. School zone ahead: slow to 30 km/h before the sign.',
  schoolZone: 'School zone. Maximum 30 km/h.',
  pullOver: 'Signal right, check your right shoulder, and pull over to the curb at the green marker.',
};

const BLINK_PERIOD = 0.8;     // s
const OVER_LIMIT_KMH = 3;     // the speed readout turns red above limit + this
const TOAST_MS = 4200;

export class Hud {
  private readonly root = byId('hud');
  private readonly hint = byId('hint');
  private readonly kmh = byId('kmh');
  private readonly lim = byId('lim');
  private readonly cluster = byId('cluster');
  private readonly gear = byId('gear');
  private readonly pts = byId('pts');
  private readonly tally = byId('tally');
  private readonly sigL = byId('sigL');
  private readonly sigR = byId('sigR');
  private readonly lookTag = byId('lookTag');
  private readonly toasts = byId('toasts');
  private blink = 0;
  private seenEvents = 0;

  show(passMax: number): void {
    byId('passNote').textContent = `pass at ${passMax} or fewer`;
    this.toasts.textContent = '';
    this.seenEvents = 0;
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }

  /** dt is real frame time, used only for the signal blink. */
  update(sim: SimState, dt: number): void {
    while (this.seenEvents < sim.events.length) {
      const ev = sim.events[this.seenEvents++];
      if (ev) this.toast(ev);
    }
    if (sim.phase !== 'driving') return;

    const kmh = Math.abs(sim.car.v) * MS_TO_KMH;
    this.kmh.textContent = String(Math.round(kmh));
    this.lim.textContent = String(sim.limit);
    this.cluster.classList.toggle('over', kmh > sim.limit + OVER_LIMIT_KMH);
    this.gear.textContent = gearLabel(sim.car);
    this.pts.textContent = String(sim.points);
    this.tally.classList.toggle('overLimit', sim.points > sim.rules.pack.passMax);
    this.hint.textContent = HINT_TEXT[currentHint(sim)];

    this.blink = (this.blink + dt) % BLINK_PERIOD;
    const on = this.blink < BLINK_PERIOD / 2;
    this.sigL.classList.toggle('on', sim.signal === -1 && on);
    this.sigR.classList.toggle('on', sim.signal === 1 && on);

    this.lookTag.hidden = sim.look === 0;
    if (sim.look !== 0) this.lookTag.textContent = sim.look < 0 ? 'Checking left shoulder' : 'Checking right shoulder';
  }

  private toast(ev: SimEvent): void {
    const t = el('div', ev.auto ? 'toast auto' : 'toast');
    t.appendChild(el('span', '', ev.label));
    t.appendChild(el('strong', '', ev.auto ? 'Fail' : `+${ev.pts}`));
    this.toasts.appendChild(t);
    window.setTimeout(() => t.remove(), TOAST_MS);
  }
}
