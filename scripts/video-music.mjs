/* global OfflineAudioContext, btoa */
// The game's own menu music as a sound file, for the time-lapse video: the game's music player (src/audio/music.ts)
// run headless against an offline audio context, so the file is exactly what the menu plays.
//   node scripts/video-music.mjs <out.wav> [seconds=40]
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const out = process.argv[2], seconds = Number(process.argv[3] ?? 40);
const server = await createServer({ server: { port: 5198, strictPort: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  const b64 = await page.evaluate(async (seconds) => {
    const { MusicBox } = await import('/src/audio/music.ts');
    const { musicBar, MUSIC_BAR_SECONDS } = await import('/src/audio/musicScore.ts');
    const rate = 48000, ctx = new OfflineAudioContext(2, rate * seconds, rate);
    const box = new MusicBox(ctx, ctx.destination);
    box.play(true);
    // The player schedules bars a little ahead of the clock as the game runs; offline, all of them at once.
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    for (let n = 0, at = 0.15; at < seconds; n++, at += MUSIC_BAR_SECONDS) {
      const bar = musicBar(n);
      for (const m of bar.pad) box.pad(hz(m), at, MUSIC_BAR_SECONDS);
      for (const note of bar.notes) box.pluck(hz(note.midi), at + note.at, note.level);
    }
    const buf = await ctx.startRendering();
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    let peak = 0;
    for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    // Menu music is quiet in the game; for a film on its own it is brought up to just under full level.
    const gain = peak > 0 ? 0.89 / peak : 1;
    const bytes = new Uint8Array(44 + L.length * 4), v = new DataView(bytes.buffer);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + L.length * 4, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, L.length * 4, true);
    for (let i = 0; i < L.length; i++) { v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i] * gain)) * 32767, true); v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i] * gain)) * 32767, true); }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return JSON.stringify({ peak, wav: btoa(bin) });
  }, seconds);
  const { peak, wav } = JSON.parse(b64);
  writeFileSync(out, Buffer.from(wav, 'base64'));
  console.log(`${out}: ${seconds} s, peak before levelling ${peak.toFixed(3)}`);
} finally {
  await browser.close();
  await server.close();
}
