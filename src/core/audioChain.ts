/**
 * Master audio chain with glue compressor, make-up gain before brickwall limiter,
 * 4x soft clip, separate volume & duck gains per bus, and quietest-voice stealing pool.
 * Adapted directly from opengame-audio/helpers/audio-chain.js.
 */

export type BusName = 'sfx' | 'music' | 'ambience' | 'ui';

export const CHAIN_DEFAULTS = Object.freeze({
  buses: ['sfx', 'music', 'ambience', 'ui'] as readonly BusName[],
  glue: { threshold: -14, knee: 14, ratio: 3.5, attack: 0.006, release: 0.18 },
  makeupDb: 1.5,
  limiter: { threshold: -1.4, knee: 0, ratio: 20, attack: 0.001, release: 0.06 },
  clip: { knee: 0.6, ceiling: 0.96 },
  duck: { leadSeconds: 0.12, attackSeconds: 0.05, releaseSeconds: 0.36 },
});

export const dbToGain = (db: number): number => Math.pow(10, db / 20);

export function softClipCurve(
  { knee, ceiling } = CHAIN_DEFAULTS.clip,
  samples = 4097
): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const span = ceiling - knee;
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + span * Math.tanh((a - knee) / span);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export interface MasterAudioChain {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly hostMute: GainNode;
  readonly buses: Record<BusName, GainNode>;
  readonly ducks: Record<BusName, GainNode>;
  input(name: BusName): GainNode;
  setVolume(name: BusName, value: number): void;
  setMasterVolume(value: number): void;
  setMuted(muted: boolean): void;
  duck(name: BusName, db: number, seconds: number): void;
  dispose(): void;
}

export function createMasterChain(ctx: AudioContext): MasterAudioChain {
  const master = ctx.createGain();
  const hostMute = ctx.createGain();
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = CHAIN_DEFAULTS.glue.threshold;
  glue.knee.value = CHAIN_DEFAULTS.glue.knee;
  glue.ratio.value = CHAIN_DEFAULTS.glue.ratio;
  glue.attack.value = CHAIN_DEFAULTS.glue.attack;
  glue.release.value = CHAIN_DEFAULTS.glue.release;

  const makeup = ctx.createGain();
  makeup.gain.value = dbToGain(CHAIN_DEFAULTS.makeupDb);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = CHAIN_DEFAULTS.limiter.threshold;
  limiter.knee.value = CHAIN_DEFAULTS.limiter.knee;
  limiter.ratio.value = CHAIN_DEFAULTS.limiter.ratio;
  limiter.attack.value = CHAIN_DEFAULTS.limiter.attack;
  limiter.release.value = CHAIN_DEFAULTS.limiter.release;

  const clip = ctx.createWaveShaper();
  clip.curve = softClipCurve();
  clip.oversample = '4x';

  master.connect(glue);
  glue.connect(makeup);
  makeup.connect(limiter);
  limiter.connect(clip);
  clip.connect(hostMute);
  hostMute.connect(ctx.destination);

  const buses = {} as Record<BusName, GainNode>;
  const ducks = {} as Record<BusName, GainNode>;
  const duckUntil = {} as Record<BusName, number>;

  for (const name of CHAIN_DEFAULTS.buses) {
    const vol = ctx.createGain();
    const duckNode = ctx.createGain();
    vol.connect(duckNode);
    duckNode.connect(master);
    buses[name] = vol;
    ducks[name] = duckNode;
    duckUntil[name] = 0;
  }

  return {
    ctx,
    master,
    hostMute,
    buses,
    ducks,
    input(name: BusName) {
      return buses[name];
    },
    setVolume(name: BusName, value: number) {
      buses[name].gain.setTargetAtTime(Math.max(0, Math.min(1.5, value)), ctx.currentTime, 0.015);
    },
    setMasterVolume(value: number) {
      master.gain.setTargetAtTime(Math.max(0, Math.min(1.2, value)), ctx.currentTime, 0.015);
    },
    setMuted(muted: boolean) {
      hostMute.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.02);
    },
    duck(name: BusName, db: number, seconds: number) {
      const gain = ducks[name].gain;
      const now = ctx.currentTime;
      const lead = CHAIN_DEFAULTS.duck.leadSeconds;
      const atk = CHAIN_DEFAULTS.duck.attackSeconds;
      const rel = CHAIN_DEFAULTS.duck.releaseSeconds;
      const start = now + lead;
      const low = dbToGain(-Math.abs(db));
      const until = start + atk + seconds;
      if (duckUntil[name] > now && gain.value < low && until <= duckUntil[name]) return;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.setValueAtTime(gain.value, start);
      gain.linearRampToValueAtTime(low, start + atk);
      gain.setValueAtTime(low, until);
      gain.linearRampToValueAtTime(1, until + rel);
      duckUntil[name] = until + rel;
    },
    dispose() {
      const all: AudioNode[] = [
        master,
        hostMute,
        glue,
        makeup,
        limiter,
        clip,
        ...Object.values(buses),
        ...Object.values(ducks),
      ];
      for (const n of all) n.disconnect();
    },
  };
}
