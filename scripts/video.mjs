// The development time-lapse video: frames for a 1920x1080 film and a 1080x1920 vertical cut, from the screenshots
// in docs/shots/ and the live clip filmed by scripts/video-drive.mjs.
//   node scripts/video.mjs sheet            contact sheets (one frame a step) into videos/
//   node scripts/video.mjs frames [wide|tall]   every frame, into videos/work/<layout>/
// ffmpeg then only joins the frames and the music. Captions and timing are all in STEPS below.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const FPS = 30, STILL = 1.6, FADE = 0.3, END = 4.5, ZOOM = 0.05;
const S = 'docs/shots/';
// focus: where the middle of the square picture of the vertical cut sits across the screenshot (0 left, 1 right).
export const STEPS = [
  { tag: 'Day 1 · Dec 2', text: 'Day 1: a box on a road', file: S + 'r1/2-chase-stop-sign-before.png' },
  { tag: 'Day 1 · Dec 2', text: 'Real sky and sunlight', file: S + 'r1/2-chase-stop-sign-after.png' },
  { tag: 'Day 1 · Dec 2', text: 'A real car', file: S + 'r2a-sedan/5-car-three-quarter-after.png', focus: 0.56 },
  { tag: 'Day 1 · Dec 2', text: 'Real cockpit and mirrors', file: S + 'r2d/1-drivers-seat-after.png', focus: 0.62 },
  { tag: 'Day 2 · Dec 3', text: 'Shoulder checks that count', file: S + 'r3a/extra-cockpit-b-look-back.png' },
  { tag: 'Day 2 · Dec 3', text: 'Proper roads, curbs and crosswalks', file: S + 'r5a/3-intersection-corner-after.png', focus: 0.4 },
  { tag: 'Day 2 · Dec 3', text: 'Houses and trees', file: S + 'r5c/3-intersection-corner-after.png', focus: 0.4 },
  { tag: 'Day 2 · Dec 3', text: 'Parked cars, signs and street lights', file: S + 'r5d/2-chase-stop-sign-after.png', focus: 0.52 },
  { tag: 'Day 3 · Dec 4', text: 'Every lane mapped for traffic', file: S + 'r6a/lanes-harvest-above.png', focus: 0.55 },
  { tag: 'Day 3 · Dec 4', text: 'Other cars on the road', file: S + 'r6b/traffic-four-models.png', focus: 0.45 },
  { tag: 'Day 6 · Dec 7', text: 'Traffic that yields', file: S + 'r6c2/car-clearing-box.png', focus: 0.5 },
  { tag: 'Day 6 · Dec 7', text: 'Real Saskatoon streets from OpenStreetMap', file: S + 'r8a/world.png', focus: 0.45 },
  { tag: 'Day 6 · Dec 7', text: 'Roads built from the map', file: S + 'r8c/3-city-park-chase-after.png' },
  { tag: 'Day 6 · Dec 7', text: 'Buildings, trees and parked cars', file: S + 'r8d/3-city-park-chase-after.png' },
  { tag: 'Day 7 · Dec 8', text: 'Traffic on real streets', file: S + 'r8e/3-city-park-seat-after.png', focus: 0.58 },
];
const DRIVE = { tag: 'Day 7 · Dec 8', text: 'Now drive it', wide: 'videos/work/drive-wide', tall: 'videos/work/drive-square' };
const CARD = { title: 'Road Test Practice', place: 'Saskatoon', credit: 'Map data © OpenStreetMap contributors', small: 'An independent practice tool. Not affiliated with SGI.' };

const LAYOUT = { wide: { w: 1920, h: 1080 }, tall: { w: 1080, h: 1920, pic: 1080, picTop: 330 } };
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const FONT = `font-family="Segoe UI, Arial, sans-serif"`;
function wrap(text, max) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + word).length > max) lines.push(word); else lines[lines.length - 1] = last ? last + ' ' + word : word;
  }
  return lines;
}

/** The caption of a step, as a picture with a clear background, to lay over the frame. */
function overlay(layout, step) {
  const { w, h } = LAYOUT[layout];
  if (layout === 'wide') {
    return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.82"/></linearGradient></defs>
      <rect x="0" y="${h - 380}" width="${w}" height="380" fill="url(#g)"/>
      <text x="96" y="${h - 176}" ${FONT} font-size="40" font-weight="700" fill="#ffc94d" letter-spacing="3">${esc(step.tag.toUpperCase())}</text>
      <text x="96" y="${h - 84}" ${FONT} font-size="84" font-weight="700" fill="#fff">${esc(step.text)}</text>
    </svg>`)).png().toBuffer();
  }
  const L = LAYOUT.tall, lines = wrap(step.text, 19), y0 = L.picTop + L.pic + 130;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <text x="${w / 2}" y="210" text-anchor="middle" ${FONT} font-size="38" font-weight="700" fill="#fff" fill-opacity="0.85" letter-spacing="5">ROAD TEST PRACTICE · SASKATOON</text>
    <text x="64" y="${y0}" ${FONT} font-size="44" font-weight="700" fill="#ffc94d" letter-spacing="3">${esc(step.tag.toUpperCase())}</text>
    ${lines.map((l, i) => `<text x="64" y="${y0 + 110 + i * 108}" ${FONT} font-size="92" font-weight="700" fill="#fff">${esc(l)}</text>`).join('')}
  </svg>`)).png().toBuffer();
}

/** A screenshot (or film frame) laid out for the layout, zoomed in by z (0 to ZOOM). Raw RGB. */
async function picture(layout, file, z, focus = 0.5, square = null) {
  const { w, h } = LAYOUT[layout];
  if (layout === 'wide') {
    const zw = Math.round(w * (1 + z)), zh = Math.round(h * (1 + z));
    return sharp(file).resize(zw, zh, { fit: 'cover' }).extract({ left: Math.floor((zw - w) / 2), top: Math.floor((zh - h) / 2), width: w, height: h }).removeAlpha().raw().toBuffer();
  }
  const L = LAYOUT.tall, src = square ?? file;
  const meta = await sharp(file).metadata();
  // The square picture: as tall as the screenshot, its middle at `focus` across it.
  let pic;
  if (square) pic = sharp(square).resize(L.pic, L.pic);
  else {
    const side = Math.min(meta.width, meta.height), left = Math.max(0, Math.min(meta.width - side, Math.round(meta.width * focus - side / 2)));
    const zs = Math.round(L.pic * (1 + z));
    pic = sharp(await sharp(file).extract({ left, top: Math.floor((meta.height - side) / 2), width: side, height: side }).resize(zs, zs).toBuffer()).extract({ left: Math.floor((zs - L.pic) / 2), top: Math.floor((zs - L.pic) / 2), width: L.pic, height: L.pic });
  }
  // Behind it: the same picture, blurred and darkened, filling the screen.
  const back = await sharp(src).resize(w / 24, h / 24, { fit: 'cover' }).blur(3).modulate({ brightness: 0.38 }).resize(w, h).removeAlpha().toBuffer();
  return sharp(back).composite([{ input: await pic.png().toBuffer(), left: 0, top: L.picTop }]).removeAlpha().raw().toBuffer();
}

const withOverlay = async (layout, raw, over) => {
  const { w, h } = LAYOUT[layout];
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).composite([{ input: over }]).removeAlpha().raw().toBuffer();
};
const blend = (a, b, k) => { const out = Buffer.allocUnsafe(a.length); for (let i = 0; i < a.length; i++) out[i] = a[i] + (b[i] - a[i]) * k; return out; };

async function endCard(layout, driveDir) {
  const { w, h } = LAYOUT[layout];
  const files = readdirSync(driveDir).filter((f) => f.endsWith('.png')).sort();
  const back = await sharp(join(driveDir, files[files.length - 1])).resize(w / 8, h / 8, { fit: 'cover' }).blur(8).modulate({ brightness: 0.3 }).resize(w, h).removeAlpha().toBuffer();
  const k = layout === 'wide' ? 1 : 0.82, cy = h / 2;
  const text = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <text x="${w / 2}" y="${cy - 60 * k}" text-anchor="middle" ${FONT} font-size="${132 * k}" font-weight="700" fill="#fff">${esc(CARD.title)}</text>
    <text x="${w / 2}" y="${cy + 70 * k}" text-anchor="middle" ${FONT} font-size="${84 * k}" font-weight="600" fill="#ffc94d">${esc(CARD.place)}</text>
    <text x="${w / 2}" y="${cy + 230 * k}" text-anchor="middle" ${FONT} font-size="${44 * k}" fill="#fff">${esc(CARD.credit)}</text>
    <text x="${w / 2}" y="${cy + 300 * k}" text-anchor="middle" ${FONT} font-size="${32 * k}" fill="#fff" fill-opacity="0.75">${esc(CARD.small)}</text>
  </svg>`);
  return sharp(back).composite([{ input: text }]).removeAlpha().raw().toBuffer();
}

/** The film as a list of scenes: each gives the raw frame at t seconds into it. */
async function scenes(layout) {
  const list = [];
  for (const step of STEPS) {
    const over = await overlay(layout, step);
    list.push({ name: step.text, seconds: STILL, frame: async (t) => withOverlay(layout, await picture(layout, step.file, (ZOOM * t) / STILL, step.focus), over) });
  }
  const dir = DRIVE[layout], files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
  const over = await overlay(layout, DRIVE);
  list.push({ name: DRIVE.text, seconds: files.length / FPS, frame: async (t) => {
    const f = join(dir, files[Math.min(files.length - 1, Math.round(t * FPS))]);
    // The caption is over the game's own speed readout in the wide film: it goes after the first seconds.
    const raw = await picture(layout, f, 0, 0.5, layout === 'tall' ? f : null);
    if (layout === 'tall' || t < 2.2) return withOverlay(layout, raw, over);
    return t < 2.7 ? blend(await withOverlay(layout, raw, over), raw, (t - 2.2) / 0.5) : raw;
  } });
  const card = await endCard(layout, dir);
  list.push({ name: 'end card', seconds: END, frame: async () => card });
  return list;
}

const mode = process.argv[2];
mkdirSync('videos', { recursive: true });
if (mode === 'sheet') {
  for (const layout of ['wide', 'tall']) {
    const { w, h } = LAYOUT[layout], list = await scenes(layout);
    // One frame a step (two of the drive: chase, then the driver's seat), each from the middle of its time.
    const shots = [];
    for (const s of list) for (const at of s.name === DRIVE.text ? [0.25, 0.8] : [0.5]) shots.push(await s.frame(s.seconds * at));
    const cols = layout === 'wide' ? 4 : 6, tw = layout === 'wide' ? 640 : 360, th = Math.round((tw * h) / w), rows = Math.ceil(shots.length / cols);
    const parts = [];
    for (let i = 0; i < shots.length; i++) parts.push({ input: await sharp(shots[i], { raw: { width: w, height: h, channels: 3 } }).resize(tw, th).png().toBuffer(), left: (i % cols) * (tw + 8) + 8, top: Math.floor(i / cols) * (th + 8) + 8 });
    const out = `videos/contact-sheet-${layout}.png`;
    await sharp({ create: { width: cols * (tw + 8) + 8, height: rows * (th + 8) + 8, channels: 3, background: '#181818' } }).composite(parts).png().toFile(out);
    const total = list.reduce((n, s) => n + s.seconds, 0) - FADE * (list.length - 1);
    console.log(`${out}: ${shots.length} frames; the film runs ${total.toFixed(1)} s`);
  }
} else if (mode === 'frames') {
  for (const layout of process.argv[3] ? [process.argv[3]] : ['wide', 'tall']) {
    const { w, h } = LAYOUT[layout], list = await scenes(layout), dir = `videos/work/${layout}`;
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    // Each scene starts FADE before the one before it ends, and fades in over it.
    let start = 0;
    for (const s of list) { s.start = start; start += s.seconds - FADE; }
    const total = start + FADE, frames = Math.round(total * FPS);
    for (let n = 0; n < frames; n++) {
      const t = n / FPS;
      const i = list.findLastIndex((s) => s.start <= t), s = list[i], prev = list[i - 1];
      let raw = await s.frame(t - s.start);
      if (prev && t - s.start < FADE) raw = blend(await prev.frame(Math.min(prev.seconds, t - prev.start)), raw, (t - s.start) / FADE);
      // The last half second fades to black.
      const left = total - t;
      if (left < 0.5) raw = blend(Buffer.alloc(raw.length), raw, left / 0.5);
      await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toFile(join(dir, `${String(n).padStart(5, '0')}.jpg`));
      if (n % 150 === 0) console.log(`${layout}: frame ${n} of ${frames}`);
    }
    console.log(`${dir}: ${frames} frames, ${total.toFixed(1)} s at ${FPS} fps`);
  }
} else console.log('usage: node scripts/video.mjs sheet | frames [wide|tall]');
