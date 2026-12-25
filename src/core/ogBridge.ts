import { og, type Environment, type Player, type ScoreEntry } from '@opengamehq/sdk';
import { watchAvatar, portraitUrl, type Avatar } from '@opengamehq/sdk/avatar';
import manifest from '../../opengame.json';

export interface OgPlayerView {
  displayName: string;
  signedIn: boolean;
  hasId: boolean;
  avatar: Avatar | null;
  portraitSrc: string | null;
  accentHex: string | null;
}

export interface OgLeaderboardState {
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  entries: readonly ScoreEntry[];
  preview: boolean;
  message: string | null;
}

type PauseCb = (paused: boolean) => void;
type MuteCb = (muted: boolean) => void;
type PlayerCb = (view: OgPlayerView) => void;

const DEFAULT_HANDLE = 'DRIFTER';

class OpenGameBridge {
  private initPromise: Promise<Environment> | null = null;
  private readyCalled = false;
  private hostPaused = false;
  private hostMuted = false;
  private initialized = false;
  private env: Environment | null = null;

  private playerView: OgPlayerView = {
    displayName: DEFAULT_HANDLE,
    signedIn: false,
    hasId: false,
    avatar: null,
    portraitSrc: null,
    accentHex: null,
  };

  private readonly pauseListeners = new Set<PauseCb>();
  private readonly muteListeners = new Set<MuteCb>();
  private readonly playerListeners = new Set<PlayerCb>();
  private readonly sentAchievements = new Set<string>();

  start(): Promise<Environment> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = og.init({ manifest }).then((env) => {
      this.env = env;
      this.initialized = true;
      return env;
    });

    // Subscribe immediately at load so identity & OG arrive under the boot veil.
    og.player.onChange((player: Player) => {
      const handle = typeof player.handle === 'string' && player.handle.trim().length > 0
        ? player.handle.trim().slice(0, 20)
        : DEFAULT_HANDLE;
      this.playerView = {
        ...this.playerView,
        displayName: handle,
        signedIn: Boolean(player.signedIn),
        hasId: typeof player.id === 'string' && player.id.length > 0,
      };
      this.emitPlayer();
    });

    watchAvatar(og, (avatar) => {
      const portraitSrc = avatar ? portraitUrl(avatar, { size: 96, theme: 'dark' }) : null;
      const accentHex =
        avatar?.outfit?.colors.shirt.hex ??
        avatar?.head.hex ??
        null;
      this.playerView = {
        ...this.playerView,
        avatar,
        portraitSrc,
        accentHex,
      };
      this.emitPlayer();
    });

    og.onPause((paused) => {
      this.hostPaused = paused;
      for (const cb of this.pauseListeners) cb(paused);
    });

    og.audio.onHostMute((muted) => {
      this.hostMuted = muted;
      for (const cb of this.muteListeners) cb(muted);
    });

    return this.initPromise;
  }

  markReadyOnce(): void {
    if (this.readyCalled) return;
    this.readyCalled = true;
    og.ready();
  }

  getPlayer(): OgPlayerView {
    return this.playerView;
  }

  isHostPaused(): boolean {
    return this.hostPaused;
  }

  isHostMuted(): boolean {
    return this.hostMuted;
  }

  isEmbedded(): boolean {
    return Boolean(this.env?.embedded ?? og.env.embedded);
  }

  canSignIn(): boolean {
    const caps = this.env?.capabilities ?? og.capabilities;
    return caps.includes('identity') && !this.playerView.signedIn;
  }

  requestSignIn(): void {
    if (!this.canSignIn()) return;
    og.player.requestSignIn();
  }

  onPlayerChange(cb: PlayerCb): () => void {
    this.playerListeners.add(cb);
    cb(this.playerView);
    return () => this.playerListeners.delete(cb);
  }

  onHostPause(cb: PauseCb): () => void {
    this.pauseListeners.add(cb);
    return () => this.pauseListeners.delete(cb);
  }

  onHostMute(cb: MuteCb): () => void {
    this.muteListeners.add(cb);
    return () => this.muteListeners.delete(cb);
  }

  track(
    eventName: string,
    props: Partial<{
      level: string | number;
      mode: string;
      difficulty: string;
      score: number;
      duration_ms: number;
      result: string;
      step: number;
      board: string;
      fps: number;
      heap_mb: number;
      sample_rate: number;
    }>
  ): void {
    if (!this.initialized) return;
    og.track(eventName, props);
  }

  async submitTrackTime(
    boardKey: string,
    timeMs: number,
    meta: { level: string; character: string; combo: number }
  ): Promise<{ ok: boolean; best: boolean; preview: boolean }> {
    try {
      await this.start();
      const rounded = Math.round(timeMs);
      const res = await og.leaderboard(boardKey).submit(rounded, {
        level: meta.level.slice(0, 24),
        character: meta.character.slice(0, 24),
        combo: Math.round(meta.combo),
        duration_ms: rounded,
      });
      if (!res.ok) {
        return { ok: false, best: false, preview: Boolean(this.env?.preview) };
      }
      return { ok: true, best: res.value.best, preview: res.value.preview };
    } catch {
      return { ok: false, best: false, preview: false };
    }
  }

  async fetchLeaderboard(boardKey: string, limit = 10): Promise<OgLeaderboardState> {
    try {
      await this.start();
      const res = await og.leaderboard(boardKey).top({ limit });
      if (!res.ok) {
        return {
          status: 'unavailable',
          entries: [],
          preview: false,
          message: 'Scores are unavailable right now.',
        };
      }
      return {
        status: 'ready',
        entries: res.value.entries,
        preview: res.value.preview,
        message: null,
      };
    } catch {
      return {
        status: 'unavailable',
        entries: [],
        preview: false,
        message: 'Scores are unavailable right now.',
      };
    }
  }

  async unlockAchievement(id: string): Promise<boolean> {
    if (this.sentAchievements.has(id)) return false;
    this.sentAchievements.add(id);
    try {
      await this.start();
      const res = await og.achievements.unlock(id);
      return res.ok && res.value.firstUnlock;
    } catch {
      return false;
    }
  }

  private emitPlayer(): void {
    for (const cb of this.playerListeners) cb(this.playerView);
  }
}

export const ogBridge = new OpenGameBridge();
