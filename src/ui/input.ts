import type { Input } from '../sim/types';

/* Keyboard and touch input, as in the Phase 0 prototype: digital keys, no easing.
   M1 replaces this with eased keyboard, mouse, gamepad and wheel input. */

export type Action = 'signalLeft' | 'signalRight' | 'toggleGear' | 'toggleCamera' | 'restart';

const HELD = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
const ACTIONS: Record<string, Action> = {
  KeyZ: 'signalLeft',
  KeyC: 'signalRight',
  KeyX: 'toggleGear',
  KeyV: 'toggleCamera',
  KeyR: 'restart',
};

export interface InputOptions {
  touchPad: HTMLElement;
  onAction: (action: Action) => void;
  /** While true, held keys do not scroll the page. */
  isDriving: () => boolean;
}

export class InputReader {
  private keys = new Set<string>();

  constructor(private readonly options: InputOptions) {
    window.addEventListener('keydown', (e) => {
      const target = e.target;
      if (target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (HELD.includes(e.code)) {
        if (options.isDriving()) e.preventDefault();
        this.keys.add(e.code);
      } else if (!e.repeat) {
        this.fire(e.code);
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.clear());
    this.bindTouch(options.touchPad);
  }

  /** The controls for the next sim tick. */
  read(): Input {
    const k = this.keys;
    const right = k.has('KeyD') || k.has('ArrowRight') ? 1 : 0;
    const left = k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0;
    return {
      throttle: k.has('KeyW') || k.has('ArrowUp') ? 1 : 0,
      brake: k.has('KeyS') || k.has('ArrowDown') || k.has('Space') ? 1 : 0,
      steer: right - left,
      lookL: k.has('KeyQ'),
      lookR: k.has('KeyE'),
    };
  }

  clear(): void {
    this.keys.clear();
  }

  private fire(code: string): void {
    const action = ACTIONS[code];
    if (action) this.options.onAction(action);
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
