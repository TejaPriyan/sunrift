/**
 * Critically damped springs, exponential damp, trauma shake, and hitstop.
 * Directly adapted from opengame-game-feel/helpers/spring.js for frame-rate
 * independent feel at 30, 60, 120, and 144 Hz.
 */

export interface SpringState {
  x: number;
  v: number;
}

export function spring(state: SpringState, target: number, omega: number, dt: number): number {
  const d = state.x - target;
  const e = Math.exp(-omega * dt);
  const c = state.v + omega * d;
  state.x = target + (d + c * dt) * e;
  state.v = (state.v - c * omega * dt) * e;
  return state.x;
}

export function damp(current: number, target: number, rate: number, dt: number): number {
  return target + (current - target) * Math.exp(-rate * dt);
}

export interface TraumaConfig {
  decayPerSecond: number;
  hz: number;
  amplitude: { yaw: number; pitch: number; roll: number };
}

export const SUNRIFT_TRAUMA: TraumaConfig = {
  decayPerSecond: 2.2,
  hz: 28,
  amplitude: { yaw: 0.018, pitch: 0.022, roll: 0.028 },
};

export interface TraumaShake {
  add(amount: number): void;
  readonly trauma: number;
  reset(): void;
  update(dt: number, reducedMotion: boolean): { yaw: number; pitch: number; roll: number };
}

export function createTrauma(tuning: TraumaConfig = SUNRIFT_TRAUMA): TraumaShake {
  let trauma = 0;
  let t = 0;
  const out = { yaw: 0, pitch: 0, roll: 0 };

  return {
    add(amount: number) {
      trauma = Math.min(1, trauma + Math.max(0, amount));
    },
    get trauma() {
      return trauma;
    },
    reset() {
      trauma = 0;
      t = 0;
      out.yaw = 0;
      out.pitch = 0;
      out.roll = 0;
    },
    update(dt: number, reducedMotion: boolean) {
      trauma = Math.max(0, trauma - dt * tuning.decayPerSecond);
      t += dt * tuning.hz;
      const scale = reducedMotion ? 0 : trauma * trauma;
      out.yaw = (Math.sin(t * 1.3) * 0.6 + Math.sin(t * 3.7) * 0.4) * tuning.amplitude.yaw * scale;
      out.pitch = (Math.cos(t * 1.7) * 0.6 + Math.cos(t * 4.3) * 0.4) * tuning.amplitude.pitch * scale;
      out.roll = (Math.sin(t * 2.3) * 0.6 + Math.sin(t * 5.1) * 0.4) * tuning.amplitude.roll * scale;
      return out;
    },
  };
}
