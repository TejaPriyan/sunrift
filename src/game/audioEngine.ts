import { createMasterChain, type MasterAudioChain } from '../core/audioChain';
import type { SunriftSettings } from '../core/settings';

/**
 * Procedural Web Audio synthesizer for SUNRIFT.
 * - Zero external audio assets (instant load, zero network failures)
 * - Every sound routes through createMasterChain (glue -> makeup -> limiter -> soft clip)
 * - Strictly honors og.audio.onHostMute and og.onPause
 * - Lookahead-scheduled desert-futurist synth arpeggio on AudioContext.currentTime
 */

export class SunriftAudio {
  private ctx: AudioContext | null = null;
  private chain: MasterAudioChain | null = null;
  private hostMuted = false;
  private paused = false;
  private started = false;
  private racingMode = false;

  // Continuous hover turbine & desert wind nodes
  private turbineOscA: OscillatorNode | null = null;
  private turbineOscB: OscillatorNode | null = null;
  private turbineFilter: BiquadFilterNode | null = null;
  private turbineGain: GainNode | null = null;

  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private wallOsc: OscillatorNode | null = null;
  private wallGain: GainNode | null = null;

  private diveFilter: BiquadFilterNode | null = null;
  private diveGain: GainNode | null = null;

  // Lookahead desert synth pulse music clock
  private nextStepTime = 0;
  private stepIndex = 0;
  private musicTimerId: number | null = null;

  // Cached volumes from settings
  private masterVol = 0.85;
  private musicVol = 0.65;
  private sfxVol = 0.9;
  private ambienceVol = 0.7;

  applySettings(settings: SunriftSettings): void {
    this.masterVol = settings.masterVolume;
    this.musicVol = settings.musicVolume;
    this.sfxVol = settings.sfxVolume;
    this.ambienceVol = settings.ambienceVolume;
    if (!this.chain) return;
    this.chain.setMasterVolume(this.masterVol);
    this.chain.setVolume('music', this.musicVol * 0.42);
    this.chain.setVolume('sfx', this.sfxVol * 0.85);
    this.chain.setVolume('ambience', this.ambienceVol * 0.55);
    this.chain.setVolume('ui', this.sfxVol * 0.52);
  }

  setHostMuted(muted: boolean): void {
    this.hostMuted = muted;
    this.syncOutputGate();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncOutputGate();
  }

  setRacingMode(racing: boolean): void {
    this.racingMode = racing;
    if (!this.ctx || !this.turbineGain || !this.windGain || !this.wallGain || !this.diveGain) return;
    if (!racing) {
      const t = this.ctx.currentTime;
      this.turbineGain.gain.setTargetAtTime(0.035, t, 0.12);
      this.windGain.gain.setTargetAtTime(0.055, t, 0.15);
      this.wallGain.gain.setTargetAtTime(0, t, 0.08);
      this.diveGain.gain.setTargetAtTime(0, t, 0.08);
    }
  }

  /**
   * Call from the first real user gesture (or og.audio.onHostMute(false) after init).
   */
  unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.chain = createMasterChain(this.ctx);
      this.buildContinuousNodes();
      this.applySettings({
        masterVolume: this.masterVol,
        musicVolume: this.musicVol,
        sfxVolume: this.sfxVol,
        ambienceVolume: this.ambienceVol,
        quality: 'high',
        outlines: true,
        reducedMotion: false,
        showFps: false,
        ghostMode: 'auto',
        hudScale: 1,
      });
      this.startMusicScheduler();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Retry cleanly on next user gesture
      });
    }
    this.started = true;
    this.syncOutputGate();
  }

  private syncOutputGate(): void {
    if (!this.chain) return;
    this.chain.setMuted(this.hostMuted || this.paused || !this.started);
  }

  private buildContinuousNodes(): void {
    if (!this.ctx || !this.chain) return;
    const ctx = this.ctx;

    // Create two coprime-length pink-filtered noise buffers (no audible loop seams!)
    const windBuf = createPinkNoiseBuffer(ctx, 7.3);
    const diveBuf = createPinkNoiseBuffer(ctx, 5.1);

    // 1. Warm hover turbine dual-oscillator synth (soft triangle + filtered saw)
    this.turbineOscA = ctx.createOscillator();
    this.turbineOscB = ctx.createOscillator();
    this.turbineOscA.type = 'triangle';
    this.turbineOscB.type = 'sawtooth';
    this.turbineOscA.frequency.value = 82;
    this.turbineOscB.frequency.value = 123.4;

    this.turbineFilter = ctx.createBiquadFilter();
    this.turbineFilter.type = 'lowpass';
    this.turbineFilter.frequency.value = 260;
    this.turbineFilter.Q.value = 2.2;

    this.turbineGain = ctx.createGain();
    this.turbineGain.gain.value = 0.03;

    const subMixB = ctx.createGain();
    subMixB.gain.value = 0.28;

    this.turbineOscA.connect(this.turbineFilter);
    this.turbineOscB.connect(subMixB);
    subMixB.connect(this.turbineFilter);
    this.turbineFilter.connect(this.turbineGain);
    this.turbineGain.connect(this.chain.input('sfx'));

    this.turbineOscA.start();
    this.turbineOscB.start();

    // 2. Canyon wind slipstream bed (band-passed noise)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = windBuf;
    windSrc.loop = true;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 0.85;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;

    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.chain.input('ambience'));
    windSrc.start();

    // 3. Amber wall-ride harmonic shimmer
    this.wallOsc = ctx.createOscillator();
    this.wallOsc.type = 'sine';
    this.wallOsc.frequency.value = 330;
    const wallFilter = ctx.createBiquadFilter();
    wallFilter.type = 'lowpass';
    wallFilter.frequency.value = 1400;
    this.wallGain = ctx.createGain();
    this.wallGain.gain.value = 0;

    this.wallOsc.connect(wallFilter);
    wallFilter.connect(this.wallGain);
    this.wallGain.connect(this.chain.input('sfx'));
    this.wallOsc.start();

    // 4. Snap-Dive downward air-rush sweep
    const diveSrc = ctx.createBufferSource();
    diveSrc.buffer = diveBuf;
    diveSrc.loop = true;

    this.diveFilter = ctx.createBiquadFilter();
    this.diveFilter.type = 'bandpass';
    this.diveFilter.frequency.value = 900;
    this.diveFilter.Q.value = 2.4;

    this.diveGain = ctx.createGain();
    this.diveGain.gain.value = 0;

    diveSrc.connect(this.diveFilter);
    this.diveFilter.connect(this.diveGain);
    this.diveGain.connect(this.chain.input('sfx'));
    diveSrc.start();
  }

  /**
   * Updates continuous turbine/wind/wall-ride/dive parameters every frame smoothly.
   */
  updateContinuous(params: {
    speedNorm: number; // 0..1.6
    altitude: number;
    isBoosting: boolean;
    isWallRiding: boolean;
    isDiving: boolean;
  }): void {
    if (!this.ctx || !this.turbineOscA || !this.turbineOscB || !this.turbineFilter || !this.turbineGain) return;
    if (!this.windFilter || !this.windGain || !this.wallOsc || !this.wallGain || !this.diveFilter || !this.diveGain) return;

    const t = this.ctx.currentTime;
    const s = Math.max(0, Math.min(1.8, params.speedNorm));
    const groundSkim = Math.max(0, 1 - params.altitude / 3.2);

    const baseFreq = 68 + s * 108 + (params.isBoosting ? 32 : 0);
    this.turbineOscA.frequency.setTargetAtTime(baseFreq, t, 0.045);
    this.turbineOscB.frequency.setTargetAtTime(baseFreq * 1.498, t, 0.045);
    this.turbineFilter.frequency.setTargetAtTime(
      240 + s * 860 + groundSkim * 240 + (params.isBoosting ? 580 : 0),
      t,
      0.05
    );
    this.turbineGain.gain.setTargetAtTime(
      0.05 + Math.min(0.14, s * 0.09) + (params.isBoosting ? 0.05 : 0),
      t,
      0.06
    );

    this.windFilter.frequency.setTargetAtTime(340 + s * 980 + Math.min(400, params.altitude * 14), t, 0.08);
    this.windGain.gain.setTargetAtTime(0.05 + Math.min(0.22, s * 0.14), t, 0.08);

    this.wallOsc.frequency.setTargetAtTime(294 + s * 165, t, 0.04);
    this.wallGain.gain.setTargetAtTime(params.isWallRiding ? 0.085 : 0, t, 0.04);

    this.diveFilter.frequency.setTargetAtTime(params.isDiving ? 680 + Math.min(900, params.altitude * 28) : 450, t, 0.05);
    this.diveGain.gain.setTargetAtTime(params.isDiving ? 0.22 : 0, t, 0.04);
  }

  // -------------------------------------------------------------------------
  // Crisp One-Shot Sound Effects (Scheduled directly on AudioContext clock!)
  // -------------------------------------------------------------------------

  playSlingshot(tier: 1 | 2 | 3): void {
    if (!this.ctx || !this.chain || this.hostMuted || this.paused) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const out = this.chain.input('sfx');

    // Duck ambience & music slightly after 0.12s lead so the Slingshot punch dominates cleanly
    this.chain.duck('music', tier === 3 ? 5 : 3, 0.45);
    this.chain.duck('ambience', 6, 0.4);

    // 1. Punchy low-mid harmonic thump (155Hz -> 48Hz with warm overtone audible on laptop speakers!)
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145 + tier * 20, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.26);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32 + tier * 0.06, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.36);

    // 2. Radiant sunlit fifth/ninth chord bloom scaling with Slingshot tier!
    const notes = tier === 3 ? [440, 659.25, 880, 1174.66] : tier === 2 ? [392, 587.33, 784] : [329.63, 493.88];
    for (let i = 0; i < notes.length; i++) {
      const ch = ctx.createOscillator();
      ch.type = 'sine';
      const st = now + i * 0.025;
      ch.frequency.setValueAtTime(notes[i], st);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.001, st);
      cg.gain.linearRampToValueAtTime(0.10, st + 0.015);
      cg.gain.exponentialRampToValueAtTime(0.001, st + 0.42 + tier * 0.08);
      ch.connect(cg);
      cg.connect(out);
      ch.start(st);
      ch.stop(st + 0.56);
    }
  }

  playRingPass(): void {
    if (!this.ctx || !this.chain || this.hostMuted || this.paused) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const out = this.chain.input('sfx');

    const freqs = [587.33, 880, 1174.66];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const st = now + i * 0.032;
      osc.frequency.setValueAtTime(freqs[i], st);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.13, st + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.28);
      osc.connect(g);
      g.connect(out);
      osc.start(st);
      osc.stop(st + 0.32);
    }
  }

  playBoostPad(): void {
    if (!this.ctx || !this.chain || this.hostMuted || this.paused) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.22);

    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(1200, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    osc.connect(flt);
    flt.connect(g);
    g.connect(this.chain.input('sfx'));
    osc.start(now);
    osc.stop(now + 0.28);
  }

  playRampLaunch(): void {
    if (!this.ctx || !this.chain || this.hostMuted || this.paused) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.chain.input('sfx'));
    osc.start(now);
    osc.stop(now + 0.24);
  }

  playCountdown(go: boolean): void {
    if (!this.ctx || !this.chain || this.hostMuted || this.paused) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(go ? 880 : 440, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(go ? 0.20 : 0.14, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + (go ? 0.36 : 0.18));
    osc.connect(g);
    g.connect(this.chain.input('ui'));
    osc.start(now);
    osc.stop(now + 0.4);
  }

  playLapOrFinish(isFinish: boolean): void {
    if (!this.ctx || !this.chain || this.hostMuted || this.paused) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const seq = isFinish ? [440, 554.37, 659.25, 880] : [523.25, 659.25, 783.99];
    for (let i = 0; i < seq.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const st = now + i * 0.075;
      osc.frequency.setValueAtTime(seq[i], st);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.16, st + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, st + (isFinish ? 0.55 : 0.32));
      osc.connect(g);
      g.connect(this.chain.input('ui'));
      osc.start(st);
      osc.stop(st + 0.6);
    }
  }

  playUiTick(confirm = false): void {
    if (!this.ctx || !this.chain || this.hostMuted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(confirm ? 660 : 520, now);
    osc.frequency.exponentialRampToValueAtTime(confirm ? 880 : 460, now + 0.055);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(confirm ? 0.12 : 0.065, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(g);
    g.connect(this.chain.input('ui'));
    osc.start(now);
    osc.stop(now + 0.075);
  }

  // -------------------------------------------------------------------------
  // Desert-Futurist Lookahead Music Sequencer (D Dorian Pentatonic Pulse)
  // -------------------------------------------------------------------------
  private startMusicScheduler(): void {
    if (!this.ctx) return;
    this.nextStepTime = this.ctx.currentTime + 0.08;
    const schedule = () => {
      if (!this.ctx || !this.chain) return;
      const now = this.ctx.currentTime;
      const stepDur = this.racingMode ? 0.145 : 0.24; // ~103 BPM driving vs calm desert chord pulse
      while (this.nextStepTime < now + 0.14) {
        if (!this.paused && !this.hostMuted && this.started) {
          this.scheduleMusicStep(this.stepIndex, this.nextStepTime, stepDur);
        }
        this.nextStepTime += stepDur;
        this.stepIndex = (this.stepIndex + 1) % 32;
      }
    };
    this.musicTimerId = window.setInterval(schedule, 45);
  }

  private scheduleMusicStep(step: number, when: number, stepDur: number): void {
    if (!this.ctx || !this.chain) return;
    const ctx = this.ctx;
    const out = this.chain.input('music');

    // D Dorian desert-futurist bass progression: D2 -> C2 -> A1 -> C2
    const bassTable = [73.42, 73.42, 65.41, 65.41, 55.0, 55.0, 65.41, 73.42];
    const bar = Math.floor(step / 4) % bassTable.length;
    const beatInBar = step % 4;

    if (this.racingMode) {
      // Driving warm analog bass pulse on 8th/16th subdivisions
      if (beatInBar === 0 || beatInBar === 2 || beatInBar === 3) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(bassTable[bar] * (beatInBar === 3 ? 2 : 1), when);
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(340, when);
        flt.frequency.exponentialRampToValueAtTime(140, when + stepDur * 0.85);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, when);
        g.gain.linearRampToValueAtTime(0.20, when + 0.008);
        g.gain.exponentialRampToValueAtTime(0.001, when + stepDur * 0.9);
        osc.connect(flt);
        flt.connect(g);
        g.connect(out);
        osc.start(when);
        osc.stop(when + stepDur);
      }

      // Soft warm kick thump on downbeats
      if (beatInBar === 0) {
        const kick = ctx.createOscillator();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(118, when);
        kick.frequency.exponentialRampToValueAtTime(42, when + 0.09);
        const kg = ctx.createGain();
        kg.gain.setValueAtTime(0.24, when);
        kg.gain.exponentialRampToValueAtTime(0.001, when + 0.12);
        kick.connect(kg);
        kg.connect(out);
        kick.start(when);
        kick.stop(when + 0.13);
      }

      // Sunlit Sable-inspired pentatonic pluck arp
      const arpNotes = [293.66, 349.23, 440.0, 523.25, 587.33, 440.0, 392.0, 349.23];
      if (step % 2 === 0 || step % 7 === 0) {
        const n = arpNotes[(step + bar) % arpNotes.length];
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n, when);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, when);
        g.gain.linearRampToValueAtTime(0.095, when + 0.008);
        g.gain.exponentialRampToValueAtTime(0.001, when + stepDur * 1.6);
        osc.connect(g);
        g.connect(out);
        osc.start(when);
        osc.stop(when + stepDur * 1.7);
      }
    } else if (step % 8 === 0) {
      // Calm atmospheric desert title pad chords
      const chordRoot = bassTable[bar] * 4;
      for (const ratio of [1, 1.5, 2.25]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(chordRoot * ratio, when);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, when);
        g.gain.linearRampToValueAtTime(0.055, when + 0.35);
        g.gain.exponentialRampToValueAtTime(0.001, when + stepDur * 7.5);
        osc.connect(g);
        g.connect(out);
        osc.start(when);
        osc.stop(when + stepDur * 7.8);
      }
    }
  }

  dispose(): void {
    if (this.musicTimerId !== null) {
      window.clearInterval(this.musicTimerId);
      this.musicTimerId = null;
    }
    this.chain?.dispose();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

function createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
    b6 = white * 0.115926;
  }
  // Crossfade last 120ms into start so looping never clicks
  const fade = Math.min(Math.floor(ctx.sampleRate * 0.12), Math.floor(length / 4));
  for (let i = 0; i < fade; i++) {
    const a = i / fade;
    data[i] = data[i] * a + data[length - fade + i] * (1 - a);
  }
  return buffer;
}
