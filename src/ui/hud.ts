import type { TrackSpline } from '../game/trackSpline';
import type { GliderSimState } from '../game/physics';
import type { InputDeviceKind } from '../game/inputManager';

export function formatRaceTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '--:--.---';
  const totalMs = Math.round(ms);
  const mins = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function formatDelta(deltaMs: number): string {
  const sign = deltaMs <= 0 ? '-' : '+';
  const abs = Math.abs(deltaMs) / 1000;
  return `${sign}${abs.toFixed(2)}s`;
}

export class HudController {
  private readonly hudRoot: HTMLElement;
  private readonly trackNameEl: HTMLElement;
  private readonly lapEl: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly deltaEl: HTMLElement;
  private readonly countdownEl: HTMLElement;
  private readonly calloutEl: HTMLElement;
  private readonly noticeEl: HTMLElement;
  private readonly medalDotEl: HTMLElement;
  private readonly medalLabelEl: HTMLElement;
  private readonly playerTagEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly stateBadgeEl: HTMLElement;
  private readonly divePromptEl: HTMLElement;
  private readonly diveKeyEl: HTMLElement;
  private readonly diveAltEl: HTMLElement;
  private readonly onboardingEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly boostPctEl: HTMLElement;
  private readonly boostFillEl: HTMLElement;
  private readonly altReadoutEl: HTMLElement;
  private readonly slingshotCountEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;

  // Offscreen static track outline for ultra-fast minimap rendering
  private minimapBg: HTMLCanvasElement;
  private minimapPoints: { x: number; y: number }[] = [];

  // Dirty-checking cache (zero redundant DOM writes!)
  private lastSpeed = '';
  private lastTimer = '';
  private lastLap = '';
  private lastBoostPct = '';
  private lastBoostScale = -1;
  private lastAlt = '';
  private lastSlingshots = -1;
  private lastMode = '';
  private lastDiveVisible = false;
  private lastDiveAlt = '';
  private lastDeltaText = '';
  private lastDeltaAhead: boolean | null = null;
  private lastFpsText = '';
  private lastFpsGood: boolean | null = null;
  private lastCountdown = '';

  private calloutHideAt = 0;
  private noticeHideAt = 0;
  private onboardingHideAt = 0;

  constructor() {
    this.hudRoot = document.getElementById('hud')!;
    this.trackNameEl = document.getElementById('hud-track-name')!;
    this.lapEl = document.getElementById('hud-lap')!;
    this.timerEl = document.getElementById('hud-timer')!;
    this.deltaEl = document.getElementById('hud-delta')!;
    this.countdownEl = document.getElementById('hud-countdown')!;
    this.calloutEl = document.getElementById('hud-callout')!;
    this.noticeEl = document.getElementById('hud-notice')!;
    this.medalDotEl = document.getElementById('hud-medal-dot')!;
    this.medalLabelEl = document.getElementById('hud-medal-label')!;
    this.playerTagEl = document.getElementById('hud-player-tag')!;
    this.fpsEl = document.getElementById('hud-fps')!;
    this.stateBadgeEl = document.getElementById('hud-state-badge')!;
    this.divePromptEl = document.getElementById('hud-dive-prompt')!;
    this.diveKeyEl = document.getElementById('hud-dive-key')!;
    this.diveAltEl = document.getElementById('hud-dive-alt')!;
    this.onboardingEl = document.getElementById('hud-onboarding')!;
    this.speedEl = document.getElementById('hud-speed')!;
    this.boostPctEl = document.getElementById('hud-boost-pct')!;
    this.boostFillEl = document.getElementById('hud-boost-fill')!;
    this.altReadoutEl = document.getElementById('hud-altitude-readout')!;
    this.slingshotCountEl = document.getElementById('hud-slingshot-count')!;
    this.minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    this.minimapBg = document.createElement('canvas');
    this.minimapBg.width = this.minimapCanvas.width;
    this.minimapBg.height = this.minimapCanvas.height;
  }

  setVisible(visible: boolean): void {
    this.hudRoot.classList.toggle('hidden', !visible);
    this.hudRoot.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  setScale(scale: number): void {
    this.hudRoot.style.setProperty('--hud-scale', String(scale));
  }

  setPlayerName(name: string): void {
    if (this.playerTagEl.textContent !== name) {
      this.playerTagEl.textContent = name;
    }
  }

  setDevice(device: InputDeviceKind): void {
    const diveCap = device === 'playstation' ? 'O / L2' : device === 'xbox' ? 'B / LT' : 'S / E';
    if (this.diveKeyEl.textContent !== diveCap) {
      this.diveKeyEl.textContent = diveCap;
    }
    if (device === 'playstation') {
      this.onboardingEl.innerHTML =
        '<span><kbd>R2</kbd> THRUST</span><span><kbd>LS</kbd> CARVE</span><span><kbd>X</kbd> BOOST</span><span><kbd>O</kbd> AIR SNAP-DIVE</span><span><kbd>TRI</kbd> RESTART</span>';
    } else if (device === 'xbox') {
      this.onboardingEl.innerHTML =
        '<span><kbd>RT</kbd> THRUST</span><span><kbd>LS</kbd> CARVE</span><span><kbd>A</kbd> BOOST</span><span><kbd>B</kbd> AIR SNAP-DIVE</span><span><kbd>Y</kbd> RESTART</span>';
    } else {
      this.onboardingEl.innerHTML =
        '<span><kbd>W</kbd> THRUST</span><span><kbd>A</kbd><kbd>D</kbd> CARVE</span><span><kbd>SPACE</kbd> BOOST</span><span><kbd>S</kbd>/<kbd>E</kbd> AIR SNAP-DIVE</span><span><kbd>R</kbd> RESTART</span>';
    }
  }

  configureTrack(spline: TrackSpline, targetLabel: string, targetColorHex: string): void {
    this.trackNameEl.textContent = spline.def.name;
    this.medalLabelEl.textContent = targetLabel;
    this.medalDotEl.style.backgroundColor = targetColorHex;
    this.bakeMinimap(spline);
  }

  showOnboarding(durationMs = 11000): void {
    this.onboardingEl.classList.remove('hidden');
    this.onboardingHideAt = performance.now() + durationMs;
  }

  hideOnboarding(): void {
    this.onboardingEl.classList.add('hidden');
    this.onboardingHideAt = 0;
  }

  showCountdown(text: string | null): void {
    const val = text ?? '';
    if (val === this.lastCountdown) return;
    this.lastCountdown = val;
    if (!val) {
      this.countdownEl.classList.add('hidden');
      this.countdownEl.textContent = '';
    } else {
      this.countdownEl.textContent = val;
      this.countdownEl.classList.remove('hidden');
      this.countdownEl.classList.toggle('go', val === 'GO!');
    }
  }

  showCallout(text: string, variant: 'gold' | 'cobalt' | 'vermilion' = 'gold', durationMs = 1350): void {
    this.calloutEl.textContent = text;
    this.calloutEl.dataset.variant = variant;
    this.calloutEl.classList.remove('hidden');
    this.calloutHideAt = performance.now() + durationMs;
  }

  showNotice(text: string, durationMs = 3000): void {
    this.noticeEl.textContent = text;
    this.noticeEl.classList.remove('hidden');
    this.noticeHideAt = performance.now() + durationMs;
  }

  update(params: {
    nowMs: number;
    sim: GliderSimState;
    totalLaps: number;
    totalTrackLength: number;
    ghostDeltaMs: number | null;
    ghostS: number | null;
    showFps: boolean;
    fps: number;
  }): void {
    const { nowMs, sim, totalLaps, totalTrackLength, ghostDeltaMs, ghostS, showFps, fps } = params;

    // Timed callout & onboarding dismissal (wall clock!)
    if (this.calloutHideAt > 0 && nowMs >= this.calloutHideAt) {
      this.calloutEl.classList.add('hidden');
      this.calloutHideAt = 0;
    }
    if (this.noticeHideAt > 0 && nowMs >= this.noticeHideAt) {
      this.noticeEl.classList.add('hidden');
      this.noticeHideAt = 0;
    }
    if (this.onboardingHideAt > 0 && nowMs >= this.onboardingHideAt) {
      this.onboardingEl.classList.add('hidden');
      this.onboardingHideAt = 0;
    }

    // Speed (KM/H)
    const kmh = String(Math.round(sim.speed * 3.6)).padStart(3, '0');
    if (kmh !== this.lastSpeed) {
      this.lastSpeed = kmh;
      this.speedEl.textContent = kmh;
    }

    // Race Timer
    const timerStr = formatRaceTime(sim.elapsedMs);
    if (timerStr !== this.lastTimer) {
      this.lastTimer = timerStr;
      this.timerEl.textContent = timerStr;
    }

    // Lap counter
    const lapStr = `${Math.min(sim.lap, totalLaps)}/${totalLaps}`;
    if (lapStr !== this.lastLap) {
      this.lastLap = lapStr;
      this.lapEl.textContent = lapStr;
    }

    // Split delta vs Ghost
    if (ghostDeltaMs !== null && sim.elapsedMs > 800) {
      const text = formatDelta(ghostDeltaMs);
      const ahead = ghostDeltaMs <= 0;
      if (text !== this.lastDeltaText) {
        this.lastDeltaText = text;
        this.deltaEl.textContent = text;
        this.deltaEl.classList.remove('hidden');
      }
      if (ahead !== this.lastDeltaAhead) {
        this.lastDeltaAhead = ahead;
        this.deltaEl.classList.toggle('ahead', ahead);
        this.deltaEl.classList.toggle('behind', !ahead);
      }
    } else if (this.lastDeltaText !== '') {
      this.lastDeltaText = '';
      this.deltaEl.classList.add('hidden');
    }

    // Boost meter
    const boostPctNum = Math.round(sim.boostCharge * 100);
    const boostPctStr = `${boostPctNum}%`;
    if (boostPctStr !== this.lastBoostPct) {
      this.lastBoostPct = boostPctStr;
      this.boostPctEl.textContent = boostPctStr;
    }
    const scaleQ = Math.round(sim.boostCharge * 200) / 200;
    if (scaleQ !== this.lastBoostScale) {
      this.lastBoostScale = scaleQ;
      this.boostFillEl.style.transform = `scaleX(${scaleQ})`;
      this.boostFillEl.classList.toggle('full', scaleQ >= 0.95);
    }

    // Altitude & Slingshot tally
    const altStr = `ALT ${sim.altitude.toFixed(1).padStart(4, '0')}M`;
    if (altStr !== this.lastAlt) {
      this.lastAlt = altStr;
      this.altReadoutEl.textContent = altStr;
    }
    if (sim.slingshotCount !== this.lastSlingshots) {
      this.lastSlingshots = sim.slingshotCount;
      this.slingshotCountEl.textContent = `SLINGSHOTS ${sim.slingshotCount}`;
    }

    // Flight state pill
    if (sim.mode !== this.lastMode) {
      this.lastMode = sim.mode;
      this.stateBadgeEl.textContent = sim.mode;
      this.stateBadgeEl.dataset.mode = sim.mode;
    }

    // Contextual Snap-Dive prompt whenever high enough to execute a Slingshot!
    const showDive = sim.airborne && sim.altitude >= 6.5 && !sim.isDiving && !sim.finished;
    if (showDive !== this.lastDiveVisible) {
      this.lastDiveVisible = showDive;
      this.divePromptEl.classList.toggle('hidden', !showDive);
    }
    if (showDive) {
      const aStr = `${Math.round(sim.altitude)}M`;
      if (aStr !== this.lastDiveAlt) {
        this.lastDiveAlt = aStr;
        this.diveAltEl.textContent = aStr;
      }
    }

    // Optional FPS counter (green at >= 60, soft yellow below, never red!)
    if (showFps) {
      this.fpsEl.classList.remove('hidden');
      const fpsStr = `${fps} FPS`;
      const good = fps >= 58;
      if (fpsStr !== this.lastFpsText) {
        this.lastFpsText = fpsStr;
        this.fpsEl.textContent = fpsStr;
      }
      if (good !== this.lastFpsGood) {
        this.lastFpsGood = good;
        this.fpsEl.classList.toggle('good', good);
        this.fpsEl.classList.toggle('warn', !good);
      }
    } else {
      this.fpsEl.classList.add('hidden');
    }

    // Minimap blit
    this.drawMinimap(sim.s, totalTrackLength, ghostS);
  }

  private bakeMinimap(spline: TrackSpline): void {
    const w = this.minimapBg.width;
    const h = this.minimapBg.height;
    const ctx = this.minimapBg.getContext('2d');
    if (!ctx) return;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of spline.samples) {
      if (s.pos.x < minX) minX = s.pos.x;
      if (s.pos.x > maxX) maxX = s.pos.x;
      if (s.pos.z < minZ) minZ = s.pos.z;
      if (s.pos.z > maxZ) maxZ = s.pos.z;
    }

    const pad = 20;
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const offX = (w - spanX * scale) * 0.5;
    const offY = (h - spanZ * scale) * 0.5;

    this.minimapPoints = spline.samples.map((smp) => ({
      x: offX + (smp.pos.x - minX) * scale,
      y: offY + (smp.pos.z - minZ) * scale,
    }));

    ctx.clearRect(0, 0, w, h);

    // Subtle desert ink backing disc
    ctx.fillStyle = 'rgba(27, 22, 38, 0.78)';
    ctx.strokeStyle = '#F7EEDB';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 12);
    ctx.fill();
    ctx.stroke();

    // Outer ink track outline
    ctx.beginPath();
    for (let i = 0; i < this.minimapPoints.length; i += 2) {
      const p = this.minimapPoints[i];
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.strokeStyle = '#1B1626';
    ctx.lineWidth = 9;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Warm ochre track fill
    ctx.strokeStyle = '#E8D6B9';
    ctx.lineWidth = 4.5;
    ctx.stroke();

    // Start/finish marker dot
    const p0 = this.minimapPoints[0];
    ctx.fillStyle = '#F4B942';
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawMinimap(playerS: number, totalLength: number, ghostS: number | null): void {
    const ctx = this.minimapCtx;
    if (!ctx || this.minimapPoints.length === 0) return;

    ctx.clearRect(0, 0, this.minimapCanvas.width, this.minimapCanvas.height);
    ctx.drawImage(this.minimapBg, 0, 0);

    const n = this.minimapPoints.length;

    // Ghost dot
    if (ghostS !== null) {
      let gNorm = (ghostS % totalLength) / totalLength;
      if (gNorm < 0) gNorm += 1;
      const gp = this.minimapPoints[Math.floor(gNorm * n) % n];
      ctx.fillStyle = '#48D4FF';
      ctx.strokeStyle = '#1B1626';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(gp.x, gp.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Player dot (vermilion + crisp white rim)
    let pNorm = (playerS % totalLength) / totalLength;
    if (pNorm < 0) pNorm += 1;
    const pp = this.minimapPoints[Math.floor(pNorm * n) % n];
    ctx.fillStyle = '#E85A2C';
    ctx.strokeStyle = '#FFF7EA';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(pp.x, pp.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}
