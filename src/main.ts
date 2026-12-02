import './ui/styles.css';
import { View } from './render/view';
import { saskatchewan } from './rules/packs/saskatchewan';
import { FIXED_DT, createSim, endSim, setSignal, startSim, step, toggleGear, type SimState } from './sim';
import { byId } from './ui/dom';
import { Hud } from './ui/hud';
import { InputReader, type Action } from './ui/input';
import { hideScoreSheet, showScoreSheet } from './ui/scoreSheet';
import { phase0World } from './world';

/* Wires the pure simulation to the renderer, input and UI.
   The only place that touches wall-clock time: it turns frame time into fixed 60 Hz sim steps. */

declare global {
  interface Window {
    /** Read-only handle for the Playwright scripted drive. Not an API. */
    __rts?: { readonly sim: SimState };
  }
}

const MAX_STEPS_PER_FRAME = 6;
const world = phase0World;
const rules = saskatchewan;

const stage = byId('stage');
const canvas = byId<HTMLCanvasElement>('view');
const startBtn = byId<HTMLButtonElement>('startBtn');

/** `?seed=123` fixes the traffic and pedestrian for a repeatable drive; otherwise each test differs. */
function pickSeed(): number {
  const fromUrl = Number(new URLSearchParams(window.location.search).get('seed'));
  if (Number.isInteger(fromUrl) && fromUrl > 0) return fromUrl;
  return (Date.now() % 100000) + 1;
}

function showLoadError(message: string): void {
  const box = byId('loadError');
  box.textContent = message;
  box.hidden = false;
  startBtn.disabled = true;
}

function boot(): void {
  let view: View;
  try {
    view = new View(canvas, world);
  } catch (err) {
    console.warn('WebGL failed to start', err);
    showLoadError('This browser could not start WebGL, which the 3D view needs. Try another browser or turn on hardware acceleration.');
    return;
  }

  let sim = createSim({ seed: 1, world, rules });
  let chase = false;
  const hud = new Hud();
  const touchUI = window.matchMedia('(pointer: coarse)').matches;
  const touchPad = byId('touch');

  const input = new InputReader({
    touchPad,
    isDriving: () => sim.phase === 'driving',
    onAction: (action: Action) => {
      if (action === 'signalLeft') setSignal(sim, -1);
      else if (action === 'signalRight') setSignal(sim, 1);
      else if (action === 'toggleGear') toggleGear(sim);
      else if (action === 'toggleCamera') chase = !chase;
      else if (action === 'restart' && sim.phase !== 'ready') begin();
    },
  });

  function begin(): void {
    input.clear();
    view.reset();
    sim = createSim({ seed: pickSeed(), world, rules });
    startSim(sim);
    byId('startCard').hidden = true;
    hideScoreSheet();
    hud.show(rules.passMax);
    touchPad.hidden = !touchUI;
    canvas.focus();
  }

  function finish(): void {
    hud.hide();
    touchPad.hidden = true;
    showScoreSheet(sim);
  }

  startBtn.addEventListener('click', begin);
  byId('againBtn').addEventListener('click', begin);
  byId('endBtn').addEventListener('click', () => {
    if (sim.phase !== 'driving') return;
    endSim(sim, 'ended');
    finish();
  });

  const resize = (): void => view.resize(stage.clientWidth || 800, stage.clientHeight || 500);
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe(stage);
  resize();

  window.__rts = { get sim() { return sim; } };

  let acc = 0;
  let last = performance.now();
  function frame(now: number): void {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (sim.phase === 'driving') {
      acc += dt;
      let n = 0;
      while (acc >= FIXED_DT && n < MAX_STEPS_PER_FRAME) {
        step(sim, input.read(), FIXED_DT);
        acc -= FIXED_DT;
        n++;
      }
      if (n === MAX_STEPS_PER_FRAME) acc = 0;
      if (sim.phase !== 'driving') finish();
    }
    hud.update(sim, dt);
    view.draw(sim, { chase }, dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

boot();
