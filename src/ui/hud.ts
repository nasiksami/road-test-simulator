import { currentHint, type HintId } from '../sim/hint';
import { indicatorLit } from '../sim/lamps';
import { gearLabel } from '../sim/vehicle';
import { MS_TO_KMH } from '../sim/math';
import type { CheckKind, MirrorId, SimEvent, SimState } from '../sim/types';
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

const OVER_LIMIT_KMH = 3;     // the speed readout turns red above limit + this
const TOAST_MS = 4200;
const VIEW_TAG_MS = 1500;
const STREET_BANNER_MS = 3500;
const MIRROR_TEXT: Record<MirrorId, string> = { rear: 'Checking rear-view mirror', left: 'Checking left mirror', right: 'Checking right mirror' };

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
  private readonly checks = [...byId('checks').querySelectorAll<HTMLElement>('[data-check]')];
  private readonly viewTag = byId('viewTag');
  private readonly banner = byId('streetBanner');
  private readonly edgeWarn = byId('edgeWarn');
  private streetName = '';
  private bannerTimer = 0;
  private viewTimer = 0;
  private seenEvents = 0;

  show(passMax: number): void {
    byId('passNote').textContent = `pass at ${passMax} or fewer`;
    this.toasts.textContent = '';
    this.seenEvents = 0;
    this.streetName = '';
    this.banner.hidden = true;
    this.edgeWarn.hidden = true;
    this.root.hidden = false;
  }

  /** Smaller cluster and check pills, for the views that show the car. */
  setCompact(compact: boolean): void {
    this.root.classList.toggle('compact', compact);
  }

  /** Hide or show the HUD without resetting it (the pause screen). */
  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  /** Name the camera for a moment after it changes. */
  showView(name: string): void {
    this.viewTag.textContent = name;
    this.viewTag.hidden = false;
    window.clearTimeout(this.viewTimer);
    this.viewTimer = window.setTimeout(() => { this.viewTag.hidden = true; }, VIEW_TAG_MS);
  }

  /** Tell the HUD which street the car is on (its short name; null or '' when it is on none or the street has no
      name). Turning onto another street shows its name for a few seconds. `hold`: leave it up (screenshots). */
  street(name: string | null, hold = false): void {
    if (!name || name === this.streetName) return;
    this.streetName = name;
    this.banner.textContent = name;
    this.banner.hidden = false;
    window.clearTimeout(this.bannerTimer);
    if (!hold) this.bannerTimer = window.setTimeout(() => { this.banner.hidden = true; }, STREET_BANNER_MS);
  }

  /** The "turn back" warning near the edge of the map. */
  edge(near: boolean): void {
    if (this.edgeWarn.hidden === near) this.edgeWarn.hidden = !near;
  }

  hide(): void {
    this.root.hidden = true;
  }

  update(sim: SimState): void {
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

    // Same flash as the dashboard arrows and the outside lamps.
    const on = indicatorLit(sim);
    this.sigL.classList.toggle('on', sim.signal === -1 && on);
    this.sigR.classList.toggle('on', sim.signal === 1 && on);

    // What the driver is looking at now, and which checks were completed in the last few seconds.
    const tag = sim.look !== 0 ? (sim.look < 0 ? 'Checking left shoulder' : 'Checking right shoulder')
      : sim.gaze ? MIRROR_TEXT[sim.gaze] : '';
    this.lookTag.hidden = tag === '';
    this.lookTag.textContent = tag;
    const last: Record<CheckKind, number> = {
      shoulderLeft: sim.lastLookL,
      shoulderRight: sim.lastLookR,
      mirrorRear: sim.lastMirror.rear,
      mirrorLeft: sim.lastMirror.left,
      mirrorRight: sim.lastMirror.right,
    };
    const now: Record<CheckKind, boolean> = {
      shoulderLeft: sim.look === -1,
      shoulderRight: sim.look === 1,
      mirrorRear: sim.gaze === 'rear',
      mirrorLeft: sim.gaze === 'left',
      mirrorRight: sim.gaze === 'right',
    };
    for (const pill of this.checks) {
      const kind = pill.dataset.check as CheckKind;
      const done = sim.t - last[kind] <= sim.tuning.driver.checkShownS;
      pill.classList.toggle('done', done);
      pill.classList.toggle('now', now[kind] && !done);
    }
  }

  private toast(ev: SimEvent): void {
    const t = el('div', ev.auto ? 'toast auto' : 'toast');
    t.appendChild(el('span', '', ev.label));
    t.appendChild(el('strong', '', ev.auto ? 'Fail' : `+${ev.pts}`));
    this.toasts.appendChild(t);
    window.setTimeout(() => t.remove(), TOAST_MS);
  }
}
