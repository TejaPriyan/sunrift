import type { RaceInput } from './physics';

export type InputDeviceKind = 'keyboard' | 'xbox' | 'playstation';

export interface InputCallbacks {
  onFirstGesture: () => void;
  onRestart: () => void;
  onPauseToggle: () => void;
  onDeviceChange: (device: InputDeviceKind) => void;
}

const GAME_PREVENT_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'PageUp',
  'PageDown',
]);

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly callbacks: InputCallbacks;
  private isRacing = false;
  private activeDevice: InputDeviceKind = 'keyboard';
  private prevPadRestart = false;
  private prevPadPause = false;
  private gestureFired = false;

  readonly state: RaceInput = {
    thrust: 0,
    brake: 0,
    steer: 0,
    boost: false,
    dive: false,
  };

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onVisibilityBound: () => void;
  private readonly onPointerDownBound: () => void;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    this.onKeyDownBound = this.onKeyDown.bind(this);
    this.onKeyUpBound = this.onKeyUp.bind(this);
    this.onBlurBound = this.clearAll.bind(this);
    this.onVisibilityBound = () => {
      if (document.hidden) this.clearAll();
    };
    this.onPointerDownBound = () => this.fireFirstGesture();

    window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onVisibilityBound);
    window.addEventListener('pointerdown', this.onPointerDownBound, { passive: true });
  }

  setRacing(racing: boolean): void {
    this.isRacing = racing;
    if (!racing) {
      this.state.thrust = 0;
      this.state.brake = 0;
      this.state.steer = 0;
      this.state.boost = false;
      this.state.dive = false;
    }
  }

  getDevice(): InputDeviceKind {
    return this.activeDevice;
  }

  clearAll(): void {
    this.keys.clear();
    this.state.thrust = 0;
    this.state.brake = 0;
    this.state.steer = 0;
    this.state.boost = false;
    this.state.dive = false;
  }

  poll(): RaceInput {
    // Keyboard state
    const kThrust = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const kBrake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    const kLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const kRight = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    const kBoost =
      this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const kDive =
      this.keys.has('KeyS') ||
      this.keys.has('ArrowDown') ||
      this.keys.has('KeyE') ||
      this.keys.has('ControlLeft');

    let thrust = kThrust;
    let brake = kBrake;
    let steer = kRight - kLeft;
    let boost = kBoost;
    let dive = kDive;

    // Gamepad polling (vendor-aware PlayStation vs Xbox detection, deadzone guarded)
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;
      const stickX = Math.abs(pad.axes[0] ?? 0) > 0.14 ? (pad.axes[0] ?? 0) : 0;
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      const btnA = Boolean(pad.buttons[0]?.pressed);
      const btnB = Boolean(pad.buttons[1]?.pressed);
      const btnY = Boolean(pad.buttons[3]?.pressed);
      const btnStart = Boolean(pad.buttons[9]?.pressed);
      const padActive =
        Math.abs(stickX) > 0.15 || rt > 0.1 || lt > 0.1 || btnA || btnB || btnY || btnStart;

      if (padActive) {
        this.fireFirstGesture();
        const kind = classifyGamepad(pad.id);
        if (this.activeDevice !== kind) {
          this.activeDevice = kind;
          this.callbacks.onDeviceChange(kind);
        }
      }

      if (rt > thrust) thrust = rt;
      if (lt > brake) brake = lt;
      if (Math.abs(stickX) > Math.abs(steer)) steer = stickX;
      if (btnA) boost = true;
      if (btnB || lt > 0.35) dive = true;

      if (this.isRacing) {
        if (btnY && !this.prevPadRestart) this.callbacks.onRestart();
        if (btnStart && !this.prevPadPause) this.callbacks.onPauseToggle();
      }
      this.prevPadRestart = btnY;
      this.prevPadPause = btnStart;
      break;
    }

    this.state.thrust = thrust;
    this.state.brake = brake;
    this.state.steer = Math.max(-1, Math.min(1, steer));
    this.state.boost = boost;
    this.state.dive = dive;
    return this.state;
  }

  private fireFirstGesture(): void {
    if (!this.gestureFired) {
      this.gestureFired = true;
      this.callbacks.onFirstGesture();
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.fireFirstGesture();
    if (this.activeDevice !== 'keyboard') {
      this.activeDevice = 'keyboard';
      this.callbacks.onDeviceChange('keyboard');
    }

    // Keep Tab and game keys inside the OpenGame iframe!
    if (this.isRacing) {
      if (e.code === 'Tab' || GAME_PREVENT_KEYS.has(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === 'KeyR') {
          e.preventDefault();
          this.callbacks.onRestart();
          return;
        }
        if (e.code === 'Escape' || e.code === 'KeyP') {
          e.preventDefault();
          this.callbacks.onPauseToggle();
          return;
        }
      }
    } else if (GAME_PREVENT_KEYS.has(e.code)) {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        if (e.code === 'Space') {
          // Allow Space to click focused button naturally, prevent page scroll
        } else {
          e.preventDefault();
        }
      }
    }

    this.keys.add(e.code);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onVisibilityBound);
    window.removeEventListener('pointerdown', this.onPointerDownBound);
  }
}

function classifyGamepad(id: string): InputDeviceKind {
  const lower = id.toLowerCase();
  // Check vendor/product IDs and PlayStation identifiers before generic names
  if (
    lower.includes('054c') ||
    lower.includes('dualsense') ||
    lower.includes('dualshock') ||
    lower.includes('playstation') ||
    lower.includes('ps5') ||
    lower.includes('ps4')
  ) {
    return 'playstation';
  }
  return 'xbox';
}
