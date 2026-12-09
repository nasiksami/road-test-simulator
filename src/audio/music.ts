import { musicBar, MUSIC_BAR_SECONDS } from './musicScore';

/* The menu and score-screen music (R4): a slow, quiet piece played by the game itself, written out in
   `musicScore.ts`. It is our own work (no recording, no licence to record). It never plays while driving.

   Each bar is a soft chord (a pad) with a few plucked notes over it, sent through an echo. Bars are scheduled a
   little ahead of the audio clock from `tick()`, which the frame loop calls. */

const AHEAD = 0.6;          // seconds of music kept scheduled ahead
const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

export class MusicBox {
  private readonly out: GainNode;
  private readonly gate: GainNode;
  private on = false;
  private bar = 0;
  private nextAt = 0;

  constructor(private readonly ctx: AudioContext, bus: AudioNode) {
    this.gate = ctx.createGain();
    this.gate.gain.value = 0;
    this.out = ctx.createGain();
    this.out.gain.value = 1;
    // An echo: three eighths of a second, fed back on itself, darker each time round.
    const delay = ctx.createDelay(1), feedback = ctx.createGain(), dark = ctx.createBiquadFilter(), wet = ctx.createGain();
    delay.delayTime.value = 0.375; feedback.gain.value = 0.38; dark.type = 'lowpass'; dark.frequency.value = 1800; wet.gain.value = 0.35;
    this.out.connect(this.gate);
    this.out.connect(delay); delay.connect(dark).connect(feedback).connect(delay); dark.connect(wet).connect(this.gate);
    this.gate.connect(bus);
  }

  get playing(): boolean { return this.on; }

  /** Fade in (starting from the first bar) or fade out. */
  play(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    const t = this.ctx.currentTime;
    this.gate.gain.cancelScheduledValues(t);
    this.gate.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.8 : 0.25);
    if (on) { this.bar = 0; this.nextAt = t + 0.15; }
  }

  /** Schedule whatever bars fall due. Call every frame. */
  tick(): void {
    if (!this.on) return;
    const t = this.ctx.currentTime;
    // After a long pause in the tab, start from now and do not pile up the missed bars.
    if (this.nextAt < t - MUSIC_BAR_SECONDS) this.nextAt = t + 0.1;
    while (this.nextAt < t + AHEAD) {
      const bar = musicBar(this.bar++);
      for (const m of bar.pad) this.pad(midiHz(m), this.nextAt, MUSIC_BAR_SECONDS);
      for (const n of bar.notes) this.pluck(midiHz(n.midi), this.nextAt + n.at, n.level);
      this.nextAt += MUSIC_BAR_SECONDS;
    }
  }

  /** One note of the chord: two slightly detuned waves through a dark filter, swelling in and out over the bar. */
  private pad(hz: number, at: number, seconds: number): void {
    const c = this.ctx, g = c.createGain(), f = c.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 700; f.Q.value = 0.4;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.045, at + seconds * 0.35);
    g.gain.linearRampToValueAtTime(0.03, at + seconds * 0.8);
    g.gain.linearRampToValueAtTime(0, at + seconds * 1.25);
    for (const detune of [-6, 6]) {
      const o = c.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = hz; o.detune.value = detune;
      o.connect(f);
      o.start(at); o.stop(at + seconds * 1.3);
    }
    f.connect(g).connect(this.out);
  }

  /** A plucked note: a quick start and a long fall, like an electric piano. */
  private pluck(hz: number, at: number, level: number): void {
    const c = this.ctx, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), g2 = c.createGain();
    o.type = 'sine'; o.frequency.value = hz;
    o2.type = 'sine'; o2.frequency.value = hz * 2; g2.gain.value = 0.25;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.11 * level, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0004, at + 1.6);
    o.connect(g); o2.connect(g2).connect(g);
    g.connect(this.out);
    o.start(at); o.stop(at + 1.7); o2.start(at); o2.stop(at + 1.7);
  }
}
