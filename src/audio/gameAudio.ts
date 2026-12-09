import type { SimState } from '../sim/types';
import { MusicBox } from './music';
import {
  ambienceAt, assignVoices, engineSound, impactLevel, passBy, scrapeLevel, sliderGain, tyreSound, windSound,
  type AmbienceMap, type Surface,
} from './soundModel';

/* The game's sound (R4), all of it made in Web Audio as it plays: no recordings are loaded. It only reads the sim's
   state; nothing here can change a drive. What each sound should be doing is worked out in `soundModel.ts`; this
   file builds the audio nodes once and, every frame, copies those numbers onto them.

   The graph:
     engine ─┐
     effects ┼─ drive gate (open only while driving) ─ cabin filter ─┐
     traffic ┘                                                      ├─ master ─ limiter ─ speakers
     music (menus and the score screen only) ───────────────────────┘

   Browsers allow sound only after a click or a key press, so nothing exists until `unlock()` is called from one. */

export interface AudioVolumes { master: number; engine: number; effects: number; music: number; mute: boolean }
export type AudioScene = 'menu' | 'driving' | 'paused' | 'score';

const VOICES = 6;
const SMOOTH = 0.03;      // seconds: how fast a level follows its target
const TAU = Math.PI * 2;

interface TrafficVoice { id: number; gain: GainNode; noise: BiquadFilterNode; hum: OscillatorNode; panner: PannerNode }

export interface AudioDebug {
  state: string;
  scene: AudioScene;
  /** Loudness of everything going to the speakers (root mean square of the last block, 0 to about 0.5). */
  rms: number;
  engineHz: number;
  engineLevel: number;
  roll: number;
  squeal: number;
  wind: number;
  scrape: number;
  city: number;
  park: number;
  voices: number[];
  oneShots: Record<string, number>;
  music: boolean;
  /** Average cost of `frame()` in milliseconds over the last 120 frames. */
  frameMs: number;
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private scene: AudioScene = 'menu';
  private failed = false;
  private readonly counts: Record<string, number> = { tick: 0, bump: 0, impact: 0, shift: 0 };
  // Last values, for the debug read-out and the tests.
  private readonly now = { engineHz: 0, engineLevel: 0, roll: 0, squeal: 0, wind: 0, scrape: 0, city: 0, park: 0 };
  private cost = 0;
  // Sim counters seen last frame: a change is an event to sound.
  private seen = { curbHits: 0, hitN: 0, gear: 1, t: -1 };
  private scrapeHold = 0;
  private idlePhase = 0;
  private birdIn = 3;

  private nodes!: {
    master: GainNode; drive: GainNode; cabin: BiquadFilterNode; engineBus: GainNode; fxBus: GainNode; musicBus: GainNode; analyser: AnalyserNode;
    engA: OscillatorNode; engB: OscillatorNode; engFilter: BiquadFilterNode; engTone: GainNode; engNoise: GainNode; engNoiseFilter: BiquadFilterNode; engAm: OscillatorNode; engAmDepth: GainNode;
    roll: GainNode; rollFilter: BiquadFilterNode; squeal: GainNode; squealA: BiquadFilterNode; squealB: BiquadFilterNode; squealTone: OscillatorNode;
    wind: GainNode; windFilter: BiquadFilterNode; curbScrape: GainNode; bodyScrape: GainNode; horn: GainNode;
    city: GainNode; park: GainNode; noise: AudioBuffer; brown: AudioBuffer;
  };
  private voices: TrafficVoice[] = [];
  private music: MusicBox | null = null;
  private meter: Float32Array<ArrayBuffer> | null = null;

  constructor(private readonly volumes: () => AudioVolumes, private readonly ambience: AmbienceMap | null) {}

  /** Call from a click or key press. Builds everything the first time; afterwards only wakes the context. */
  unlock(): void {
    if (this.failed) return;
    try {
      if (!this.ctx) this.build();
      if (this.ctx!.state === 'suspended') void this.ctx!.resume();
    } catch (err) {
      // No sound is better than no game.
      this.failed = true;
      console.warn('Sound is off: the audio could not be started.', err);
    }
  }

  get ready(): boolean { return this.ctx !== null && !this.failed; }

  setScene(scene: AudioScene): void {
    this.scene = scene;
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.nodes.drive.gain.setTargetAtTime(scene === 'driving' ? 1 : 0, t, 0.08);
    this.music!.play(scene === 'menu' || scene === 'score');
  }

  /** The indicator's relay: a tick as the lamp comes on, a lower tock as it goes off. */
  click(on: boolean): void {
    if (!this.ready || this.scene !== 'driving') return;
    this.counts.tick!++;
    const c = this.ctx!, t = c.currentTime, n = this.nodes;
    const osc = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    osc.type = 'square';
    osc.frequency.setValueAtTime(on ? 2100 : 1500, t);
    f.type = 'bandpass'; f.frequency.value = on ? 2400 : 1700; f.Q.value = 3;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.035);
    osc.connect(f).connect(g).connect(n.fxBus);
    osc.start(t); osc.stop(t + 0.05);
  }

  /** Call once per drawn frame. `interior`: the camera is inside the car. `horn`: the horn key is down. */
  frame(sim: SimState, interior: boolean, horn: boolean, dt: number): void {
    if (!this.ready) return;
    const t0 = performance.now();
    const c = this.ctx!, t = c.currentTime, n = this.nodes, vol = this.volumes();
    const set = (p: AudioParam, v: number, tc = SMOOTH): void => { p.setTargetAtTime(v, t, tc); };

    set(n.master.gain, vol.mute ? 0 : sliderGain(vol.master), 0.05);
    set(n.engineBus.gain, sliderGain(vol.engine), 0.05);
    set(n.fxBus.gain, sliderGain(vol.effects), 0.05);
    set(n.musicBus.gain, sliderGain(vol.music), 0.05);
    this.music!.tick();
    if (this.scene !== 'driving') { this.cost += (performance.now() - t0 - this.cost) / 120; return; }

    const car = sim.car, speed = Math.hypot(car.v, car.vy);
    // Inside, the glass takes the top off everything outside.
    set(n.cabin.frequency, interior ? 3200 : 14000, 0.15);

    // --- engine. At idle the revs are never quite steady.
    this.idlePhase += dt;
    const lump = car.rpm < 1100 ? 14 * Math.sin(this.idlePhase * TAU * 1.7) + 9 * Math.sin(this.idlePhase * TAU * 0.43 + 1) : 0;
    const e = engineSound(car.rpm + lump, car.throttle, car.shiftCut > 0);
    set(n.engA.frequency, e.cycleHz, 0.02);
    set(n.engB.frequency, e.cycleHz * 1.004, 0.02);
    set(n.engAm.frequency, e.firingHz, 0.02);
    set(n.engFilter.frequency, e.cutoffHz, 0.04);
    set(n.engTone.gain, e.tone * 0.5, 0.04);
    set(n.engNoise.gain, e.noise * 0.35, 0.04);
    set(n.engAmDepth.gain, e.noise * 0.25, 0.04);
    set(n.engNoiseFilter.frequency, 300 + e.cutoffHz * 0.8, 0.04);
    this.now.engineHz = e.firingHz; this.now.engineLevel = e.tone;
    if (car.gearNum !== this.seen.gear && sim.t > this.seen.t) { this.thump(70, 0.09, 0.1, n.engineBus); this.counts.shift!++; }

    // --- tyres, wind
    const wheelsOff = sim.curb.off.filter(Boolean).length;
    const surface: Surface = wheelsOff >= 2 ? 'offRoad' : 'road';
    const ty = tyreSound(speed, car.ax, car.ay, sim.tuning.vehicle.grip, surface);
    set(n.roll.gain, ty.roll * 0.34);
    set(n.rollFilter.frequency, ty.rollHz, 0.1);
    set(n.squeal.gain, ty.squeal * 0.16, 0.05);
    set(n.squealA.frequency, ty.squealHz, 0.05);
    set(n.squealB.frequency, ty.squealHz * 1.52, 0.05);
    set(n.squealTone.frequency, ty.squealHz, 0.05);
    const w = windSound(speed);
    set(n.wind.gain, w.level * (interior ? 0.3 : 0.42), 0.1);
    set(n.windFilter.frequency, w.hz, 0.1);
    this.now.roll = ty.roll; this.now.squeal = ty.squeal; this.now.wind = w.level;

    // --- curb: a thump for each wheel strike, a gritty drag while a wheel is up on it and the car moves
    if (sim.curb.hits > this.seen.curbHits) { this.thump(58, 0.14, Math.min(0.5, 0.18 + speed * 0.03), n.fxBus, 0.3); this.counts.bump!++; }
    set(n.curbScrape.gain, sim.curb.scrape && wheelsOff > 0 && wheelsOff < 4 ? scrapeLevel(speed) * 0.12 : 0, 0.05);

    // --- hitting something: the hit, then the scrape for as long as it slides along it
    if (sim.hitN > this.seen.hitN) { this.crunch(impactLevel(sim.hitV)); this.counts.impact!++; }
    // The sim's scrape comes in single ticks; hold it a moment so it is one sound.
    this.scrapeHold = sim.scrapeV > 0 ? 0.12 : Math.max(0, this.scrapeHold - dt);
    const scrape = this.scrapeHold > 0 ? scrapeLevel(speed) : 0;
    set(n.bodyScrape.gain, scrape * 0.3, 0.04);
    this.now.scrape = scrape;

    set(n.horn.gain, horn ? 0.22 : 0, horn ? 0.008 : 0.03);

    // --- traffic: the loudest few cars each get a voice, placed where the car is
    const me = { x: car.x, z: car.z, h: car.h, v: car.v };
    const heard: Array<{ id: number; level: number; p: ReturnType<typeof passBy> }> = [];
    for (const o of sim.ai) {
      if (Math.abs(o.x - car.x) > 70 || Math.abs(o.z - car.z) > 70) continue;
      const p = passBy(me, o);
      if (p.level > 0.004) heard.push({ id: o.id, level: p.level, p });
    }
    const ids = assignVoices(this.voices.map((v) => v.id), heard);
    this.voices.forEach((v, i) => {
      const h = ids[i]! >= 0 ? heard.find((x) => x.id === ids[i]) : undefined;
      // A voice changing cars goes quiet first, so the new car does not start where the old one was.
      if (v.id !== ids[i]) { v.id = ids[i]!; v.gain.gain.setTargetAtTime(0, t, 0.01); if (h) this.place(v, h.p, t, true); return; }
      if (!h) { set(v.gain.gain, 0, 0.05); return; }
      this.place(v, h.p, t, false);
      set(v.gain.gain, h.level * 0.9, 0.06);
    });

    // --- ambience: a city hum where the big buildings are, leaves and birds where the parks are
    const amb = this.ambience ? ambienceAt(this.ambience, car.x, car.z) : { city: 0.25, park: 0.5 };
    const swell = 0.85 + 0.15 * Math.sin(this.idlePhase * TAU * 0.07) * Math.sin(this.idlePhase * TAU * 0.023 + 2);
    set(n.city.gain, amb.city * 0.11 * swell, 0.5);
    set(n.park.gain, amb.park * 0.035 * (2 - swell), 0.5);
    this.now.city = amb.city; this.now.park = amb.park;
    this.birdIn -= dt;
    if (this.birdIn <= 0) {
      this.birdIn = 2.5 + Math.random() * 6;
      if (Math.random() < amb.park) this.bird(amb.park);
    }

    this.seen = { curbHits: sim.curb.hits, hitN: sim.hitN, gear: car.gearNum, t: sim.t };
    this.cost += (performance.now() - t0 - this.cost) / 120;
  }

  /** A new drive: forget the last one's counters so its first frame does not replay an old hit. */
  reset(sim: SimState): void {
    this.seen = { curbHits: sim.curb.hits, hitN: sim.hitN, gear: sim.car.gearNum, t: sim.t };
    this.scrapeHold = 0;
  }

  debug(): AudioDebug {
    let rms = 0;
    if (this.ready && this.meter) {
      this.nodes.analyser.getFloatTimeDomainData(this.meter);
      for (const x of this.meter) rms += x * x;
      rms = Math.sqrt(rms / this.meter.length);
    }
    return {
      state: this.failed ? 'failed' : this.ctx ? this.ctx.state : 'locked', scene: this.scene, rms, ...this.now,
      voices: this.voices.map((v) => v.id), oneShots: { ...this.counts }, music: this.music?.playing ?? false, frameMs: this.cost,
    };
  }

  // ----------------------------------------------------------------------------------------------------------

  private place(v: TrafficVoice, p: ReturnType<typeof passBy>, t: number, jump: boolean): void {
    // The listener sits at the origin looking down -z, so "ahead" is -z and "right" is +x.
    const at = (param: AudioParam, value: number): void => { if (jump) param.setValueAtTime(value, t); else param.setTargetAtTime(value, t, 0.05); };
    at(v.panner.positionX, p.right);
    at(v.panner.positionZ, -p.ahead);
    at(v.noise.frequency, (500 + p.speed * 30) * p.doppler);
    at(v.hum.frequency, (55 + p.speed * 4.5) * p.doppler);
  }

  private loop(buffer: AudioBuffer, offset = 0): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buffer; src.loop = true;
    src.start(0, offset % buffer.duration);
    return src;
  }

  private filter(type: BiquadFilterType, hz: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx!.createBiquadFilter();
    f.type = type; f.frequency.value = hz; f.Q.value = q;
    return f;
  }

  private gain(value: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.value = value;
    return g;
  }

  private osc(type: OscillatorType, hz: number): OscillatorNode {
    const o = this.ctx!.createOscillator();
    o.type = type; o.frequency.value = hz;
    o.start();
    return o;
  }

  /** A dull thump: a wheel on a curb, a gear going in. */
  private thump(hz: number, seconds: number, level: number, out: AudioNode, grit = 0): void {
    const c = this.ctx!, t = c.currentTime;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(hz * 1.6, t);
    o.frequency.exponentialRampToValueAtTime(hz * 0.7, t + seconds);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0005, t + seconds);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + seconds + 0.02);
    if (grit > 0) this.burst(this.filter('bandpass', 900, 0.8), level * grit, seconds * 0.6, out);
  }

  /** A shaped burst of noise through a filter. */
  private burst(f: BiquadFilterNode, level: number, seconds: number, out: AudioNode): void {
    const c = this.ctx!, t = c.currentTime;
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = this.nodes.noise;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0005, t + seconds);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 1.5, seconds + 0.05);
  }

  /** A collision: a heavy thud, a crunch of sheet metal, and a short rattle after a hard one. */
  private crunch(level: number): void {
    const out = this.nodes.fxBus;
    this.thump(48, 0.22, 0.6 * level, out);
    this.burst(this.filter('lowpass', 1400 + 2200 * level, 0.6), 0.5 * level, 0.18 + 0.2 * level, out);
    this.burst(this.filter('bandpass', 3100, 5), 0.2 * level, 0.3, out);
    if (level > 0.6) this.burst(this.filter('bandpass', 5200, 8), 0.08 * level, 0.6, out);
  }

  /** A bird somewhere in the trees: a few quick falling notes. */
  private bird(level: number): void {
    const c = this.ctx!, t = c.currentTime + 0.02;
    const o = c.createOscillator(), g = c.createGain(), pan = c.createStereoPanner();
    const base = 2600 + Math.random() * 2400, notes = 2 + Math.floor(Math.random() * 4), each = 0.07 + Math.random() * 0.06;
    o.type = 'sine';
    g.gain.setValueAtTime(0, t);
    for (let i = 0; i < notes; i++) {
      const at = t + i * (each + 0.04);
      o.frequency.setValueAtTime(base * (1 + 0.25 * Math.random()), at);
      o.frequency.exponentialRampToValueAtTime(base * (0.75 + 0.2 * Math.random()), at + each);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.02 * level, at + 0.012);
      g.gain.linearRampToValueAtTime(0, at + each);
    }
    pan.pan.value = Math.random() * 1.6 - 0.8;
    o.connect(g).connect(pan).connect(this.nodes.fxBus);
    o.start(t); o.stop(t + notes * (each + 0.04) + 0.05);
  }

  private build(): void {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const c = new Ctor({ latencyHint: 'interactive' });
    this.ctx = c;
    const rate = c.sampleRate;

    // Two seconds of white noise and four of brown (each sample a small step from the last: a low rumble).
    const noise = c.createBuffer(1, rate * 2, rate), brown = c.createBuffer(1, rate * 4, rate);
    const nd = noise.getChannelData(0), bd = brown.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    let last = 0;
    for (let i = 0; i < bd.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = last * 3.5; }
    // Fade the brown loop's ends into each other so the loop point does not click.
    const fade = Math.floor(rate * 0.05);
    for (let i = 0; i < fade; i++) { const k = i / fade; bd[i] = bd[i]! * k + bd[bd.length - fade + i]! * (1 - k); }

    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -10; limiter.knee.value = 8; limiter.ratio.value = 6; limiter.attack.value = 0.004; limiter.release.value = 0.2;
    const analyser = c.createAnalyser();
    analyser.fftSize = 1024;
    this.meter = new Float32Array(analyser.fftSize);
    const master = this.gain(0), drive = this.gain(0), cabin = this.filter('lowpass', 14000, 0.5);
    const engineBus = this.gain(0), fxBus = this.gain(0), musicBus = this.gain(0);
    master.connect(limiter).connect(analyser).connect(c.destination);
    drive.connect(cabin).connect(master);
    engineBus.connect(drive); fxBus.connect(drive); musicBus.connect(master);

    // --- engine: one cycle of the engine as a wave, strongest at the firing rate (every fourth partial of a four),
    // with the partials between kept in so it is a little uneven, as engines are.
    const N = 40, real = new Float32Array(N + 1), imag = new Float32Array(N + 1);
    for (let k = 1; k <= N; k++) {
      const order = k % 4 === 0 ? 1 : k % 2 === 0 ? 0.3 : 0.16;
      const amp = order / Math.pow(k / 4, 1.15) * (k < 4 ? 0.5 : 1);
      const phase = (k * 2.399963) % TAU;         // fixed, spread phases: no spike, the same sound every time
      real[k] = amp * Math.cos(phase); imag[k] = amp * Math.sin(phase);
    }
    const wave = c.createPeriodicWave(real, imag);
    const engA = this.osc('sine', 7), engB = this.osc('sine', 7);
    engA.setPeriodicWave(wave); engB.setPeriodicWave(wave);
    const shaper = c.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 2.2);
    shaper.curve = curve;
    const engFilter = this.filter('lowpass', 400, 0.9), engTone = this.gain(0), engMixB = this.gain(0.6);
    engA.connect(shaper); engB.connect(engMixB).connect(shaper);
    shaper.connect(engFilter).connect(engTone).connect(engineBus);
    // Intake and exhaust: noise that pulses with each firing.
    const engNoiseFilter = this.filter('bandpass', 500, 0.6), engNoise = this.gain(0), engAm = this.osc('sine', 28), engAmDepth = this.gain(0);
    this.loop(noise).connect(engNoiseFilter).connect(engNoise).connect(engineBus);
    engAm.connect(engAmDepth).connect(engNoise.gain);

    // --- tyres and wind
    const rollFilter = this.filter('bandpass', 500, 0.5), roll = this.gain(0);
    this.loop(noise, 0.7).connect(rollFilter).connect(roll).connect(fxBus);
    const squealA = this.filter('bandpass', 950, 28), squealB = this.filter('bandpass', 1450, 22), squeal = this.gain(0);
    const squealSrc = this.loop(noise, 1.1), squealTone = this.osc('triangle', 950), squealToneGain = this.gain(0.05), squealPre = this.gain(9);
    squealSrc.connect(squealPre); squealPre.connect(squealA).connect(squeal); squealPre.connect(squealB).connect(squeal);
    squealTone.connect(squealToneGain).connect(squeal);
    // A slow waver, as a squealing tyre has.
    const waver = this.osc('sine', 6.5), waverDepth = this.gain(14);
    waver.connect(waverDepth); waverDepth.connect(squealA.frequency); waverDepth.connect(squealTone.frequency);
    squeal.connect(fxBus);
    const windFilter = this.filter('lowpass', 500, 0.4), wind = this.gain(0);
    this.loop(noise, 0.3).connect(this.filter('highpass', 110)).connect(windFilter).connect(wind).connect(fxBus);

    // --- scrapes: grit for a wheel on a curb; a harsher, ringing one for bodywork along a wall
    const curbScrape = this.gain(0), bodyScrape = this.gain(0);
    this.loop(noise, 1.6).connect(this.filter('bandpass', 1700, 1.4)).connect(curbScrape).connect(fxBus);
    const body = this.loop(noise, 0.9);
    body.connect(this.filter('bandpass', 760, 5)).connect(bodyScrape);
    body.connect(this.filter('bandpass', 2900, 3)).connect(bodyScrape);
    body.connect(this.filter('highpass', 5000)).connect(this.gain(0.25)).connect(bodyScrape);
    bodyScrape.connect(fxBus);

    // --- horn: two notes a third apart, as most cars have
    const horn = this.gain(0), hornFilter = this.filter('lowpass', 2300, 0.8);
    this.osc('sawtooth', 405).connect(hornFilter); this.osc('sawtooth', 510).connect(hornFilter);
    hornFilter.connect(horn).connect(fxBus);

    // --- traffic voices
    const trafficBus = this.gain(1);
    trafficBus.connect(fxBus);
    for (let i = 0; i < VOICES; i++) {
      const g = this.gain(0), band = this.filter('bandpass', 700, 0.6), hum = this.osc('sawtooth', 70), humGain = this.gain(0.35);
      const panner = c.createPanner();
      panner.panningModel = 'equalpower'; panner.distanceModel = 'inverse'; panner.rolloffFactor = 0;   // the level is ours, the direction is the panner's
      this.loop(noise, i * 0.31).connect(band).connect(g);
      hum.connect(this.filter('lowpass', 260, 0.7)).connect(humGain).connect(g);
      g.connect(panner).connect(trafficBus);
      this.voices.push({ id: -1, gain: g, noise: band, hum, panner });
    }

    // --- ambience
    const city = this.gain(0), park = this.gain(0);
    this.loop(brown).connect(this.filter('lowpass', 240, 0.5)).connect(city);
    this.loop(noise, 1.3).connect(this.filter('bandpass', 1100, 0.3)).connect(this.gain(0.05)).connect(city);
    this.loop(noise, 0.5).connect(this.filter('highpass', 2600)).connect(this.filter('lowpass', 7500)).connect(park);
    city.connect(fxBus); park.connect(fxBus);

    this.nodes = {
      master, drive, cabin, engineBus, fxBus, musicBus, analyser, engA, engB, engFilter, engTone, engNoise, engNoiseFilter, engAm, engAmDepth,
      roll, rollFilter, squeal, squealA, squealB, squealTone, wind, windFilter, curbScrape, bodyScrape, horn, city, park, noise, brown,
    };
    this.music = new MusicBox(c, musicBus);
    this.setScene(this.scene);
  }
}
