import { MOUSE_LOOK, MOUSE_STEER, type InputTuning } from '../config/tuning';
import type { Input } from '../sim/types';
import { HeadControl, KeyboardEasing, MouseSteer, pedalFromAxis, shapeStick, strongest } from './inputMapping';

/* Reads the keyboard, touch buttons, mouse and gamepad (or wheel) and produces one Input per sim tick.
   Shaping lives in inputMapping.ts; this file only talks to the browser. */

export type Action = 'signalLeft' | 'signalRight' | 'toggleLowBeam' | 'toggleGear' | 'toggleCamera' | 'restart' | 'toggleDebug' | 'mute' | 'mark'
  | 'view1' | 'view2' | 'view3' | 'view4' | 'view5' | 'view6' | 'pause';

const HELD = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyB', 'KeyG', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
const ACTIONS: Record<string, Action> = {
  KeyZ: 'signalLeft',
  KeyC: 'signalRight',
  KeyX: 'toggleGear',
  KeyH: 'toggleLowBeam',
  KeyN: 'mute',
  KeyM: 'mark',
  KeyV: 'toggleCamera',
  Digit1: 'view1',
  Digit2: 'view2',
  Digit3: 'view3',
  Digit4: 'view4',
  Digit5: 'view5',
  Digit6: 'view6',
  KeyR: 'restart',
  KeyP: 'pause',
  F1: 'toggleDebug',
};

/** Standard-mapping gamepad buttons. */
const PAD = { x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, rightStick: 11, up: 12 } as const;
/** Mouse button that straightens the head at once in mouse-look mode. */
const RECENTRE_BUTTON = 2;   // right button
const PAD_ACTIONS: [number, Action][] = [
  [PAD.lb, 'signalLeft'],
  [PAD.rb, 'signalRight'],
  [PAD.x, 'toggleGear'],
  [PAD.up, 'toggleLowBeam'],
  [PAD.y, 'toggleCamera'],
  [PAD.start, 'pause'],
  [PAD.back, 'restart'],
];

export interface InputOptions {
  canvas: HTMLCanvasElement;
  touchPad: HTMLElement;
  tuning: InputTuning;
  onAction: (action: Action) => void;
  /** While true, held keys do not scroll the page and the mouse may be captured. */
  isDriving: () => boolean;
}

/** What each device is contributing right now, for the debug panel. */
export interface InputTelemetry {
  keyboardSteer: number;
  padSteer: number;
  mouseSteer: number;
  gamepad: string;
  /** Head turn, degrees (positive right, up). */
  headYawDeg: number;
  headPitchDeg: number;
}

export class InputReader {
  private keys = new Set<string>();
  private readonly keyboard = new KeyboardEasing();
  private readonly mouse = new MouseSteer();
  private readonly head = new HeadControl();
  /** The gamepad's head controls as last read (each sim tick). */
  private padLook = { x: 0, y: 0 };
  private padLookBack = false;
  private padButtons: boolean[] = [];
  readonly telemetry: InputTelemetry = { keyboardSteer: 0, padSteer: 0, mouseSteer: 0, gamepad: 'none', headYawDeg: 0, headPitchDeg: 0 };

  /** The horn key is down. Sound only: the sim does not know about the horn. */
  get horn(): boolean {
    return this.keys.has('KeyG');
  }

  constructor(private readonly options: InputOptions) {
    window.addEventListener('keydown', (e) => {
      const target = e.target;
      if (target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && e.code !== 'F1') return;
      if (HELD.includes(e.code)) {
        if (options.isDriving()) e.preventDefault();
        this.keys.add(e.code);
      } else if (ACTIONS[e.code]) {
        if (e.code === 'F1') e.preventDefault();   // keep the browser's help page from opening
        if (!e.repeat) this.fire(e.code);
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.clear());
    this.bindTouch(options.touchPad);
    this.bindMouse(options.canvas);
  }

  /** Move the driver's head for this rendered frame. Called every frame, so the camera turns smoothly on any monitor;
      each sim tick then samples the head as it stands (read()). `dt` is the frame time. */
  updateHead(dt: number): void {
    const k = this.keys;
    this.head.update({ left: k.has('KeyQ'), right: k.has('KeyE'), back: k.has('KeyB') || this.padLookBack }, this.padLook, this.options.tuning, dt);
  }

  /** The head as it stands now, for the camera (radians, positive right and up). */
  get headNow(): { yaw: number; pitch: number } {
    return { yaw: this.head.yaw, pitch: this.head.pitch };
  }

  /** The controls for the next sim tick. `kmh` is the car's speed, `dt` the tick length. */
  read(kmh: number, dt: number): Input {
    const t = this.options.tuning;
    const k = this.keys;
    this.keyboard.update({
      left: k.has('KeyA') || k.has('ArrowLeft'),
      right: k.has('KeyD') || k.has('ArrowRight'),
      gas: k.has('KeyW') || k.has('ArrowUp'),
      brake: k.has('KeyS') || k.has('ArrowDown'),
      hardBrake: k.has('Space'),
    }, kmh, t, dt);

    const pad = this.readGamepad(t);
    if (t.mouseMode === MOUSE_STEER) this.mouse.update(t, dt);
    else this.mouse.reset();
    this.padLook = pad.look;
    this.padLookBack = pad.lookBack;

    this.telemetry.keyboardSteer = this.keyboard.steer;
    this.telemetry.padSteer = pad.steer;
    this.telemetry.mouseSteer = this.mouse.value;
    this.telemetry.headYawDeg = this.head.yaw * (180 / Math.PI);
    this.telemetry.headPitchDeg = this.head.pitch * (180 / Math.PI);

    return {
      throttle: Math.max(this.keyboard.throttle, pad.throttle),
      brake: Math.max(this.keyboard.brake, pad.brake),
      steer: strongest(this.keyboard.steer, pad.steer, this.mouse.value),
      headYaw: this.head.yaw,
      headPitch: this.head.pitch,
    };
  }

  /** Read the gamepad's buttons when no sim tick does (the pause screen), so Start can resume. */
  pollPad(): void {
    this.readGamepad(this.options.tuning);
  }

  /** Mouse-look travel in pixels, as the captured mouse gives it. Also the scripted tests' way in. */
  mouseLook(dx: number, dy: number): void {
    this.head.move(dx, dy, this.options.tuning);
  }

  /** Straighten the head at once. */
  recentre(): void {
    this.head.recentre();
  }

  clear(): void {
    this.keys.clear();
    this.keyboard.reset();
    this.mouse.reset();
    this.head.reset();
    this.padLook = { x: 0, y: 0 };
    this.padLookBack = false;
  }

  private fire(code: string): void {
    const action = ACTIONS[code];
    if (action) this.options.onAction(action);
  }

  private readGamepad(t: InputTuning): { steer: number; throttle: number; brake: number; look: { x: number; y: number }; lookBack: boolean } {
    const none = { steer: 0, throttle: 0, brake: 0, look: { x: 0, y: 0 }, lookBack: false };
    if (typeof navigator.getGamepads !== 'function') return none;
    const pad = navigator.getGamepads().find((g) => g !== null && g.connected);
    if (!pad) {
      this.telemetry.gamepad = 'none';
      this.padButtons = [];
      return none;
    }
    this.telemetry.gamepad = `${pad.id.slice(0, 40)} (${pad.axes.length} axes)`;

    // Button presses fire once, on the way down.
    for (const [index, action] of PAD_ACTIONS) {
      const down = pad.buttons[index]?.pressed ?? false;
      if (down && !this.padButtons[index]) this.options.onAction(action);
      this.padButtons[index] = down;
    }

    const invert = t.padPedalInvert === 1;
    const pedal = (axis: number, button: number): number =>
      axis >= 0 && axis < pad.axes.length
        ? pedalFromAxis(pad.axes[axis] ?? 0, invert)
        : pad.buttons[button]?.value ?? 0;
    // The right stick turns the head. An axis already used for steering or a pedal (a wheel) is left alone.
    const used = [t.padSteerAxis, t.padThrottleAxis, t.padBrakeAxis];
    const lookAxis = (axis: number): number =>
      axis >= 0 && !used.includes(axis) ? shapeStick(pad.axes[axis] ?? 0, t.padDeadzone, 1) : 0;
    return {
      look: { x: lookAxis(t.padLookXAxis), y: -lookAxis(t.padLookYAxis) },
      lookBack: pad.buttons[PAD.rightStick]?.pressed ?? false,
      steer: shapeStick(pad.axes[t.padSteerAxis] ?? 0, t.padDeadzone, t.padSteerExponent),
      throttle: pedal(t.padThrottleAxis, PAD.rt),
      brake: pedal(t.padBrakeAxis, PAD.lt),
    };
  }

  /** Both mouse modes: clicking the view captures the mouse; Esc releases it.
      Mouse look: moving turns the head; the right button straightens it at once. */
  private bindMouse(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('click', () => {
      if (this.options.isDriving() && document.pointerLockElement !== canvas) {
        void Promise.resolve(canvas.requestPointerLock()).catch(() => { /* capture is optional */ });
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === RECENTRE_BUTTON && this.options.tuning.mouseMode === MOUSE_LOOK) this.recentre();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      const t = this.options.tuning;
      if (t.mouseMode === MOUSE_STEER) this.mouse.move(e.movementX, t);
      else this.mouseLook(e.movementX, e.movementY);
    });
    // Letting go of the mouse straightens the head, so it is never left turned.
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== canvas) this.head.recentre();
    });
  }

  private bindTouch(pad: HTMLElement): void {
    for (const btn of pad.querySelectorAll<HTMLButtonElement>('button[data-key]')) {
      const code = btn.dataset.key ?? '';
      const isHold = HELD.includes(code);
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (isHold) {
          this.keys.add(code);
          btn.classList.add('down');
        } else {
          this.fire(code);
        }
      });
      for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
        btn.addEventListener(type, () => {
          if (isHold) {
            this.keys.delete(code);
            btn.classList.remove('down');
          }
        });
      }
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }
}
