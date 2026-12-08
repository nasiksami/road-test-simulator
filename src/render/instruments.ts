import * as THREE from 'three';
import { lamps } from '../sim/lamps';
import type { SimState } from '../sim/types';

/* The instrument panel in the binnacle, drawn on a canvas from the sim's state: speedometer (km/h), tachometer,
   fuel and temperature gauges, the gear selector letters, indicator arrows and warning lamps.
   Everything is drawn here, so no picture files are needed.
   The needles, their hubs and the indicator arrows are drawn by the gauge material's shader from uniforms, not on the
   canvas: re-uploading the canvas (with its mipmaps) cost about 6.5 ms of GPU time per upload on integrated graphics,
   and the needles move almost every frame. The temperature bar's lit segments are drawn by the shader too: a segment
   lights every 11 seconds while the engine warms, and each one was an upload that held the graphics process for 20 to
   26 ms on the built-in AMD chip, a dropped frame every time (traced, R8 performance pass). The canvas holds the dial
   faces and is redrawn only when the gear, the low-beam tell-tale or the bulb check changes. */

const W = 1024;
const H = 368;
const MS_TO_KMH = 3.6;
const SPEEDO_MAX = 200;   // km/h
const TACHO_MAX = 8000;   // rpm
/** Needle sweep of the two big dials: from 7 o'clock round to 5 o'clock. */
const SWEEP_START = (225 * Math.PI) / 180;
const SWEEP = (270 * Math.PI) / 180;
/** Warning lamps light for this long after the drive starts, as a real car checks its bulbs. */
const BULB_CHECK_S = 2.5;
/** Fuel level shown (0 to 1). The sim has no fuel; this is display only. */
const FUEL = 0.68;
/** The temperature gauge comes up from cold to normal (the middle of its bar) in this many seconds and stays
    there. Display only. */
const WARM_UP_S = 90;
const TEMP_COLD = 0.15, TEMP_NORMAL = 0.5;

const INK = '#e8edf2';
const DIM = '#5b6168';
const RED = '#ff3b30';
const AMBER = '#ffae1a';
const GREEN = '#36d35f';

/** Needle angle for a value (radians, counter-clockwise from 3 o'clock, as `polar` takes it). */
const needleAngle = (v: number, max: number): number => SWEEP_START - (Math.min(max, Math.max(0, v)) / max) * SWEEP;

/** Dial geometry on the canvas, shared with the shader: radius, centre height, speedometer and tachometer centres. */
const DIAL = { r: 166, cy: 186, left: 262, right: 762 } as const;
const ARROW_Y = 40, ARROW_LEFT_X = 470, ARROW_RIGHT_X = 554;
/** The fuel and temperature bars: segments, width, height and gap on the canvas (px), and how far below a dial's centre. */
const BAR = { segments: 8, w: 112, h: 12, gap: 3, below: 112 } as const;
const BAR_SEG = (BAR.w - BAR.gap * (BAR.segments - 1)) / BAR.segments;

export interface InstrumentInput {
  kmh: number;
  rpm: number;
  redline: number;
  gear: 'P' | 'R' | 'N' | 'D';
  left: boolean;
  right: boolean;
  lowBeam: boolean;
  bulbCheck: boolean;
  temp: number;
}

/** What the panel shows for this sim state. */
export function instrumentInput(sim: SimState, redline: number): InstrumentInput {
  const c = sim.car;
  const lit = lamps(sim);
  return {
    kmh: Math.abs(c.v) * MS_TO_KMH,
    rpm: c.rpm,
    redline,
    gear: c.park ? 'P' : c.gear < 0 ? 'R' : 'D',
    left: lit.left,
    right: lit.right,
    lowBeam: lit.lowBeam,
    bulbCheck: sim.phase === 'driving' && sim.t < BULB_CHECK_S,
    temp: engineTemp(sim.t),
  };
}

/** The temperature shown (0 cold to 1 hot) `t` seconds into a drive: up to normal, then steady. */
export function engineTemp(t: number): number {
  return TEMP_COLD + (TEMP_NORMAL - TEMP_COLD) * Math.min(1, Math.max(0, t) / WARM_UP_S);
}

export class Instruments {
  readonly texture: THREE.CanvasTexture;
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private key = '';
  /** Read by the gauge shader every frame: needle angles (speedometer, tachometer) and arrows lit (left, right). */
  readonly uniforms = {
    gaugeNeedles: { value: new THREE.Vector2(SWEEP_START, SWEEP_START) },
    gaugeArrows: { value: new THREE.Vector2() },
    gaugeNeedleColour: { value: new THREE.Color('#ff5a1f') },
    gaugeHubColour: { value: new THREE.Color('#1c2026') },
    // An arrow's off colour over its lit colour, per channel (linear).
    gaugeArrowDim: { value: new THREE.Vector3() },
    // Temperature bar: segments lit, then the lit colour (linear).
    gaugeTemp: { value: new THREE.Vector4() },
  };
  private readonly tempInk = new THREE.Color(INK);
  private readonly tempHot = new THREE.Color(RED);

  constructor() {
    this.canvas.width = W;
    this.canvas.height = H;
    const g = this.canvas.getContext('2d');
    if (!g) throw new Error('No 2D canvas');
    this.g = g;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false;   // the model's texture coordinates run down the picture, as glTF's do
    this.texture.anisotropy = 4;
    const on = new THREE.Color(GREEN), off = new THREE.Color('#0f2a17');
    this.uniforms.gaugeArrowDim.value.set(off.r / on.r, off.g / on.g, off.b / on.b);
  }

  /** Shader addition for the gauge face's material (emissive map = this texture): needles, hubs, arrows. */
  patch(shader: { uniforms: Record<string, unknown>; fragmentShader: string }): void {
    Object.assign(shader.uniforms, this.uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GAUGE_DECLARE}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${GAUGE_FRAGMENT}`);
  }

  /** Redraw if anything visible changed. */
  update(s: InstrumentInput): void {
    this.uniforms.gaugeNeedles.value.set(needleAngle(s.kmh, SPEEDO_MAX), needleAngle(s.rpm, TACHO_MAX));
    this.uniforms.gaugeArrows.value.set(s.left || s.bulbCheck ? 1 : 0, s.right || s.bulbCheck ? 1 : 0);
    const lit = s.temp > 0.9 ? this.tempHot : this.tempInk;
    this.uniforms.gaugeTemp.value.set(barSegments(s.temp), lit.r, lit.g, lit.b);
    const key = [s.gear, s.lowBeam, s.bulbCheck, s.redline].join();
    if (key === this.key) return;
    this.key = key;
    this.draw(s);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }

  private draw(s: InstrumentInput): void {
    const g = this.g;
    g.fillStyle = '#050608';
    g.fillRect(0, 0, W, H);

    // Speedometer left, tachometer right; fuel and temperature sit in the gap at the bottom of each dial.
    const { r, cy, left, right } = DIAL;
    dial(g, left, cy, r, SPEEDO_MAX, 20, 10, null, (v) => String(v));
    dial(g, right, cy, r, TACHO_MAX, 1000, 500, s.redline, (v) => String(v / 1000));
    label(g, left, cy + 46, 'km/h', 26);
    label(g, right, cy + 46, 'x1000 r/min', 22);
    barGauge(g, left, cy + BAR.below, 'E', 'F', FUEL, FUEL < 0.15);
    // Drawn unlit: the shader lights the temperature segments.
    barGauge(g, right, cy + BAR.below, 'C', 'H', 0, false);
    fuelIcon(g, left, cy + 82);
    tempIcon(g, right, cy + 80);

    // Gear selector between the dials.
    const letters = ['P', 'R', 'N', 'D'] as const;
    g.font = 'bold 34px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    letters.forEach((letter, i) => {
      const x = 512 - 45 + i * 30, y = 318;
      g.fillStyle = letter === s.gear ? INK : DIM;
      g.font = letter === s.gear ? 'bold 34px sans-serif' : 'bold 26px sans-serif';
      g.fillText(letter, x, y);
    });

    // Indicator arrows above the gear letters, drawn lit: the shader dims an arrow while it is off.
    arrow(g, ARROW_LEFT_X, ARROW_Y, -1, GREEN);
    arrow(g, ARROW_RIGHT_X, ARROW_Y, 1, GREEN);
    // Low-beam tell-tale between them.
    lowBeamLamp(g, 512, 40, s.lowBeam || s.bulbCheck ? GREEN : '#0f2a17');

    // Warning lamps: dark until the bulb check at the start.
    const on = s.bulbCheck;
    batteryLamp(g, 480, 120, on ? RED : '#2a0c0a');
    oilLamp(g, 544, 120, on ? RED : '#2a0c0a');
    engineLamp(g, 480, 180, on ? AMBER : '#2b1f08');
    brakeLamp(g, 544, 180, on ? RED : '#2a0c0a');
    absLamp(g, 512, 240, on ? AMBER : '#2b1f08');
  }
}

/** How many of a bar gauge's segments are lit. */
function barSegments(value: number, segments = 8): number {
  return Math.round(Math.min(1, Math.max(0, value)) * segments);
}

/* The gauge shader works in canvas pixels (the texture's v runs down the picture, as the canvas's y does). Each needle
   runs from 22 px behind the hub to 12 px short of the rim, 6 px wide with round ends, under a 16 px hub. Coverage
   is spread over one screen pixel, so a far needle thins out the way a mipmapped one did. */
const GAUGE_DECLARE = /* glsl */ `
uniform vec2 gaugeNeedles;
uniform vec2 gaugeArrows;
uniform vec3 gaugeNeedleColour;
uniform vec3 gaugeHubColour;
uniform vec3 gaugeArrowDim;
uniform vec4 gaugeTemp;
vec3 gaugeTempBar( vec3 colour, vec2 p, vec3 light ) {
  vec2 q = p - vec2( ${(DIAL.right - BAR.w / 2).toFixed(1)}, ${(DIAL.cy + BAR.below - BAR.h / 2).toFixed(1)} );
  if ( q.x < 0.0 || q.x >= ${BAR.w.toFixed(1)} || q.y < 0.0 || q.y >= ${BAR.h.toFixed(1)} ) return colour;
  float pitch = ${(BAR_SEG + BAR.gap).toFixed(3)};
  float i = floor( q.x / pitch );
  return q.x - i * pitch < ${BAR_SEG.toFixed(3)} && i < gaugeTemp.x ? light * gaugeTemp.yzw : colour;
}
float gaugeSegment( vec2 p, vec2 a, vec2 b ) {
  vec2 pa = p - a, ba = b - a;
  return length( pa - ba * clamp( dot( pa, ba ) / dot( ba, ba ), 0.0, 1.0 ) );
}
vec3 gaugeNeedle( vec3 colour, vec2 p, vec2 centre, float angle, float px ) {
  vec2 u = vec2( cos( angle ), -sin( angle ) );
  float d = gaugeSegment( p, centre - u * 22.0, centre + u * ${(DIAL.r - 12).toFixed(1)} );
  colour = mix( colour, gaugeNeedleColour, clamp( ( 3.0 - d ) / px + 0.5, 0.0, 1.0 ) );
  return mix( colour, gaugeHubColour, clamp( ( 16.0 - length( p - centre ) ) / px + 0.5, 0.0, 1.0 ) );
}
vec3 gaugeArrow( vec3 colour, vec2 p, vec2 centre, float lit ) {
  // Green pixels inside the arrow's box are the arrow (drawn lit); dim them while it is off.
  bool inBox = all( lessThan( abs( p - centre ), vec2( 26.0, 22.0 ) ) );
  bool green = colour.g > colour.r * 1.5 && colour.g > colour.b * 1.5;
  return inBox && green ? colour * mix( gaugeArrowDim, vec3( 1.0 ), lit ) : colour;
}
`;
const GAUGE_FRAGMENT = /* glsl */ `
{
  vec2 gp = vEmissiveMapUv * vec2( ${W.toFixed(1)}, ${H.toFixed(1)} );
  float px = max( length( fwidth( gp ) ), 1.0 );
  vec3 c = totalEmissiveRadiance;
  c = gaugeTempBar( c, gp, emissive );
  c = gaugeArrow( c, gp, vec2( ${ARROW_LEFT_X.toFixed(1)}, ${ARROW_Y.toFixed(1)} ), gaugeArrows.x );
  c = gaugeArrow( c, gp, vec2( ${ARROW_RIGHT_X.toFixed(1)}, ${ARROW_Y.toFixed(1)} ), gaugeArrows.y );
  c = gaugeNeedle( c, gp, vec2( ${DIAL.left.toFixed(1)}, ${DIAL.cy.toFixed(1)} ), gaugeNeedles.x, px );
  c = gaugeNeedle( c, gp, vec2( ${DIAL.right.toFixed(1)}, ${DIAL.cy.toFixed(1)} ), gaugeNeedles.y, px );
  totalEmissiveRadiance = c;
}
`;

function polar(cx: number, cy: number, radius: number, a: number): [number, number] {
  return [cx + Math.cos(a) * radius, cy - Math.sin(a) * radius];
}

/** A round dial face: ticks, numbers and an optional red zone from `red`. The needle is drawn by the shader. */
function dial(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, max: number, major: number, minor: number,
  red: number | null, text: (v: number) => string): void {
  const angle = (v: number): number => needleAngle(v, max);
  g.fillStyle = '#0b0d10';
  g.beginPath();
  g.arc(cx, cy, r + 6, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#2b3036';
  g.lineWidth = 4;
  g.stroke();
  if (red !== null) {
    g.strokeStyle = RED;
    g.lineWidth = 12;
    g.beginPath();
    g.arc(cx, cy, r - 10, -angle(red), -angle(max));
    g.stroke();
  }
  for (let v = 0; v <= max + 1e-6; v += minor) {
    const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
    const a = angle(v);
    const [x0, y0] = polar(cx, cy, r - 4, a);
    const [x1, y1] = polar(cx, cy, r - (isMajor ? 26 : 15), a);
    g.strokeStyle = red !== null && v >= red ? RED : INK;
    g.lineWidth = isMajor ? 5 : 2.5;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    if (isMajor) {
      const [tx, ty] = polar(cx, cy, r - 50, a);
      g.fillStyle = INK;
      g.font = 'bold 26px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text(v), tx, ty);
    }
  }
}

function label(g: CanvasRenderingContext2D, x: number, y: number, text: string, size: number): void {
  g.fillStyle = '#9aa3ad';
  g.font = `${size}px sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y);
}

/** The low-beam symbol: a lamp shape with beams slanting down to the left. */
function lowBeamLamp(g: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  g.save();
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 4;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx + 4, cy - 13);
  g.quadraticCurveTo(cx + 22, cy, cx + 4, cy + 13);
  g.closePath();
  g.fill();
  for (let i = -1; i <= 1; i++) {
    g.beginPath();
    g.moveTo(cx - 2, cy + i * 9);
    g.lineTo(cx - 18, cy + i * 9 + 5);
    g.stroke();
  }
  g.restore();
}

/** A short level bar from `low` (left) to `high` (right), filled to `value`. */
function barGauge(g: CanvasRenderingContext2D, cx: number, cy: number, low: string, high: string, value: number, warn: boolean): void {
  const { segments, w, h, gap } = BAR;
  const lit = barSegments(value, segments);
  const seg = BAR_SEG;
  for (let i = 0; i < segments; i++) {
    g.fillStyle = i < lit ? (warn ? RED : INK) : '#22262b';
    g.fillRect(cx - w / 2 + i * (seg + gap), cy - h / 2, seg, h);
  }
  label(g, cx - w / 2 - 16, cy, low, 22);
  label(g, cx + w / 2 + 16, cy, high, 22);
}

/** A small upright arc gauge from `low` (bottom) to `high` (top). Kept for a later panel layout. */
export function smallGauge(g: CanvasRenderingContext2D, cx: number, cy: number, low: string, high: string, value: number, warn: boolean): void {
  const r = 70, a0 = (-50 * Math.PI) / 180, a1 = (50 * Math.PI) / 180;
  const side = cx < W / 2 ? 1 : -1;   // arcs open toward the middle of the panel
  const at = (f: number): number => (side > 0 ? Math.PI : 0) - side * (a0 + (a1 - a0) * f);
  g.strokeStyle = '#2b3036';
  g.lineWidth = 3;
  g.beginPath();
  for (let i = 0; i <= 20; i++) {
    const [x, y] = polar(cx + side * 40, cy, r, at(i / 20));
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
  for (let i = 0; i <= 4; i++) {
    const a = at(i / 4);
    const [x0, y0] = polar(cx + side * 40, cy, r, a);
    const [x1, y1] = polar(cx + side * 40, cy, r - (i % 2 === 0 ? 14 : 8), a);
    g.strokeStyle = i === 0 && low === 'E' ? RED : i === 4 && high === 'H' ? RED : INK;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  }
  const [lx, ly] = polar(cx + side * 40, cy, r + 18, at(0));
  const [hx, hy] = polar(cx + side * 40, cy, r + 18, at(1));
  label(g, lx, ly, low, 22);
  label(g, hx, hy, high, 22);
  const a = at(Math.min(1, Math.max(0, value)));
  const [nx, ny] = polar(cx + side * 40, cy, r - 4, a);
  const [bx, by] = polar(cx + side * 40, cy, r - 40, a);
  g.strokeStyle = warn ? RED : '#ff5a1f';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(bx, by);
  g.lineTo(nx, ny);
  g.stroke();
}

function arrow(g: CanvasRenderingContext2D, x: number, y: number, dir: -1 | 1, color: string): void {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x + dir * 22, y);
  g.lineTo(x, y - 18);
  g.lineTo(x, y - 8);
  g.lineTo(x - dir * 18, y - 8);
  g.lineTo(x - dir * 18, y + 8);
  g.lineTo(x, y + 8);
  g.lineTo(x, y + 18);
  g.closePath();
  g.fill();
}

function batteryLamp(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 4;
  g.strokeRect(x - 20, y - 12, 40, 26);
  g.fillRect(x - 15, y - 18, 8, 6);
  g.fillRect(x + 7, y - 18, 8, 6);
  g.fillRect(x - 15, y - 1, 9, 3);   // minus
  g.fillRect(x + 6, y - 1, 9, 3);    // plus
  g.fillRect(x + 9, y - 4, 3, 9);
}

function oilLamp(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  // A simplified oil can with a drop.
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x - 22, y - 6);
  g.lineTo(x - 8, y - 6);
  g.lineTo(x - 4, y - 12);
  g.lineTo(x + 6, y - 12);
  g.lineTo(x + 8, y - 6);
  g.lineTo(x + 20, y - 10);
  g.lineTo(x + 8, y + 10);
  g.lineTo(x - 18, y + 10);
  g.closePath();
  g.fill();
  g.beginPath();
  g.arc(x + 22, y + 6, 3.5, 0, Math.PI * 2);
  g.fill();
}

function engineLamp(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  // Outline of an engine block.
  g.strokeStyle = color;
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(x - 16, y - 8);
  g.lineTo(x - 8, y - 8);
  g.lineTo(x - 8, y - 14);
  g.lineTo(x + 6, y - 14);
  g.lineTo(x + 6, y - 8);
  g.lineTo(x + 14, y - 8);
  g.lineTo(x + 14, y - 3);
  g.lineTo(x + 22, y - 3);
  g.lineTo(x + 22, y + 9);
  g.lineTo(x + 14, y + 9);
  g.lineTo(x + 14, y + 14);
  g.lineTo(x - 16, y + 14);
  g.closePath();
  g.moveTo(x - 16, y + 3);
  g.lineTo(x - 24, y + 3);
  g.stroke();
}

function brakeLamp(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 4;
  g.beginPath();
  g.arc(x, y, 13, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(x, y, 20, Math.PI * 0.7, Math.PI * 1.3);
  g.stroke();
  g.beginPath();
  g.arc(x, y, 20, -Math.PI * 0.3, Math.PI * 0.3);
  g.stroke();
  g.font = 'bold 20px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('!', x, y + 1);
}

function absLamp(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  brakeRing(g, x, y, color);
  g.fillStyle = color;
  g.font = 'bold 15px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('ABS', x, y + 1);
}

function brakeRing(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  g.strokeStyle = color;
  g.lineWidth = 3;
  g.beginPath();
  g.arc(x, y, 17, 0, Math.PI * 2);
  g.stroke();
}

function fuelIcon(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.fillStyle = '#9aa3ad';
  g.fillRect(x - 9, y - 12, 14, 24);
  g.fillStyle = '#050608';
  g.fillRect(x - 6, y - 9, 8, 7);
  g.strokeStyle = '#9aa3ad';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(x + 5, y - 6);
  g.lineTo(x + 10, y - 2);
  g.lineTo(x + 10, y + 8);
  g.stroke();
}

function tempIcon(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.strokeStyle = '#9aa3ad';
  g.fillStyle = '#9aa3ad';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(x, y - 14);
  g.lineTo(x, y + 4);
  g.stroke();
  g.beginPath();
  g.arc(x, y + 8, 6, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 2.5;
  for (const dy of [-10, -4]) {
    g.beginPath();
    g.moveTo(x + 4, y + dy);
    g.lineTo(x + 10, y + dy);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(x - 14, y + 16);
  g.quadraticCurveTo(x - 7, y + 12, x, y + 16);
  g.quadraticCurveTo(x + 7, y + 20, x + 14, y + 16);
  g.stroke();
}
