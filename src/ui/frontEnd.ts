import { TRACKS, getTrackById, type TrackDefinition } from '../data/tracks';
import { RIGS, getRigById, type RigSpec } from '../data/rigs';
import {
  DEFAULT_SETTINGS,
  QUALITY_PIXEL_CAPS,
  type GhostMode,
  type HudScale,
  type QualityTier,
  type SunriftSave,
  type SunriftSettings,
} from '../core/settings';
import type { OgLeaderboardState, OgPlayerView } from '../core/ogBridge';
import { formatRaceTime } from './hud';

export type ScreenKind = 'title' | 'settings' | 'pause' | 'results' | 'none';

export interface RunResultSummary {
  track: TrackDefinition;
  rig: RigSpec;
  totalMs: number;
  bestLapMs: number;
  slingshots: number;
  ringsHit: number;
  isNewBest: boolean;
  previousBestMs: number | null;
  medal: 'SOLAR' | 'GOLD' | 'SILVER' | 'BRONZE' | 'NONE';
  leaderboardSubmitted: boolean;
  leaderboardPreview: boolean;
}

export interface FrontEndCallbacks {
  onPlay: () => void;
  onSelectTrack: (trackId: string) => void;
  onSelectRig: (rigId: string) => void;
  onOpenSettings: (returnTo: 'title' | 'pause') => void;
  onCloseSettings: () => void;
  onUpdateSettings: (patch: Partial<SunriftSettings>) => void;
  onResetSettings: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnToTitle: () => void;
  onNextTrack: () => void;
  onSignIn: () => void;
  onUiSound: (confirm?: boolean) => void;
  onRequestLeaderboard: (boardKey: string) => void;
}

export function getMedalForTime(
  track: TrackDefinition,
  timeMs: number | undefined
): 'SOLAR' | 'GOLD' | 'SILVER' | 'BRONZE' | 'NONE' {
  if (!timeMs || !Number.isFinite(timeMs)) return 'NONE';
  if (timeMs <= track.medalsMs.solar) return 'SOLAR';
  if (timeMs <= track.medalsMs.gold) return 'GOLD';
  if (timeMs <= track.medalsMs.silver) return 'SILVER';
  if (timeMs <= track.medalsMs.bronze) return 'BRONZE';
  return 'NONE';
}

export class FrontEndUI {
  private readonly root: HTMLElement;
  private readonly toastRack: HTMLElement;
  private readonly cb: FrontEndCallbacks;

  private screen: ScreenKind = 'title';
  private settingsReturnTo: 'title' | 'pause' = 'title';
  private save: SunriftSave;
  private player: OgPlayerView;
  private canSignIn = false;
  private storageWarning = false;
  private leaderboard: OgLeaderboardState = {
    status: 'idle',
    entries: [],
    preview: false,
    message: null,
  };
  private lastResult: RunResultSummary | null = null;
  private confirmResetArmed = false;
  private confirmQuitArmed = false;

  constructor(
    initialSave: SunriftSave,
    initialPlayer: OgPlayerView,
    storageAvailable: boolean,
    cb: FrontEndCallbacks
  ) {
    this.root = document.getElementById('ui-overlay')!;
    this.toastRack = document.getElementById('toast-rack')!;
    this.save = initialSave;
    this.player = initialPlayer;
    this.storageWarning = !storageAvailable;
    this.cb = cb;

    this.root.addEventListener('click', (e) => this.handleClick(e));
    this.root.addEventListener('input', (e) => this.handleInput(e));
    this.root.addEventListener('keydown', (e) => this.handleMenuKey(e));
  }

  getScreen(): ScreenKind {
    return this.screen;
  }

  updateSave(save: SunriftSave): void {
    this.save = save;
  }

  updatePlayer(player: OgPlayerView, canSignIn: boolean): void {
    this.player = player;
    this.canSignIn = canSignIn;
    if (this.screen === 'title' || this.screen === 'results') {
      this.render();
    }
  }

  updateLeaderboard(state: OgLeaderboardState): void {
    this.leaderboard = state;
    const container = this.root.querySelector<HTMLElement>('[data-lb-body]');
    if (container) {
      container.innerHTML = this.renderLeaderboardRows();
    }
  }

  showToast(title: string, subtitle: string): void {
    const el = document.createElement('div');
    el.className = 'toast-card';
    el.innerHTML = `
      <div class="toast-kicker">UNLOCKED</div>
      <div class="toast-title">${escapeHtml(title)}</div>
      <div class="toast-sub">${escapeHtml(subtitle)}</div>
    `;
    this.toastRack.appendChild(el);
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 260);
    }, 3400);
  }

  showScreen(screen: ScreenKind, opts?: { returnTo?: 'title' | 'pause'; result?: RunResultSummary }): void {
    this.screen = screen;
    this.confirmResetArmed = false;
    this.confirmQuitArmed = false;
    if (opts?.returnTo) this.settingsReturnTo = opts.returnTo;
    if (opts?.result) this.lastResult = opts.result;

    this.root.classList.toggle('hidden', screen === 'none');
    if (screen === 'none') {
      this.root.innerHTML = '';
      return;
    }
    this.render();

    // Focus the primary action button immediately for zero-friction keyboard & controller flow!
    window.requestAnimationFrame(() => {
      const primary = this.root.querySelector<HTMLElement>('[data-primary-focus]');
      primary?.focus();
    });

    if (screen === 'title' || screen === 'results') {
      const track = getTrackById(this.save.selectedTrackId);
      this.cb.onRequestLeaderboard(track.boardKey);
    }
  }

  private render(): void {
    if (this.screen === 'title') {
      this.root.innerHTML = this.renderTitle();
    } else if (this.screen === 'settings') {
      this.root.innerHTML = this.renderSettings();
    } else if (this.screen === 'pause') {
      this.root.innerHTML = this.renderPause();
    } else if (this.screen === 'results') {
      this.root.innerHTML = this.renderResults();
    }
  }

  private renderTitle(): string {
    const track = getTrackById(this.save.selectedTrackId);
    const rig = getRigById(this.save.selectedRigId);
    const record = this.save.records[track.id];
    const medal = getMedalForTime(track, record?.bestTimeMs);

    const avatarHtml = this.player.portraitSrc
      ? `<img class="player-avatar-img" src="${escapeHtml(this.player.portraitSrc)}" alt="" width="30" height="30" />`
      : `<span class="player-avatar-crest" aria-hidden="true"></span>`;

    const signInBtn = this.canSignIn
      ? `<button class="btn-chip" data-action="signin">SIGN IN</button>`
      : '';

    const storageBanner = this.storageWarning
      ? `<div class="storage-warn">Browser storage is unavailable — settings and personal bests won't persist across reloads.</div>`
      : '';

    return `
      <div class="title-shell">
        <header class="title-topbar">
          <div class="brand-lockup">
            <div class="brand-emblem" aria-hidden="true">
              <svg viewBox="0 0 64 64" width="44" height="44" fill="none">
                <circle cx="32" cy="30" r="18" fill="#E85A2C" stroke="#1B1626" stroke-width="4" />
                <path d="M8 38 L56 38 M14 46 L50 46 M22 54 L42 54" stroke="#1B1626" stroke-width="4" stroke-linecap="square" />
                <path d="M32 3 L37 16 L27 16 Z" fill="#F4B942" stroke="#1B1626" stroke-width="2.5" />
              </svg>
            </div>
            <div>
              <h1 class="wordmark">SUNRIFT</h1>
              <div class="wordmark-sub">DESERT KINETIC TIME-ATTACK</div>
            </div>
          </div>

          <div class="topbar-right">
            <div class="player-pill">
              ${avatarHtml}
              <span class="player-pill-name">${escapeHtml(this.player.displayName)}</span>
              ${signInBtn}
            </div>
            <button class="btn-secondary" data-action="settings" aria-label="Open Settings">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true">
                <circle cx="12" cy="12" r="3.5" />
                <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
              </svg>
              SETTINGS
            </button>
          </div>
        </header>

        ${storageBanner}

        <main class="title-grid">
          <section class="panel-card launch-panel" aria-label="Circuit and Hover-Rig Selection">
            <div class="section-head">
              <span class="section-label">SELECT CIRCUIT</span>
              <span class="difficulty-pill" data-diff="${track.difficulty}">${track.difficulty}</span>
            </div>

            <div class="track-list" role="radiogroup" aria-label="Circuits">
              ${TRACKS.map((t) => {
                const rec = this.save.records[t.id];
                const m = getMedalForTime(t, rec?.bestTimeMs);
                const selected = t.id === track.id;
                return `
                  <button
                    class="track-card ${selected ? 'selected' : ''}"
                    data-action="select-track"
                    data-id="${t.id}"
                    role="radio"
                    aria-checked="${selected}"
                  >
                    <div class="track-card-top">
                      <span class="track-card-name">${t.name}</span>
                      <span class="medal-badge" data-medal="${m}">${m === 'NONE' ? 'NO MEDAL' : m}</span>
                    </div>
                    <div class="track-card-meta">
                      <span>${t.region}</span>
                      <span class="mono-num">${rec ? formatRaceTime(rec.bestTimeMs) : `GOLD ${formatRaceTime(t.medalsMs.gold)}`}</span>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>

            <p class="track-blurb">${escapeHtml(track.tagline)}</p>

            <div class="section-head" style="margin-top: 12px;">
              <span class="section-label">HOVER-RIG</span>
              <span class="rig-role">${rig.code} · ${rig.role}</span>
            </div>

            <div class="rig-row" role="radiogroup" aria-label="Hover Rigs">
              ${RIGS.map((r) => {
                const selected = r.id === rig.id;
                const swatch = `#${r.accentColor.toString(16).padStart(6, '0')}`;
                return `
                  <button
                    class="rig-pill ${selected ? 'selected' : ''}"
                    data-action="select-rig"
                    data-id="${r.id}"
                    role="radio"
                    aria-checked="${selected}"
                  >
                    <span class="rig-swatch" style="background:${swatch}"></span>
                    <span class="rig-pill-name">${r.name}</span>
                  </button>
                `;
              }).join('')}
            </div>

            <div class="rig-stats">
              ${renderStatBar('SPEED', rig.statSpeed)}
              ${renderStatBar('CARVE', rig.statHandling)}
              ${renderStatBar('SLINGSHOT', rig.statSlingshot)}
            </div>

            <div class="launch-cta-row">
              <button class="btn-primary btn-launch" data-action="play" data-primary-focus="true">
                <span>LAUNCH RUN</span>
                <span class="btn-key-hint">ENTER</span>
              </button>
            </div>
          </section>

          <aside class="panel-card side-panel" aria-label="Track Medals and Leaderboard">
            <div class="section-head">
              <span class="section-label">MEDAL TARGETS</span>
              <span class="mono-num">${track.laps} LAPS</span>
            </div>
            <div class="medal-grid">
              <div class="medal-cell" data-medal="SOLAR"><span>SOLAR</span><strong>${formatRaceTime(track.medalsMs.solar)}</strong></div>
              <div class="medal-cell" data-medal="GOLD"><span>GOLD</span><strong>${formatRaceTime(track.medalsMs.gold)}</strong></div>
              <div class="medal-cell" data-medal="SILVER"><span>SILVER</span><strong>${formatRaceTime(track.medalsMs.silver)}</strong></div>
              <div class="medal-cell" data-medal="BRONZE"><span>BRONZE</span><strong>${formatRaceTime(track.medalsMs.bronze)}</strong></div>
            </div>

            <div class="hook-box">
              <div class="hook-title">KINETIC SLINGSHOT LOOP</div>
              <div class="hook-steps">
                <span><strong>1.</strong> Ride amber walls & skim low to charge Boost</span>
                <span><strong>2.</strong> Hit ramps & cobalt rings for high altitude</span>
                <span><strong>3.</strong> Hold <strong>S / E</strong> mid-air to <strong>Snap-Dive</strong> into a speed explosion</span>
              </div>
            </div>

            <div class="section-head" style="margin-top: 10px;">
              <span class="section-label">CIRCUIT LEADERBOARD</span>
              <span class="lb-sub">${medal !== 'NONE' ? `YOUR BEST: ${formatRaceTime(record?.bestTimeMs)}` : 'GAME REPORTED'}</span>
            </div>
            <div class="lb-body" data-lb-body>${this.renderLeaderboardRows()}</div>
          </aside>
        </main>
      </div>
    `;
  }

  private renderLeaderboardRows(): string {
    if (this.leaderboard.status === 'loading' || this.leaderboard.status === 'idle') {
      return `<div class="lb-empty">Loading circuit times...</div>`;
    }
    if (this.leaderboard.status === 'unavailable') {
      return `<div class="lb-empty">${escapeHtml(this.leaderboard.message ?? 'Scores are unavailable right now.')}</div>`;
    }
    if (this.leaderboard.entries.length === 0) {
      return `<div class="lb-empty">No times posted yet. Claim rank #1!</div>`;
    }
    return `
      <div class="lb-table">
        ${this.leaderboard.entries
          .slice(0, 6)
          .map(
            (e) => `
          <div class="lb-row ${e.isMe ? 'me' : ''}">
            <span class="lb-rank">#${e.rank}</span>
            <span class="lb-name">${escapeHtml(e.name ?? 'DRIFTER')}</span>
            <span class="lb-rig">${escapeHtml(typeof e.meta?.character === 'string' ? e.meta.character.toUpperCase() : '')}</span>
            <span class="lb-score mono-num">${formatRaceTime(e.score)}</span>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  private renderSettings(): string {
    const s = this.save.settings;
    const tiers: QualityTier[] = ['low', 'balanced', 'high', 'ultra'];
    const ghosts: { id: GhostMode; label: string }[] = [
      { id: 'auto', label: 'NEXT MEDAL' },
      { id: 'pb', label: 'MY BEST' },
      { id: 'gold', label: 'GOLD RIVAL' },
      { id: 'off', label: 'OFF' },
    ];
    const hudScales: { val: HudScale; label: string }[] = [
      { val: 0.85, label: '85%' },
      { val: 1, label: '100%' },
      { val: 1.15, label: '115%' },
    ];

    return `
      <div class="modal-backdrop">
        <div class="panel-card modal-card settings-card" role="dialog" aria-modal="true" aria-label="Settings">
          <div class="modal-header">
            <h2>SETTINGS</h2>
            <button class="btn-secondary" data-action="close-settings" data-primary-focus="true">DONE</button>
          </div>

          <div class="settings-grid">
            <div class="setting-row">
              <div class="setting-label">
                <span>RENDER QUALITY</span>
                <small>Caps internal device pixels for rock-solid laptop FPS</small>
              </div>
              <div class="seg-group">
                ${tiers
                  .map(
                    (q) =>
                      `<button class="seg-btn ${s.quality === q ? 'active' : ''}" data-action="set-quality" data-val="${q}">${QUALITY_PIXEL_CAPS[q].label}</button>`
                  )
                  .join('')}
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <span>RIVAL GHOST</span>
                <small>Holographic pace-glider on circuit</small>
              </div>
              <div class="seg-group">
                ${ghosts
                  .map(
                    (g) =>
                      `<button class="seg-btn ${s.ghostMode === g.id ? 'active' : ''}" data-action="set-ghost" data-val="${g.id}">${g.label}</button>`
                  )
                  .join('')}
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <span>HUD SCALE</span>
                <small>Viewport-scaled interface size</small>
              </div>
              <div class="seg-group">
                ${hudScales
                  .map(
                    (hs) =>
                      `<button class="seg-btn ${s.hudScale === hs.val ? 'active' : ''}" data-action="set-hud-scale" data-val="${hs.val}">${hs.label}</button>`
                  )
                  .join('')}
              </div>
            </div>

            <div class="setting-row compact">
              <div class="setting-label"><span>INK OUTLINES</span></div>
              <button class="toggle-btn ${s.outlines ? 'on' : ''}" data-action="toggle-outlines">${s.outlines ? 'ON' : 'OFF'}</button>
            </div>

            <div class="setting-row compact">
              <div class="setting-label"><span>REDUCED CAMERA MOTION</span></div>
              <button class="toggle-btn ${s.reducedMotion ? 'on' : ''}" data-action="toggle-reduced-motion">${s.reducedMotion ? 'ON' : 'OFF'}</button>
            </div>

            <div class="setting-row compact">
              <div class="setting-label"><span>FPS COUNTER (IN PLAY)</span></div>
              <button class="toggle-btn ${s.showFps ? 'on' : ''}" data-action="toggle-fps">${s.showFps ? 'ON' : 'OFF'}</button>
            </div>

            ${renderSlider('MASTER VOLUME', 'masterVolume', s.masterVolume)}
            ${renderSlider('MUSIC VOLUME', 'musicVolume', s.musicVolume)}
            ${renderSlider('SFX VOLUME', 'sfxVolume', s.sfxVolume)}
            ${renderSlider('WIND & AMBIENCE', 'ambienceVolume', s.ambienceVolume)}
          </div>

          <div class="modal-footer">
            <button class="btn-danger-ghost" data-action="reset-settings">
              ${this.confirmResetArmed ? 'CONFIRM RESET DEFAULTS' : 'RESET DEFAULTS'}
            </button>
            <button class="btn-primary" data-action="close-settings">BACK</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderPause(): string {
    const track = getTrackById(this.save.selectedTrackId);
    return `
      <div class="modal-backdrop">
        <div class="panel-card modal-card pause-card" role="dialog" aria-modal="true" aria-label="Paused">
          <div class="modal-kicker">${track.name} · ${track.region}</div>
          <h2 class="pause-title">PAUSED</h2>
          <div class="pause-actions">
            <button class="btn-primary" data-action="resume" data-primary-focus="true">RESUME RUN</button>
            <button class="btn-secondary" data-action="restart">RESTART CIRCUIT (R)</button>
            <button class="btn-secondary" data-action="settings-from-pause">SETTINGS</button>
            <button class="btn-danger-ghost" data-action="quit-to-title">
              ${this.confirmQuitArmed ? 'CONFIRM EXIT TO GARAGE' : 'EXIT TO GARAGE'}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private renderResults(): string {
    const res = this.lastResult;
    if (!res) return '';

    return `
      <div class="modal-backdrop">
        <div class="panel-card modal-card results-card" role="dialog" aria-modal="true" aria-label="Run Complete">
          <div class="results-header">
            <div>
              <div class="modal-kicker">${res.track.name} · ${res.rig.name}</div>
              <h2 class="results-title">RUN COMPLETE</h2>
            </div>
            <div class="medal-hero" data-medal="${res.medal}">
              <span>${res.medal === 'NONE' ? 'FINISHED' : `${res.medal} MEDAL`}</span>
            </div>
          </div>

          <div class="results-time-row">
            <div class="results-big-time mono-num">${formatRaceTime(res.totalMs)}</div>
            ${res.isNewBest ? `<span class="new-best-pill">NEW PERSONAL BEST</span>` : ''}
          </div>

          <div class="results-stats-grid">
            <div class="res-stat"><span>BEST LAP</span><strong class="mono-num">${formatRaceTime(res.bestLapMs)}</strong></div>
            <div class="res-stat"><span>SLINGSHOTS</span><strong class="mono-num">${res.slingshots}</strong></div>
            <div class="res-stat"><span>RINGS PIERCED</span><strong class="mono-num">${res.ringsHit}</strong></div>
            <div class="res-stat"><span>LEADERBOARD</span><strong>${res.leaderboardSubmitted ? (res.leaderboardPreview ? 'PREVIEW SAVED' : 'POSTED') : 'LOCAL BEST'}</strong></div>
          </div>

          <div class="section-head" style="margin-top: 12px;">
            <span class="section-label">CIRCUIT STANDINGS</span>
            <span class="lb-sub">GAME REPORTED</span>
          </div>
          <div class="lb-body" data-lb-body>${this.renderLeaderboardRows()}</div>

          <div class="results-actions">
            <button class="btn-primary" data-action="restart" data-primary-focus="true">RACE AGAIN (R)</button>
            <button class="btn-secondary" data-action="next-track">NEXT CIRCUIT</button>
            <button class="btn-secondary" data-action="return-title">GARAGE</button>
          </div>
        </div>
      </div>
    `;
  }

  private handleClick(e: MouseEvent): void {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    switch (action) {
      case 'play':
        this.cb.onUiSound(true);
        this.cb.onPlay();
        break;
      case 'select-track':
        if (target.dataset.id) {
          this.cb.onUiSound(false);
          this.cb.onSelectTrack(target.dataset.id);
          this.render();
        }
        break;
      case 'select-rig':
        if (target.dataset.id) {
          this.cb.onUiSound(false);
          this.cb.onSelectRig(target.dataset.id);
          this.render();
        }
        break;
      case 'settings':
        this.cb.onUiSound(false);
        this.cb.onOpenSettings('title');
        break;
      case 'settings-from-pause':
        this.cb.onUiSound(false);
        this.cb.onOpenSettings('pause');
        break;
      case 'close-settings':
        this.cb.onUiSound(false);
        this.cb.onCloseSettings();
        this.showScreen(this.settingsReturnTo);
        break;
      case 'set-quality':
        this.cb.onUiSound(false);
        this.cb.onUpdateSettings({ quality: target.dataset.val as QualityTier });
        this.render();
        break;
      case 'set-ghost':
        this.cb.onUiSound(false);
        this.cb.onUpdateSettings({ ghostMode: target.dataset.val as GhostMode });
        this.render();
        break;
      case 'set-hud-scale':
        this.cb.onUiSound(false);
        this.cb.onUpdateSettings({ hudScale: Number(target.dataset.val) as HudScale });
        this.render();
        break;
      case 'toggle-outlines':
        this.cb.onUiSound(false);
        this.cb.onUpdateSettings({ outlines: !this.save.settings.outlines });
        this.render();
        break;
      case 'toggle-reduced-motion':
        this.cb.onUiSound(false);
        this.cb.onUpdateSettings({ reducedMotion: !this.save.settings.reducedMotion });
        this.render();
        break;
      case 'toggle-fps':
        this.cb.onUiSound(false);
        this.cb.onUpdateSettings({ showFps: !this.save.settings.showFps });
        this.render();
        break;
      case 'reset-settings':
        this.cb.onUiSound(false);
        if (!this.confirmResetArmed) {
          this.confirmResetArmed = true;
          this.render();
        } else {
          this.confirmResetArmed = false;
          this.cb.onResetSettings();
          this.cb.onUpdateSettings({ ...DEFAULT_SETTINGS });
          this.render();
        }
        break;
      case 'resume':
        this.cb.onUiSound(true);
        this.cb.onResume();
        break;
      case 'restart':
        this.cb.onUiSound(true);
        this.cb.onRestart();
        break;
      case 'quit-to-title':
        this.cb.onUiSound(false);
        if (!this.confirmQuitArmed) {
          this.confirmQuitArmed = true;
          this.render();
        } else {
          this.confirmQuitArmed = false;
          this.cb.onReturnToTitle();
        }
        break;
      case 'return-title':
        this.cb.onUiSound(false);
        this.cb.onReturnToTitle();
        break;
      case 'next-track':
        this.cb.onUiSound(true);
        this.cb.onNextTrack();
        break;
      case 'signin':
        this.cb.onUiSound(false);
        this.cb.onSignIn();
        break;
    }
  }

  private handleInput(e: Event): void {
    const input = e.target as HTMLInputElement | null;
    if (!input || !input.dataset.slider) return;
    const key = input.dataset.slider as keyof SunriftSettings;
    const val = Math.max(0, Math.min(1, Number(input.value) / 100));
    const label = input.parentElement?.querySelector<HTMLElement>('.slider-val');
    if (label) label.textContent = `${Math.round(val * 100)}%`;
    this.cb.onUpdateSettings({ [key]: val } as Partial<SunriftSettings>);
  }

  private handleMenuKey(e: KeyboardEvent): void {
    if (this.screen === 'none') return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.screen === 'settings') {
        this.cb.onUiSound(false);
        this.cb.onCloseSettings();
        this.showScreen(this.settingsReturnTo);
      } else if (this.screen === 'pause') {
        this.cb.onUiSound(false);
        this.cb.onResume();
      }
    } else if (e.code === 'KeyR' && this.screen === 'results') {
      e.preventDefault();
      this.cb.onUiSound(true);
      this.cb.onRestart();
    }
  }
}

function renderStatBar(label: string, value: number): string {
  return `
    <div class="stat-bar-row">
      <span>${label}</span>
      <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${value}%"></div></div>
      <strong class="mono-num">${value}</strong>
    </div>
  `;
}

function renderSlider(label: string, key: string, value: number): string {
  const pct = Math.round(value * 100);
  return `
    <div class="setting-row compact">
      <div class="setting-label"><span>${label}</span></div>
      <div class="slider-wrap">
        <input type="range" min="0" max="100" value="${pct}" data-slider="${key}" aria-label="${label}" />
        <span class="slider-val mono-num">${pct}%</span>
      </div>
    </div>
  `;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
