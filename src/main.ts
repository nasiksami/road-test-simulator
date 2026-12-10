import './ui/styles.css';
import { buildStreetLaneGraph } from './world/streetLaneGraph';
import { streetTrafficMap } from './sim/streetTraffic';
import { trafficMapFor } from './sim/trafficMap';
import { buildStreetSurface } from './world/streetSurface';
import { streetParkedCars } from './world/streetScenery';
import { streetSolids, townSolids } from './world/solids';
import { Minimap } from './ui/minimap';
import { makeBoundary } from './sim/boundary';
import { streetNameIndex, streetNameLabels } from './world/streetNames';
import { formatMarks, loadMarks, makeMark, saveMarks } from './ui/marks';
import { CUSTOM, HIGH, applyPreset, gpuClass, gpuLabel, matchingPreset, parsePreset, type PresetIndex } from './config/quality';
import { BOOKMARK_SEED, findBookmark, type Bookmark } from './render/bookmarks';
import type { Tuning } from './config/tuning';
import { CAMERA_MODES, CAMERA_NAMES, type CameraMode } from './render/rig';
import { View, type ViewOptions } from './render/view';
import { saskatchewan } from './rules/packs/saskatchewan';
import { FIXED_DT, MS_TO_KMH, NO_INPUT, createSim, endSim, setSignal, startSim, step, toggleGear, toggleLowBeam, type SimState } from './sim';
import { GameAudio, type AudioDebug } from './audio/gameAudio';
import { IndicatorRelay } from './audio/indicatorRelay';
import { buildAmbienceMap } from './audio/soundModel';
import { DebugPanel, loadTuning } from './ui/debugPanel';
import { byId } from './ui/dom';
import { Hud } from './ui/hud';
import { InputReader, type Action } from './ui/input';
import { QualityControl } from './ui/qualityControl';
import { benchReport } from './ui/benchReport';
import { PerfLog, RouteFollower, heapMb, type PerfRecording } from './ui/perfRun';
import { hideScoreSheet, showScoreSheet } from './ui/scoreSheet';
import { aiObb, obbOverlap } from './sim/traffic';
import { phase0World } from './world';
import type { StreetWorld } from './world/streetWorld';

/* Wires the pure simulation to the renderer, input and UI.
   The only place that touches wall-clock time: it turns frame time into fixed 60 Hz sim steps. */

declare global {
  interface Window {
    /** Read-only handle for the Playwright scripted drive. Not an API. */
    __rts?: { readonly sim: SimState; readonly audio: AudioDebug; readonly draw: { calls: number; triangles: number; shadowTriangles: number; mirrors: Record<string, number> }; readonly quality: Readonly<Record<string, number>>; readonly street: { tiles: number; meshes: number; triangles: number } | null; readonly relayClicks: number; readonly tuning: Readonly<Tuning>; showCar(visible: boolean): void; mouseLook(dx: number, dy: number): void; recentre(): void; advance(seconds: number): number; manual(on: boolean): void; perf?: { place(x: number, z: number, h: number): void; drive(kmh: number): void; readonly driving: boolean; readonly travelled: number; start(): void; stop(): PerfRecording; resolution(): unknown; gpu: string }; film?: { drive(kmh: number, fromMetres: number): void; frame(ticks: number, mode: string | null, draw: boolean): { x: number; z: number; v: number; t: number; phase: string; events: number } } };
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

/** Numbers from a comma-separated URL value, or undefined unless there are exactly `count` finite ones. */
function numbers(value: string | null, count: number): number[] | undefined {
  const list = value?.split(',').map(Number);
  return list?.length === count && list.every(Number.isFinite) ? list : undefined;
}

/** Extras for looking closely at a bookmark (screenshots only; the game never uses them):
    &view=bonnet picks a game camera, &head=-105 turns the driver's head (degrees, positive right),
    &player=x,z,headingDeg moves the player's car, &prop=x,z,headingDeg[;x,z,headingDeg] parks traffic cars. */
interface ShotExtras {
  view?: CameraMode;
  headDeg: number;
  player?: { x: number; z: number; h: number };
  props: { x: number; z: number; h: number }[];
  /** Ticks of full throttle in Drive, straight on, after the car is placed (a pull-out caught mid-way). */
  go: number;
  /** Steering held during `go` (-1 to 1), at part throttle: a turn caught mid-way. */
  steer: number;
  /** Ticks of `go` driven straight before the steering goes on. */
  steerAfter: number;
  /** Show the HUD with the minimap on a bookmark (which otherwise has no HUD). */
  minimap: boolean;
}
function shotExtrasFromUrl(): ShotExtras {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view') as CameraMode | null;
  const place = (v: string | null) => {
    const n = numbers(v, 3);
    return n ? { x: n[0]!, z: n[1]!, h: (n[2]! * Math.PI) / 180 } : undefined;
  };
  return {
    view: view && CAMERA_MODES.includes(view) ? view : undefined,
    headDeg: Number(params.get('head')) || 0,
    player: place(params.get('player')),
    props: (params.get('prop') ?? '').split(';').map(place).filter((p) => p !== undefined),
    go: Math.max(0, Math.floor(Number(params.get('go')) || 0)),
    steer: Math.max(-1, Math.min(1, Number(params.get('steer')) || 0)),
    steerAfter: Math.max(0, Math.floor(Number(params.get('steerAfter')) || 0)),
    minimap: params.get('minimap') === '1',
  };
}

/** `?shot=3` shows a screenshot bookmark: a frozen, repeatable scene with no menu or HUD. */
function bookmarkFromUrl(): Bookmark | undefined {
  const params = new URLSearchParams(window.location.search);
  const id = Number(params.get('shot'));
  const bookmark = Number.isInteger(id) ? findBookmark(id) : undefined;
  // For looking closely at something: ?shot=5&cam=x,y,z,lookX,lookY,lookZ,fov moves that bookmark's camera.
  // &pre=N runs N ticks before the car is placed instead of the bookmark's own (traffic at another moment).
  const pre = Number(params.get('pre'));
  const timed = bookmark && Number.isInteger(pre) && pre > 0 ? { ...bookmark, preRollTicks: pre } : bookmark;
  const cam = params.get('cam')?.split(',').map(Number);
  if (timed && cam?.length === 7 && cam.every(Number.isFinite)) {
    const [x, y, z, lx, ly, lz, fov] = cam as [number, number, number, number, number, number, number];
    return { ...timed, camera: { position: [x, y, z], lookAt: [lx, ly, lz], fov } };
  }
  return timed;
}

function showLoadError(message: string): void {
  const box = byId('loadError');
  box.textContent = message;
  box.hidden = false;
  startBtn.disabled = true;
}

async function boot(): Promise<void> {
  // One tuning object for the whole session: the sim reads it every tick, the debug panel edits it.
  const tuning = loadTuning();
  // &lanes=1 shows the lane graph overlay (screenshots of the debug view).
  if (new URLSearchParams(window.location.search).get('lanes') === '1') tuning.render.laneGraph = 1;
  if (new URLSearchParams(window.location.search).get('ai') === '1') tuning.render.aiPaths = 1;
  // &difficulty=easy|normal|busy sets the traffic for this visit (measurements and screenshots).
  const urlDifficulty = ['easy', 'normal', 'busy'].indexOf(new URLSearchParams(window.location.search).get('difficulty') ?? '');
  if (urlDifficulty >= 0) tuning.traffic.difficulty = urlDifficulty;
  // The real map (R8): `?world=saskatoon`, or a bookmark that is on it. No signs, signals or route yet, so the drive
  // is free: traffic, but no examiner and no end. Its data is fetched only when asked for.
  const street: StreetWorld | undefined = new URLSearchParams(window.location.search).get('world') === 'saskatoon' || bookmarkFromUrl()?.world === 'saskatoon'
    ? ((await import('./world/saskatoon.json')).default as unknown as StreetWorld) : undefined;
  // One surface plan for both: the curbs the car feels are the curbs that are drawn.
  const streetGraph = street ? buildStreetLaneGraph(street) : undefined;
  const streetSurface = street && streetGraph ? buildStreetSurface(street, streetGraph) : undefined;
  // The same lanes carry the traffic (R8 stage (e)). `&traffic=0` gives the empty streets back (for comparing).
  const streetTraffic = street && new URLSearchParams(window.location.search).get('traffic') !== '0' ? streetTrafficMap(street, streetGraph) : undefined;
  const ground = street && streetSurface ? { drivable: (p: [number, number]): boolean => streetSurface.drivable(p), curbHeight: street.surfacePlan.curbHeight } : undefined;
  // Buildings, trees, poles and the cars parked at the curbs are solid (`&solids=0` lets the car through, for comparing).
  const streetSolid = street && streetSurface && new URLSearchParams(window.location.search).get('solids') !== '0' ? streetSolids(street, streetSurface, world) : undefined;
  // The edge of the map: a wall the car cannot pass (`&boundary=0` takes it away, for comparing).
  const streetBoundary = street?.boundary && new URLSearchParams(window.location.search).get('boundary') !== '0' ? makeBoundary(street.boundary) : undefined;
  const streetNames = street && streetSurface ? streetNameIndex(street, streetSurface) : null;
  const newSim = (seed: number): SimState => createSim({ seed, world, rules, tuning, free: street ? { x: street.start.x, z: street.start.z, heading: street.start.heading, ground, traffic: streetTraffic, solids: streetSolid, boundary: streetBoundary } : undefined });
  if (street) {
    byId('startCard').querySelector('.eyebrow')!.textContent = 'Preview · Saskatoon, with traffic';
    byId('startTitle').textContent = 'The real streets, with traffic';
    byId('startCard').querySelector('.lede')!.textContent = 'The core around the exam centre, built from OpenStreetMap. Streets, buildings, trees, parked cars and traffic; no signs, signals or examiner yet. Until the lights exist, traffic treats a signalised junction as an all-way stop, and you are not marked there. Drive anywhere. Curbs, collisions and right of way are marked.';
    byId('startCard').querySelector<HTMLElement>('.route')!.hidden = true;
  }
  byId<HTMLAnchorElement>('worldLink').textContent = street ? 'Back to the practice route' : 'Preview: the real Saskatoon streets, with traffic';
  byId<HTMLAnchorElement>('worldLink').href = street ? '?' : '?world=saskatoon';
  let view: View;
  try {
    view = new View(canvas, world, tuning, street, streetSurface, street && streetSurface ? streetParkedCars(street, streetSurface, world.parkingPlan) : undefined);
  } catch (err) {
    console.warn('WebGL failed to start', err);
    showLoadError('This browser could not start WebGL, which the 3D view needs. Try another browser or turn on hardware acceleration.');
    return;
  }

  // Graphics quality: `?quality=low|medium|high` forces a preset; screenshots are always taken on High unless told
  // otherwise; on a first visit the preset is chosen from the graphics card and then checked against real frames.
  const urlPreset = parsePreset(new URLSearchParams(window.location.search).get('quality'));
  const forced: PresetIndex | undefined = urlPreset ?? (bookmarkFromUrl() ? HIGH : undefined);
  const ui: { debug?: DebugPanel } = {};
  /** The camera the benchmark is measuring from, while it runs. */
  let benchCamera: CameraMode | null = null;
  // The graphics preset can be picked on the start card and on the pause screen; both show the same value.
  const qualitySelect = byId<HTMLSelectElement>('quality');
  const pauseQuality = byId<HTMLSelectElement>('pauseQuality');
  pauseQuality.replaceChildren(...[...qualitySelect.options].map((o) => o.cloneNode(true)));
  let qualitySeen = '';
  // Which adapter the game's own WebGL context draws on, its class, and the preset in use, on both cards.
  const gpu = view.gpuName(), gpuKind = gpuClass(gpu);
  const presetNames = ['Low', 'Medium', 'High', 'Custom'];
  const showQuality = (): void => {
    qualitySeen = JSON.stringify(tuning.quality);
    qualitySelect.value = String(tuning.quality.preset);
    pauseQuality.value = qualitySelect.value;
    const line = `Drawing on: ${gpu} (${gpuKind}). Preset: ${presetNames[tuning.quality.preset] ?? '?'}.` +
      (gpuKind === 'integrated' ? ' If this computer also has a graphics card, set the browser to "High performance" in Windows Settings, System, Display, Graphics, then restart the browser.' : '');
    byId('gpuLine').textContent = line;
    byId('pauseGpuLine').textContent = line;
    ui.debug?.refresh();
    ui.debug?.save();
  };
  const qualityControl = new QualityControl({
    quality: tuning.quality,
    gpuName: view.gpuName(),
    forced,
    onChange: showQuality,
    report: (text) => ui.debug?.setBenchmark(text),
    // The benchmark looks from the driver's seat (straight ahead, mirrors as the preset has them) and from the near
    // chase view, whatever the player was looking through, and puts the view back afterwards.
    bench: {
      show: (v) => { benchCamera = v === 'driver' ? 'cockpit' : 'chaseNear'; },
      restore: () => { benchCamera = null; },
      stats: () => view.stats(),
    },
    onResults: (results) => {
      const r = view.resolution();
      ui.debug?.setResults(benchReport(results, { gpu: gpuLabel(view.gpuName()), buffer: r.buffer, css: r.css, pixelRatio: r.pixelRatio, when: new Date().toISOString().slice(0, 16).replace('T', ' ') }));
    },
  });
  /** A quality value was changed by hand, in the menu or the panel. */
  const qualityEdited = (): void => {
    const q = tuning.quality;
    if (JSON.stringify(q) === qualitySeen) return;
    const before = JSON.parse(qualitySeen) as typeof q;
    // Picking a preset sets every feature; changing a feature makes the preset whatever now matches.
    if (q.preset !== before.preset && q.preset !== CUSTOM) applyPreset(q, q.preset as PresetIndex);
    else q.preset = matchingPreset(q);
    qualityControl.userChanged();
    showQuality();
  };

  // Everything the scene needs is fetched before the Start button unlocks, with one progress bar.
  const loading = byId('loading');
  const loadProgress = byId<HTMLProgressElement>('loadProgress');
  const loadLabel = byId('loadLabel');
  startBtn.disabled = true;
  loading.hidden = false;
  try {
    await view.load((fraction) => {
      loadProgress.value = fraction;
      loadLabel.textContent = `Loading sky, textures and models: ${Math.round(fraction * 100)}%`;
    });
  } catch (err) {
    console.error('Asset loading failed', err);
    showLoadError('The game could not load its sky, textures or models. Check your connection and reload the page.');
    return;
  }
  loading.hidden = true;
  startBtn.disabled = false;

  let sim = newSim(1);
  let camera: CameraMode = 'cockpit';
  const setCamera = (mode: CameraMode): void => {
    camera = mode;
    hud.showView(CAMERA_NAMES[mode]);
    hud.setCompact(mode === 'bonnet' || mode === 'chaseNear' || mode === 'chaseFar' || mode === 'topDown');
  };

  // Pause: the sim stops, the HUD hides, and the orbit camera takes over until Resume, P or gamepad Start.
  let paused = false;
  const pauseCard = byId('pauseCard');
  const markCard = byId<HTMLFormElement>('markCard');
  const setPaused = (on: boolean): void => {
    if (on === paused || (on && sim.phase !== 'driving')) return;
    paused = on;
    input.clear();          // no key stays held across the pause
    pauseCard.hidden = !on;
    if (!on) markCard.hidden = true;
    hud.setVisible(!on);
    touchPad.hidden = on || !touchUI;
    audio.setScene(on ? 'paused' : sim.phase === 'driving' ? 'driving' : 'menu');
    if (on) {
      releaseMouse();
      byId<HTMLButtonElement>('resumeBtn').focus();
    } else {
      canvas.focus();
    }
  };
  byId('pauseKeys').replaceChildren(...[...byId('startKeys').children].map((row) => row.cloneNode(true)));
  const hud = new Hud();
  const touchUI = window.matchMedia('(pointer: coarse)').matches;
  const touchPad = byId('touch');

  const releaseMouse = (): void => {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  };

  // The mouse mode can be changed from the menu or from the debug panel; keep the two in step.
  const mouseMode = byId<HTMLSelectElement>('mouseMode');
  // Traffic difficulty, likewise (it takes effect when the next test starts).
  const difficulty = byId<HTMLSelectElement>('difficulty');
  const minimapOn = byId<HTMLSelectElement>('minimapOn');
  const syncMouseMode = (): void => {
    minimapOn.value = String(tuning.render.minimap);
    mouseMode.value = String(tuning.input.mouseMode);
    difficulty.value = String(tuning.traffic.difficulty);
  };
  const panel = new DebugPanel(stage, tuning, () => { syncMouseMode(); syncVolumes(); qualityEdited(); }, gpuLabel(view.gpuName()));
  panel.onBenchmark = () => qualityControl.startBenchmark();
  ui.debug = panel;
  showQuality();
  for (const select of [qualitySelect, pauseQuality]) select.addEventListener('change', () => {
    tuning.quality.preset = Number(select.value);
    qualityEdited();
  });
  mouseMode.addEventListener('change', () => {
    tuning.input.mouseMode = Number(mouseMode.value);
    panel.refresh();
    panel.save();
  });
  minimapOn.addEventListener('change', () => {
    tuning.render.minimap = Number(minimapOn.value);
    panel.refresh();
    panel.save();
  });
  difficulty.addEventListener('change', () => {
    tuning.traffic.difficulty = Number(difficulty.value);
    panel.refresh();
    panel.save();
  });
  syncMouseMode();

  // Sound (R4). It only reads the sim. Nothing exists until the first click or key press (browser autoplay rules).
  const audio = new GameAudio(
    () => ({ master: tuning.audio.master, engine: tuning.audio.engine, effects: tuning.audio.effects, music: tuning.audio.music, mute: tuning.audio.mute === 1 }),
    street ? buildAmbienceMap(street.buildings.filter((b) => b.kind === 'block').map((b) => b.poly), street.areas.filter((a) => a.kind === 'park').map((a) => a.poly)) : null,
  );
  const unlockAudio = (): void => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('keydown', unlockAudio);
  const volumeSliders: Array<[HTMLInputElement, 'master' | 'engine' | 'effects' | 'music']> = [
    [byId<HTMLInputElement>('volMaster'), 'master'], [byId<HTMLInputElement>('volEngine'), 'engine'],
    [byId<HTMLInputElement>('volEffects'), 'effects'], [byId<HTMLInputElement>('volMusic'), 'music'],
  ];
  const syncVolumes = (): void => { for (const [el, key] of volumeSliders) el.value = String(tuning.audio[key]); };
  for (const [el, key] of volumeSliders) {
    el.addEventListener('input', () => { tuning.audio[key] = Number(el.value); panel.refresh(); panel.save(); });
  }
  syncVolumes();
  // The indicator's relay clicks as the lamp switches, so the tick is in time with it.
  const relay = new IndicatorRelay((on) => audio.click(on));

  const input = new InputReader({
    canvas,
    touchPad,
    tuning: tuning.input,
    isDriving: () => sim.phase === 'driving' && !paused,
    onAction: (action: Action) => {
      if (action === 'signalLeft') setSignal(sim, -1);
      else if (action === 'signalRight') setSignal(sim, 1);
      else if (action === 'toggleGear') toggleGear(sim);
      else if (action === 'toggleLowBeam') toggleLowBeam(sim);
      else if (action === 'pause') setPaused(!paused);
      else if (action === 'mark') openMark();
      else if (action === 'mute') { tuning.audio.mute = tuning.audio.mute === 1 ? 0 : 1; panel.refresh(); panel.save(); }
      else if (paused && action !== 'restart' && action !== 'toggleDebug') return;
      else if (action === 'toggleCamera') setCamera(CAMERA_MODES[(CAMERA_MODES.indexOf(camera) + 1) % CAMERA_MODES.length] ?? 'cockpit');
      else if (action.startsWith('view')) setCamera(CAMERA_MODES[Number(action.slice(4)) - 1] ?? camera);
      else if (action === 'toggleDebug') panel.toggle();
      else if (action === 'restart' && sim.phase !== 'ready') begin();
    },
  });

  // "Mark this spot": M pauses and asks for a note; the place, heading, camera and note go on a list that the F1
  // panel shows, ready to copy. The list stays in this browser until cleared.
  let marks = loadMarks();
  let pending: { x: number; z: number; h: number; v: number } | null = null;
  const showMarks = (): void => panel.setMarks(formatMarks(marks), marks.length);
  const markNote = byId<HTMLInputElement>('markNote');
  const streetNow = (): string => streetNames?.at(sim.car.x, sim.car.z) ?? '';
  function openMark(): void {
    if (paused || sim.phase !== 'driving') return;
    pending = { x: sim.car.x, z: sim.car.z, h: sim.car.h, v: sim.car.v };
    setPaused(true);
    pauseCard.hidden = true;
    markCard.hidden = false;
    byId('markWhere').textContent = `Spot ${(marks[marks.length - 1]?.n ?? 0) + 1}${streetNow() ? `, on ${streetNow()}` : ''}: x ${sim.car.x.toFixed(1)}, z ${sim.car.z.toFixed(1)}, ${CAMERA_NAMES[camera]}.`;
    markNote.value = '';
    markNote.focus();
  }
  markCard.addEventListener('submit', (e) => {
    e.preventDefault();
    if (pending) {
      marks.push(makeMark((marks[marks.length - 1]?.n ?? 0) + 1, street ? 'saskatoon' : 'practice', pending, camera, streetNow(), sim.seed, sim.t, markNote.value, new Date().toISOString().slice(0, 16)));
      saveMarks(marks);
      showMarks();
    }
    pending = null;
    setPaused(false);
  });
  byId('markCancel').addEventListener('click', () => { pending = null; setPaused(false); });
  markNote.addEventListener('keydown', (e) => { if (e.code === 'Escape') { e.preventDefault(); pending = null; setPaused(false); } });
  panel.onClearMarks = () => { marks = []; saveMarks(marks); showMarks(); };
  showMarks();

  /** The HUD's part of a frame: the sim's own readouts, the street-name banner and the warning at the map's edge. */
  const hudFrame = (hold = false): string | null => {
    hud.update(sim);
    const name = sim.phase === 'driving' && streetNames ? streetNames.at(sim.car.x, sim.car.z) : null;
    hud.street(name, hold);
    hud.edge(sim.phase === 'driving' && sim.edgeDistance < tuning.driver.edgeWarnM);
    return name;
  };

  function begin(): void {
    setPaused(false);
    input.clear();
    relay.reset();
    view.reset();
    sim = newSim(pickSeed());
    startSim(sim);
    audio.unlock();
    audio.reset(sim);
    audio.setScene('driving');
    byId('startCard').hidden = true;
    hideScoreSheet();
    hud.show(rules.passMax);
    touchPad.hidden = !touchUI;
    canvas.focus();
  }

  function finish(): void {
    setPaused(false);
    hud.hide();
    touchPad.hidden = true;
    releaseMouse();
    showScoreSheet(sim);
    audio.setScene('score');
  }

  startBtn.addEventListener('click', begin);
  byId('againBtn').addEventListener('click', begin);
  byId('endBtn').addEventListener('click', () => {
    if (sim.phase !== 'driving') return;
    endSim(sim, 'ended');
    finish();
  });

  // The mouse wheel zooms the top-down view.
  canvas.addEventListener('wheel', (e) => {
    if (paused) {
      e.preventDefault();
      view.orbitZoom(Math.sign(e.deltaY));
      return;
    }
    if (camera !== 'topDown' || sim.phase !== 'driving') return;
    e.preventDefault();
    view.zoom(Math.sign(e.deltaY));
  }, { passive: false });

  // Paused: drag the view to turn the orbit camera round the car.
  canvas.addEventListener('pointerdown', (e) => {
    if (paused) canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (paused && e.buttons !== 0) view.orbitDrag(e.movementX, e.movementY);
  });
  byId('resumeBtn').addEventListener('click', () => setPaused(false));

  const resize = (): void => view.resize(stage.clientWidth || 800, stage.clientHeight || 500);
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe(stage);
  resize();

  // Development only: lets a debugging script reach the renderer and scene from the browser console.
  if (import.meta.env.DEV) (window as unknown as { __view: unknown }).__view = view;
  window.__rts = { get sim() { return sim; }, get audio() { return audio.debug(); }, get draw() { return view.stats(); }, quality: tuning.quality, street: view.streetBuilt(), get relayClicks() { return relay.clicks; }, showCar: (visible) => view.showPlayer(visible), tuning, mouseLook: (dx, dy) => input.mouseLook(dx, dy), recentre: () => input.recentre(), advance, manual: (on) => { manualStep = on; } };

  /** Test hook: run the sim forward now, in the same fixed steps as the frame loop and with the live input (held keys,
      head), without waiting for frames. Software rendering in headless Chromium draws a frame every few seconds, and
      the loop caps each frame at 0.1 s of sim time, so waiting on frames there runs at a twentieth of real time.
      Refused while paused or outside a drive, so it cannot hide a pause bug. Returns the sim time reached. */
  /** Test hook: while on, the frame loop draws but does not step the sim; only advance() moves it, so a scripted drive
      gets exactly the sim time it asks for between its key presses. */
  let manualStep = false;
  function advance(seconds: number): number {
    if (paused || sim.phase !== 'driving') throw new Error(`advance: not driving (${paused ? 'paused' : sim.phase})`);
    const ticks = Math.round(seconds / FIXED_DT);
    for (let i = 0; i < ticks && sim.phase === 'driving'; i++) {
      input.updateHead(FIXED_DT);
      step(sim, input.read(Math.abs(sim.car.v) * MS_TO_KMH, FIXED_DT), FIXED_DT);
      relay.update(sim);
    }
    if (sim.phase !== 'driving') finish();
    return sim.t;
  }

  // The minimap: the same lanes, buildings, water and route the world has, on a small canvas of its own.
  const townRoute: [number, number][] = [[world.start.x, world.start.z], [world.road.laneOffset, world.start.z - 12], [world.road.laneOffset, world.pullOver.nearZ + 10], [world.start.x, (world.pullOver.nearZ + world.pullOver.farZ) / 2]];
  const minimap = new Minimap(byId<HTMLCanvasElement>('minimap'), {
    graph: streetGraph ?? trafficMapFor(world).graph,
    solids: street ? streetSolid ?? null : townSolids(world),
    water: street?.water ?? [],
    route: street ? street.route?.line ?? null : townRoute,
    junctions: street?.junctions.map((j) => [j.x, j.z, j.radius] as const),
    labels: street ? streetNameLabels(street) : undefined,
  });

  const bookmark = bookmarkFromUrl();
  if (bookmark) {
    showBookmark(bookmark);
    return;
  }

  /** Build a bookmark's frozen scene and keep drawing it. Sets data-shot="ready" on <body> once drawn. */
  function showBookmark(b: Bookmark): void {
    byId('startCard').hidden = true;
    // A view from high above (the whole map): the haze that hides the distance at street level would hide everything.
    if (typeof b.camera !== 'string' && b.camera.position[1] > 300) { tuning.render.fogStart = 2900; tuning.render.fogEnd = 3000; }
    const extras = shotExtrasFromUrl();
    if (extras.minimap) byId('hud').hidden = false;
    const hold = { ...NO_INPUT, brake: 1, headYaw: (extras.headDeg * Math.PI) / 180 };
    sim = newSim(BOOKMARK_SEED);
    startSim(sim);
    const at = extras.player ?? b.car;
    const putDown = (): void => {
      Object.assign(sim.car, { x: at.x, z: at.z, h: at.h, v: 0, vy: 0, r: 0 });
      // The car is put down by hand: take away any traffic car standing where it lands (screenshots only).
      const clear = { x: at.x, z: at.z, h: at.h, hl: world.vehicle.length / 2 + 1, hw: world.vehicle.width / 2 + 0.5 };
      sim.ai = sim.ai.filter((o) => !obbOverlap(aiObb(o), clear));
    };
    // On the real map the traffic lives round the player's car: it is put down first, and the pre-roll is the time
    // the traffic has to come to it. In the practice town the pre-roll comes first, as it always has.
    if (street) putDown();
    for (let i = 0; i < b.preRollTicks; i++) step(sim, hold, FIXED_DT);
    if (!street) putDown();
    for (const prop of extras.props) view.addProp(prop.x, prop.z, prop.h);
    for (let i = 0; i < b.settleTicks; i++) step(sim, hold, FIXED_DT);
    if (extras.go > 0) {
      step(sim, hold, FIXED_DT);
      toggleGear(sim);
      for (let i = 0; i < extras.go; i++) step(sim, { ...NO_INPUT, throttle: extras.steer ? 0.35 : 1, steer: i >= extras.steerAfter ? extras.steer : 0 }, FIXED_DT);
    }

    const options: ViewOptions = extras.view ? { camera: extras.view }
      : typeof b.camera === 'string' ? { camera: b.camera }
      : { camera: 'cockpit', fixed: b.camera };
    let frames = 0;
    let previous = performance.now();
    const draw = (now: number): void => {
      const frameMs = now - previous;
      previous = now;
      if (extras.minimap) minimap.draw(sim, true, tuning.render.minimapNear, tuning.render.minimapFar, hudFrame(true));
      view.draw(sim, options, 0);
      panel.frame(now, frameMs, sim, input.telemetry, view.stats());
      if (++frames === 10) document.body.dataset.shot = 'ready';
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }

  // Performance runs (`?perf=1`, scripts/perf-run.mjs): a frame log, per-pass timing, and a route follower that
  // carries the car round the test route. Nothing of it exists otherwise.
  const perfLog = new URLSearchParams(window.location.search).get('perf') === '1' ? new PerfLog() : null;
  let follower: RouteFollower | null = null;
  if (perfLog) {
    view.enableProbe();
    window.__rts.perf = {
      place: (x, z, h) => { follower = null; Object.assign(sim.car, { x, z, h, v: 0, vy: 0, r: 0 }); },
      drive: (kmh) => { if (street?.route) follower = new RouteFollower(street.route.line, kmh / 3.6); },
      get driving() { return follower !== null && !follower.done; },
      get travelled() { return follower?.travelled ?? 0; },
      start: () => perfLog.start(),
      stop: () => perfLog.stop(),
      resolution: () => view.resolution(),
      gpu: view.gpuName(),
    };
  }

  // Filming (`?film=1`, scripts/video.mjs): once the script takes over, the page draws only when asked, one frame
  // a call, each a fixed step of sim time on from the last, with the car carried along the test route. So a
  // recording is smooth however slowly the frames are drawn. Nothing of it exists otherwise.
  let filming = false;
  if (new URLSearchParams(window.location.search).get('film') === '1') {
    window.__rts.film = {
      drive: (kmh, fromMetres) => {
        if (!street?.route) throw new Error('film: no route on this map');
        filming = true;
        follower = new RouteFollower(street.route.line, kmh / 3.6);
        sim.car.park = false; sim.car.gear = 1;
        while (follower.travelled < fromMetres && !follower.done) follower.advance(FIXED_DT);
        Object.assign(sim.car, follower.advance(FIXED_DT));
      },
      frame: (ticks, mode, draw) => {
        filming = true;
        for (let i = 0; i < ticks && sim.phase === 'driving'; i++) {
          step(sim, NO_INPUT, FIXED_DT);
          relay.update(sim);
          if (follower && !follower.done) Object.assign(sim.car, follower.advance(FIXED_DT));
        }
        if (mode && mode !== camera) setCamera(mode as CameraMode);
        if (draw) {
          const dt = ticks * FIXED_DT;
          input.updateHead(dt);
          minimap.draw(sim, tuning.render.minimap === 1, tuning.render.minimapNear, tuning.render.minimapFar, hudFrame());
          view.draw(sim, { camera, head: input.headNow }, dt);
        }
        return { x: sim.car.x, z: sim.car.z, v: sim.car.v, t: sim.t, phase: sim.phase, events: sim.events.length };
      },
    };
  }

  let acc = 0;
  let last = performance.now();
  function frame(now: number): void {
    if (filming) { requestAnimationFrame(frame); return; }
    const now0 = performance.now();
    const frameMs = now - last;
    const dt = Math.min(0.1, frameMs / 1000);
    last = now;
    if (paused) {
      input.pollPad();
    } else if (sim.phase === 'driving' && !manualStep) {
      input.updateHead(dt);
      acc += dt;
      let n = 0;
      while (acc >= FIXED_DT && n < MAX_STEPS_PER_FRAME) {
        step(sim, input.read(Math.abs(sim.car.v) * MS_TO_KMH, FIXED_DT), FIXED_DT);
        relay.update(sim);
        acc -= FIXED_DT;
        n++;
      }
      if (n === MAX_STEPS_PER_FRAME) acc = 0;
      if (sim.phase !== 'driving') finish();
      if (follower && !follower.done) Object.assign(sim.car, follower.advance(dt));
    }
    minimap.draw(sim, tuning.render.minimap === 1, tuning.render.minimapNear, tuning.render.minimapFar, hudFrame());
    audio.frame(sim, camera === 'cockpit', input.horn && !paused, dt);
    view.draw(sim, benchCamera ? { camera: benchCamera, head: { yaw: 0, pitch: 0 } } : paused ? { camera: 'orbit' } : { camera, head: input.headNow }, dt);
    qualityControl.frame(frameMs);
    panel.frame(now, frameMs, sim, input.telemetry, view.stats());
    perfLog?.frame({ frameMs, jsMs: performance.now() - now0, heapMb: heapMb(), counters: view.counters(), x: sim.car.x, z: sim.car.z, probe: view.lastProbeFrame });
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

void boot();
