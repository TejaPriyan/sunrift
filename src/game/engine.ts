import * as THREE from 'three';
import { TRACKS, getTrackById, type TrackDefinition } from '../data/tracks';
import { getRigById, type RigSpec } from '../data/rigs';
import {
  DEFAULT_SETTINGS,
  QUALITY_PIXEL_CAPS,
  loadSave,
  persistSave,
  type GhostSample,
  type SunriftSave,
  type SunriftSettings,
} from '../core/settings';
import { ogBridge } from '../core/ogBridge';
import { PerfMonitor } from '../core/perfMonitor';
import { createTrauma, damp } from '../core/spring';
import {
  createSharedCelUniforms,
  createSkyMaterial,
  updateSharedCelPalette,
  type SharedCelUniforms,
} from './celShaders';
import { TrackSpline } from './trackSpline';
import { buildTrackWorld, type BuiltWorld } from './worldBuilder';
import { createGhostGlider, createHoverGlider, type GliderVisuals } from './hoverGlider';
import { VfxSystem } from './vfxSystem';
import {
  HoverSimulation,
  buildSyntheticMedalGhost,
  evaluateGhostAtTime,
} from './physics';
import { SunriftAudio } from './audioEngine';
import { InputManager } from './inputManager';
import { HudController, formatRaceTime } from '../ui/hud';
import { FrontEndUI, getMedalForTime, type RunResultSummary } from '../ui/frontEnd';

export type GamePhase = 'boot' | 'title' | 'countdown' | 'racing' | 'paused' | 'results';

const FIXED_DT = 1 / 120;
const BUILD_ID = 'sunrift-1.0.0';

declare global {
  interface Window {
    __og?: {
      readonly state: Record<string, unknown>;
    };
  }
}

export class SunriftEngine {
  private readonly canvas: HTMLCanvasElement;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private sharedUniforms!: SharedCelUniforms;

  private skyMesh!: THREE.Mesh;
  private skyMat!: THREE.ShaderMaterial;

  private save: SunriftSave;
  private storageAvailable: boolean;

  private trackDef: TrackDefinition;
  private rigSpec: RigSpec;
  private spline!: TrackSpline;
  private world: BuiltWorld | null = null;
  private glider!: GliderVisuals;
  private ghostVisuals!: { root: THREE.Group; material: THREE.ShaderMaterial; dispose: () => void };
  private vfx!: VfxSystem;
  private sim!: HoverSimulation;

  private readonly audio = new SunriftAudio();
  private readonly hud = new HudController();
  private readonly perf = new PerfMonitor();
  private readonly trauma = createTrauma();
  private readonly speedLinesEl: HTMLElement | null;
  private frontEnd!: FrontEndUI;
  private input!: InputManager;

  private phase: GamePhase = 'boot';
  private rafId = 0;
  private lastRafTime = 0;
  private accumulator = 0;
  private elapsedTotalSec = 0;

  // Wall-clock countdown state (never tied to clamped sim dt!)
  private countdownStartMs = 0;
  private lastCountdownStep = -1;

  // Active ghost data
  private activeGhostSamples: GhostSample[] = [];
  private activeGhostLabel = '';
  private activeGhostColor = '#F4B942';
  private activeGhostTargetMs = 0;
  private readonly ghostEval = { s: 0, u: 0, h: 0, roll: 0, pitch: 0 };

  // Camera smoothing state (zero per-frame allocation)
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly _interpPos = new THREE.Vector3();
  private readonly _interpFwd = new THREE.Vector3();
  private readonly _interpRight = new THREE.Vector3();
  private readonly _interpUp = new THREE.Vector3();
  private readonly _targetCamPos = new THREE.Vector3();
  private readonly _targetLook = new THREE.Vector3();
  private readonly _basisMat = new THREE.Matrix4();
  private readonly _quat = new THREE.Quaternion();
  private readonly _tipL = new THREE.Vector3();
  private readonly _tipR = new THREE.Vector3();
  private readonly _ghostPos = new THREE.Vector3();
  private readonly _ghostFwd = new THREE.Vector3();
  private readonly _ghostRight = new THREE.Vector3();
  private readonly _ghostUp = new THREE.Vector3();
  private readonly _shadowSurf = {
    surfaceHeight: 0,
    rampSlope: 0,
    bankAngle: 0,
    onWallRide: 0 as -1 | 0 | 1,
    onBoostPad: false,
    maxLateralLeft: -20,
    maxLateralRight: 20,
    worldPos: new THREE.Vector3(),
    worldNormal: new THREE.Vector3(),
  };
  private readonly _upAxis = new THREE.Vector3(0, 1, 0);
  private lastSpeedLineOpacity = -1;
  private camFov = 65;
  private camBankRoll = 0;

  // Particle emission timers
  private wakeEmitAccum = 0;
  private hostPaused = false;
  private currentPixelRatio = 1;
  private currentScreenW = 1280;
  private currentScreenH = 720;

  // Read-only state contract snapshot exposed at window.__og.state
  private readonly debugState: Record<string, unknown> = {};

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.speedLinesEl = document.getElementById('speed-lines');
    const loaded = loadSave();
    this.save = loaded.save;
    this.storageAvailable = loaded.available;
    this.trackDef = getTrackById(this.save.selectedTrackId);
    this.rigSpec = getRigById(this.save.selectedRigId);
  }

  async boot(): Promise<void> {
    const bootVeil = document.getElementById('boot-veil')!;
    const bootFill = document.getElementById('boot-bar-fill')!;
    const bootStatus = document.getElementById('boot-status')!;

    const setProgress = (p: number, msg: string) => {
      bootFill.style.transform = `scaleX(${Math.max(0.05, Math.min(1, p))})`;
      bootStatus.textContent = msg;
    };

    // 1. Kick off OpenGame SDK init immediately (non-blocking!)
    setProgress(0.15, 'CONNECTING PLATFORM');
    const sdkInit = ogBridge.start();

    // 2. Initialize WebGL2 renderer with pixel-budget cap
    setProgress(0.32, 'INITIALIZING WEBGL2');
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      bootStatus.textContent = 'WEBGL2 IS REQUIRED TO PLAY SUNRIFT. PLEASE ENABLE HARDWARE ACCELERATION.';
      return;
    }

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // Cel shader computes exact display colors cleanly!
    this.renderer.autoClear = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, window.innerWidth / Math.max(1, window.innerHeight), 0.35, 3400);

    // 3. Shared cel uniforms & stylized desert sky dome
    setProgress(0.48, 'SCULPTING CANYON WORLD');
    this.sharedUniforms = createSharedCelUniforms(this.trackDef.palette);
    const skyGeo = new THREE.SphereGeometry(2600, 28, 18);
    this.skyMat = createSkyMaterial(this.trackDef.palette, this.sharedUniforms);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    // 4. Sculpted Hover-Glider, Contact Shadow, Holographic Ghost & Pooled VFX
    this.glider = createHoverGlider(this.rigSpec, this.sharedUniforms);
    this.scene.add(this.glider.root, this.glider.contactShadow);

    this.ghostVisuals = createGhostGlider(0x48d4ff, this.sharedUniforms);
    this.ghostVisuals.root.visible = false;
    this.scene.add(this.ghostVisuals.root);

    this.vfx = new VfxSystem(this.rigSpec.trailColor);
    this.scene.add(this.vfx.group);

    // 5. Build initial track geometry & simulation
    this.loadTrack(this.trackDef.id, false);
    this.applySettings(this.save.settings, false);

    // 6. Wire Input, UI, and OpenGame SDK lifecycle listeners
    setProgress(0.72, 'WIRING CONTROLS & AUDIO');
    this.input = new InputManager({
      onFirstGesture: () => {
        if (!ogBridge.isHostMuted()) {
          this.audio.unlock();
        }
      },
      onRestart: () => {
        if (this.phase === 'racing' || this.phase === 'countdown' || this.phase === 'results') {
          this.startRace();
        }
      },
      onPauseToggle: () => {
        if (this.phase === 'racing' || this.phase === 'countdown') {
          this.pauseGame();
        } else if (this.phase === 'paused' && this.frontEnd.getScreen() === 'pause') {
          this.resumeGame();
        }
      },
      onDeviceChange: (device) => {
        this.hud.setDevice(device);
      },
    });

    this.frontEnd = new FrontEndUI(
      this.save,
      ogBridge.getPlayer(),
      this.storageAvailable,
      {
        onPlay: () => this.startRace(),
        onSelectTrack: (id) => {
          this.save.selectedTrackId = id;
          persistSave(this.save);
          this.loadTrack(id, true);
          this.frontEnd.updateSave(this.save);
          void this.refreshLeaderboard(this.trackDef.boardKey);
        },
        onSelectRig: (id) => {
          this.save.selectedRigId = id;
          persistSave(this.save);
          this.rigSpec = getRigById(id);
          this.glider.applyRig(this.rigSpec, ogBridge.getPlayer().accentHex);
          this.vfx.setTrailColor(this.rigSpec.trailColor);
          this.sim.reset(this.spline, this.rigSpec);
          this.frontEnd.updateSave(this.save);
        },
        onOpenSettings: (returnTo) => {
          this.frontEnd.showScreen('settings', { returnTo });
        },
        onCloseSettings: () => {
          persistSave(this.save);
        },
        onUpdateSettings: (patch) => {
          this.save.settings = { ...this.save.settings, ...patch };
          this.applySettings(this.save.settings, true);
          this.frontEnd.updateSave(this.save);
        },
        onResetSettings: () => {
          this.save.settings = { ...DEFAULT_SETTINGS };
          this.applySettings(this.save.settings, true);
          this.frontEnd.updateSave(this.save);
        },
        onResume: () => this.resumeGame(),
        onRestart: () => this.startRace(),
        onReturnToTitle: () => this.enterTitle(),
        onNextTrack: () => {
          const idx = TRACKS.findIndex((t) => t.id === this.trackDef.id);
          const next = TRACKS[(idx + 1) % TRACKS.length];
          this.save.selectedTrackId = next.id;
          persistSave(this.save);
          this.loadTrack(next.id, true);
          this.frontEnd.updateSave(this.save);
          this.startRace();
        },
        onSignIn: () => ogBridge.requestSignIn(),
        onUiSound: (confirm) => this.audio.playUiTick(Boolean(confirm)),
        onRequestLeaderboard: (boardKey) => {
          void this.refreshLeaderboard(boardKey);
        },
      }
    );

    ogBridge.onPlayerChange((player) => {
      this.hud.setPlayerName(player.displayName);
      this.glider.applyRig(this.rigSpec, player.accentHex);
      this.frontEnd.updatePlayer(player, ogBridge.canSignIn());
    });

    ogBridge.onHostPause((paused) => {
      this.hostPaused = paused;
      this.audio.setPaused(paused || this.phase === 'paused');
      if (paused && this.phase === 'racing') {
        this.pauseGame();
      }
    });

    ogBridge.onHostMute((muted) => {
      this.audio.setHostMuted(muted);
      if (!muted) {
        this.audio.unlock();
      }
    });

    // Resize listener (live resize without reload across 1024x640 to 3440x1440!)
    window.addEventListener('resize', () => this.handleResize());
    this.handleResize();

    // 7. Shader prewarm: compile & draw every material ONCE before lifting veil!
    setProgress(0.90, 'PREWARMING SHADERS');
    this.ghostVisuals.root.visible = true;
    this.placeGliderForTitle(0);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
    this.ghostVisuals.root.visible = false;
    this.perf.markReadyPrograms(this.renderer.info.programs?.length ?? 0);

    // Wait briefly (up to 450ms) for early SDK handshake so player handle/OG appear on frame 1
    await Promise.race([
      sdkInit.catch(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 450)),
    ]);

    setProgress(1.0, 'READY');
    this.enterTitle();

    // Expose read-only state contract for verification & profiling
    this.syncStateContract();
    window.__og = {
      get state() {
        return engineRef.debugState;
      },
    };
    const engineRef = this;

    // Start frame loop & signal OpenGame ready on first interactive frame!
    this.lastRafTime = performance.now();
    this.rafId = window.requestAnimationFrame((t) => {
      this.loop(t);
      bootVeil.classList.add('fade-out');
      window.setTimeout(() => bootVeil.classList.add('hidden'), 240);
      ogBridge.markReadyOnce();
    });
  }

  private loadTrack(trackId: string, prewarm: boolean): void {
    this.trackDef = getTrackById(trackId);
    if (this.world) {
      this.scene.remove(this.world.root);
      this.world.dispose();
      this.world = null;
    }

    updateSharedCelPalette(this.sharedUniforms, this.trackDef.palette);
    this.skyMat.uniforms.uZenith.value.setHex(this.trackDef.palette.skyZenith);
    this.skyMat.uniforms.uMid.value.setHex(this.trackDef.palette.skyMid);
    this.skyMat.uniforms.uHorizon.value.setHex(this.trackDef.palette.skyHorizon);
    this.skyMat.uniforms.uSunColor.value.setHex(this.trackDef.palette.sunColor);

    this.spline = new TrackSpline(this.trackDef);
    this.sharedUniforms.uTrackLength.value = this.spline.totalLength;
    this.world = buildTrackWorld(this.spline, this.sharedUniforms);
    this.scene.add(this.world.root);

    this.sim = new HoverSimulation(this.spline, this.rigSpec);
    this.vfx.reset();
    this.setupGhostForTrack();
    this.applyOutlineToggle(this.save.settings.outlines);

    if (prewarm) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private setupGhostForTrack(): void {
    const mode = this.save.settings.ghostMode;
    const rec = this.save.records[this.trackDef.id];
    const medals = this.trackDef.medalsMs;

    if (mode === 'off') {
      this.activeGhostSamples = [];
      this.activeGhostLabel = `GOLD ${formatRaceTime(medals.gold)}`;
      this.activeGhostColor = '#F4B942';
      this.activeGhostTargetMs = medals.gold;
      this.ghostVisuals.root.visible = false;
      this.hud.configureTrack(this.spline, this.activeGhostLabel, this.activeGhostColor);
      return;
    }

    if (mode === 'pb' && rec && rec.ghost.length > 5) {
      this.activeGhostSamples = rec.ghost;
      this.activeGhostLabel = `PB ${formatRaceTime(rec.bestTimeMs)}`;
      this.activeGhostColor = '#38D6FF';
      this.activeGhostTargetMs = rec.bestTimeMs;
      this.ghostVisuals.material.uniforms.uColor.value.setHex(0x38d6ff);
    } else if (mode === 'gold') {
      this.activeGhostSamples = buildSyntheticMedalGhost(this.spline, medals.gold);
      this.activeGhostLabel = `GOLD ${formatRaceTime(medals.gold)}`;
      this.activeGhostColor = '#F4B942';
      this.activeGhostTargetMs = medals.gold;
      this.ghostVisuals.material.uniforms.uColor.value.setHex(0xf4b942);
    } else {
      // Auto: pick next un-earned medal, or PB if faster than Gold!
      const pb = rec?.bestTimeMs ?? Infinity;
      if (pb <= medals.gold && rec && rec.ghost.length > 5) {
        this.activeGhostSamples = rec.ghost;
        this.activeGhostLabel = `PB ${formatRaceTime(pb)}`;
        this.activeGhostColor = '#38D6FF';
        this.activeGhostTargetMs = pb;
        this.ghostVisuals.material.uniforms.uColor.value.setHex(0x38d6ff);
      } else if (pb <= medals.silver) {
        this.activeGhostSamples = buildSyntheticMedalGhost(this.spline, medals.gold);
        this.activeGhostLabel = `GOLD ${formatRaceTime(medals.gold)}`;
        this.activeGhostColor = '#F4B942';
        this.activeGhostTargetMs = medals.gold;
        this.ghostVisuals.material.uniforms.uColor.value.setHex(0xf4b942);
      } else if (pb <= medals.bronze) {
        this.activeGhostSamples = buildSyntheticMedalGhost(this.spline, medals.silver);
        this.activeGhostLabel = `SILVER ${formatRaceTime(medals.silver)}`;
        this.activeGhostColor = '#D5DCE6';
        this.activeGhostTargetMs = medals.silver;
        this.ghostVisuals.material.uniforms.uColor.value.setHex(0xd5dce6);
      } else {
        this.activeGhostSamples = buildSyntheticMedalGhost(this.spline, medals.bronze);
        this.activeGhostLabel = `BRONZE ${formatRaceTime(medals.bronze)}`;
        this.activeGhostColor = '#E88F56';
        this.activeGhostTargetMs = medals.bronze;
        this.ghostVisuals.material.uniforms.uColor.value.setHex(0xe88f56);
      }
    }

    this.hud.configureTrack(this.spline, this.activeGhostLabel, this.activeGhostColor);
  }

  private applySettings(settings: SunriftSettings, saveNow: boolean): void {
    this.audio.applySettings(settings);
    this.hud.setScale(settings.hudScale);
    this.vfx.setDensity(QUALITY_PIXEL_CAPS[settings.quality].particles);
    this.applyOutlineToggle(settings.outlines);
    this.handleResize();
    if (this.spline) this.setupGhostForTrack();
    if (saveNow) persistSave(this.save);
  }

  private applyOutlineToggle(enabled: boolean): void {
    this.sharedUniforms.uOutlineScale.value = enabled ? 1.0 : 0.0;
    for (const m of this.glider.outlineMeshes) m.visible = enabled;
    if (this.world) {
      for (const m of this.world.outlineMeshes) m.visible = enabled;
    }
  }

  private handleResize(): void {
    const cssW = Math.max(320, window.innerWidth);
    const cssH = Math.max(240, window.innerHeight);
    this.currentScreenW = cssW;
    this.currentScreenH = cssH;

    // Pixel-budget DPR calculation from opengame-performance!
    const cap = QUALITY_PIXEL_CAPS[this.save.settings.quality];
    const budgetDpr = Math.sqrt(cap.maxPixels / (cssW * cssH));
    const dpr = Math.max(0.65, Math.min(window.devicePixelRatio || 1, cap.maxDpr, budgetDpr));
    this.currentPixelRatio = dpr;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(cssW, cssH, false);
    this.camera.aspect = cssW / cssH;
    this.camera.updateProjectionMatrix();
    this.sharedUniforms.uViewportHeight.value = cssH * dpr;
  }

  private async refreshLeaderboard(boardKey: string): Promise<void> {
    this.frontEnd.updateLeaderboard({ status: 'loading', entries: [], preview: false, message: null });
    const state = await ogBridge.fetchLeaderboard(boardKey, 8);
    this.frontEnd.updateLeaderboard(state);
  }

  private enterTitle(): void {
    this.phase = 'title';
    this.input.setRacing(false);
    this.hud.setVisible(false);
    this.hud.showCountdown(null);
    this.audio.setRacingMode(false);
    this.audio.setPaused(this.hostPaused);
    this.ghostVisuals.root.visible = false;
    this.sim.reset(this.spline, this.rigSpec);
    this.vfx.reset();
    this.trauma.reset();
    this.setSpeedLineOpacity(0);
    this.frontEnd.showScreen('title');
    this.syncStateContract();
  }

  private startRace(): void {
    if (!ogBridge.isHostMuted()) this.audio.unlock();
    this.phase = 'countdown';
    this.countdownStartMs = performance.now();
    this.lastCountdownStep = -1;
    this.accumulator = 0;

    this.sim.reset(this.spline, this.rigSpec);
    this.vfx.reset();
    this.trauma.reset();
    this.setupGhostForTrack();
    this.ghostVisuals.root.visible = this.activeGhostSamples.length > 0;

    // Snap camera immediately behind launch pad
    this.syncCameraBehindGlider(1, true);

    this.frontEnd.showScreen('none');
    this.hud.setVisible(true);
    this.hud.showCountdown('3');
    if (!this.save.onboardingSeen) {
      this.hud.showOnboarding(12000);
    } else {
      this.hud.hideOnboarding();
    }

    this.input.setRacing(true);
    this.audio.setPaused(this.hostPaused);
    this.audio.setRacingMode(true);
    this.audio.playCountdown(false);
    this.syncStateContract();

    ogBridge.track('race_start', {
      level: this.trackDef.id,
      mode: this.rigSpec.id,
      difficulty: this.trackDef.difficulty.toLowerCase(),
    });
  }

  private pauseGame(): void {
    if (this.phase !== 'racing' && this.phase !== 'countdown') return;
    this.phase = 'paused';
    this.input.setRacing(false);
    this.audio.setPaused(true);
    this.setSpeedLineOpacity(0);
    this.frontEnd.showScreen('pause');
    this.syncStateContract();
  }

  private resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.phase = 'racing';
    this.frontEnd.showScreen('none');
    this.input.setRacing(true);
    this.audio.setPaused(this.hostPaused);
    this.lastRafTime = performance.now();
    this.accumulator = 0;
    this.syncStateContract();
  }

  private async handleRunFinished(totalMs: number): Promise<void> {
    this.phase = 'results';
    this.input.setRacing(false);
    this.audio.setRacingMode(false);
    this.audio.playLapOrFinish(true);

    const prevRecord = this.save.records[this.trackDef.id];
    const previousBestMs = prevRecord ? prevRecord.bestTimeMs : null;
    const isNewBest = previousBestMs === null || totalMs < previousBestMs;
    const medal = getMedalForTime(this.trackDef, totalMs);

    if (isNewBest) {
      this.save.records[this.trackDef.id] = {
        bestTimeMs: Math.round(totalMs),
        bestLapMs: Math.round(this.sim.curr.bestLapMs),
        bestSlingshots: this.sim.curr.slingshotCount,
        rigId: this.rigSpec.id,
        ghost: this.sim.getRecordedGhost(),
      };
    }
    this.save.onboardingSeen = true;
    persistSave(this.save);
    this.frontEnd.updateSave(this.save);

    ogBridge.track('race_finish', {
      level: this.trackDef.id,
      mode: this.rigSpec.id,
      duration_ms: Math.round(totalMs),
      score: Math.round(totalMs),
      result: medal.toLowerCase(),
      fps: this.perf.snapshot.fps,
    });

    // Submit score to OpenGame leaderboard non-blockingly!
    const submitRes = await ogBridge.submitTrackTime(this.trackDef.boardKey, totalMs, {
      level: this.trackDef.id,
      character: this.rigSpec.id,
      combo: this.sim.curr.slingshotCount,
    });

    // Trigger declared achievements cleanly
    void this.tryAchievement('first_finish', 'Desert Crossing', 'Completed a SUNRIFT canyon time-attack run.');
    if (medal === 'GOLD' || medal === 'SOLAR') {
      void this.tryAchievement('gold_medal', 'Sunlit Gold', 'Earned a Gold or Solar medal on a circuit.');
    }
    if (TRACKS.every((t) => Boolean(this.save.records[t.id]))) {
      void this.tryAchievement('triple_crown', 'Canyon Legend', 'Finished timed runs on all three SUNRIFT circuits.');
    }

    const summary: RunResultSummary = {
      track: this.trackDef,
      rig: this.rigSpec,
      totalMs,
      bestLapMs: this.sim.curr.bestLapMs,
      slingshots: this.sim.curr.slingshotCount,
      ringsHit: this.sim.curr.ringsHit,
      isNewBest,
      previousBestMs,
      medal,
      leaderboardSubmitted: submitRes.ok,
      leaderboardPreview: submitRes.preview,
    };

    this.hud.setVisible(false);
    this.setSpeedLineOpacity(0);
    this.frontEnd.showScreen('results', { result: summary });
    this.syncStateContract();
  }

  private async tryAchievement(id: string, title: string, desc: string): Promise<void> {
    const alreadyLocal = this.save.unlockedAchievements.includes(id);
    if (!alreadyLocal) {
      this.save.unlockedAchievements.push(id);
      persistSave(this.save);
      this.frontEnd.showToast(title, desc);
    }
    await ogBridge.unlockAchievement(id);
  }

  // -------------------------------------------------------------------------
  // Main Frame Loop (wall clock for UI/countdown, fixed 120Hz for sim!)
  // -------------------------------------------------------------------------
  private loop(nowMs: number): void {
    this.rafId = window.requestAnimationFrame((t) => this.loop(t));

    const rawDt = Math.min(0.05, Math.max(0.0005, (nowMs - this.lastRafTime) / 1000));
    this.lastRafTime = nowMs;

    if (this.hostPaused || this.phase === 'paused') {
      return;
    }

    this.elapsedTotalSec += rawDt;
    this.sharedUniforms.uTime.value = this.elapsedTotalSec;

    const simStart = performance.now();

    if (this.phase === 'title') {
      this.placeGliderForTitle(this.elapsedTotalSec);
    } else if (this.phase === 'countdown') {
      this.updateCountdown(nowMs);
      this.accumulator += rawDt;
      while (this.accumulator >= FIXED_DT) {
        this.sim.step(FIXED_DT, this.input.poll(), false);
        this.accumulator -= FIXED_DT;
      }
      this.syncGliderAndCamera(rawDt, this.accumulator / FIXED_DT);
    } else if (this.phase === 'racing') {
      const inp = this.input.poll();
      this.accumulator += rawDt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 6) {
        this.sim.step(FIXED_DT, inp, true);
        this.accumulator -= FIXED_DT;
        steps++;
      }
      this.processSimEvents();
      this.syncGliderAndCamera(rawDt, this.accumulator / FIXED_DT);
      this.updateGhostVisual(this.sim.curr.elapsedMs);
      this.emitDynamicParticles(rawDt);

      this.audio.updateContinuous({
        speedNorm: this.sim.curr.speed / this.rigSpec.maxCruiseSpeed,
        altitude: this.sim.curr.altitude,
        isBoosting: this.sim.curr.isBoosting || this.sim.curr.slingshotTimer > 0,
        isWallRiding: this.sim.curr.isWallRiding !== 0,
        isDiving: this.sim.curr.isDiving,
      });
    } else if (this.phase === 'results') {
      // Sweeping victory orbit around glider crossing the finish canyon
      this.accumulator += rawDt;
      while (this.accumulator >= FIXED_DT) {
        this.sim.step(FIXED_DT, { thrust: 0, brake: 0, steer: 0, boost: false, dive: false }, true);
        this.accumulator -= FIXED_DT;
      }
      this.syncGliderAndCamera(rawDt, this.accumulator / FIXED_DT, true);
    }

    const simMs = performance.now() - simStart;

    // Keep sky dome centered on camera so horizon never clips
    this.skyMesh.position.copy(this.camera.position);

    const renderStart = performance.now();
    this.renderer.render(this.scene, this.camera);
    const renderMs = performance.now() - renderStart;

    const uiStart = performance.now();
    if (this.phase === 'racing' || this.phase === 'countdown') {
      const ghostDelta = this.computeLiveGhostDeltaMs();
      this.hud.update({
        nowMs,
        sim: this.sim.curr,
        totalLaps: this.trackDef.laps,
        totalTrackLength: this.spline.totalLength,
        ghostDeltaMs: ghostDelta,
        ghostS: this.activeGhostSamples.length > 0 ? this.ghostEval.s : null,
        showFps: this.save.settings.showFps,
        fps: this.perf.snapshot.fps,
      });
    }
    const uiMs = performance.now() - uiStart;

    this.perf.recordFrame(
      nowMs,
      simMs,
      renderMs,
      uiMs,
      this.renderer.info.render.calls,
      this.renderer.info.render.triangles,
      this.renderer.info.programs?.length ?? 0
    );

    this.syncStateContract();
  }

  private updateCountdown(nowMs: number): void {
    const elapsed = nowMs - this.countdownStartMs;
    const beatMs = 620;
    const step = Math.floor(elapsed / beatMs);

    if (step !== this.lastCountdownStep) {
      this.lastCountdownStep = step;
      if (step === 0) {
        this.hud.showCountdown('3');
      } else if (step === 1) {
        this.hud.showCountdown('2');
        this.audio.playCountdown(false);
      } else if (step === 2) {
        this.hud.showCountdown('1');
        this.audio.playCountdown(false);
      } else if (step >= 3) {
        this.phase = 'racing';
        this.hud.showCountdown('GO!');
        this.audio.playCountdown(true);
        // Launch punch if player already holding thrust!
        if (this.input.poll().thrust > 0.2) {
          this.sim.curr.speed = 42;
          this.sim.curr.slingshotFlash = 0.6;
        }
        window.setTimeout(() => {
          if (this.phase === 'racing') this.hud.showCountdown(null);
        }, 520);
      }
    }
  }

  private processSimEvents(): void {
    if (this.sim.events.length === 0) return;

    for (let i = 0; i < this.sim.events.length; i++) {
      const ev = this.sim.events[i];
      if (ev.kind === 'slingshot' && ev.tier) {
        this.audio.playSlingshot(ev.tier);
        this.trauma.add(ev.tier === 3 ? 0.62 : ev.tier === 2 ? 0.42 : 0.25);
        this.vfx.emitSlingshotBurst(
          this.sim.curr.worldPos,
          this.sim.curr.worldRight,
          this.sim.curr.worldUp,
          this.sim.curr.worldForward,
          ev.tier
        );
        const label =
          ev.tier === 3
            ? `SUPER SLINGSHOT! +${ev.speedBonusKmh} KM/H`
            : ev.tier === 2
              ? `SOLAR DROP! +${ev.speedBonusKmh} KM/H`
              : `GOOD DIVE! +${ev.speedBonusKmh} KM/H`;
        this.hud.showCallout(label, ev.tier === 3 ? 'vermilion' : 'gold', 1450);

        if (ev.tier === 3) {
          void this.tryAchievement(
            'super_slingshot',
            'Terminal Slingshot',
            'Converted a high-altitude Snap-Dive into a Super Slingshot burst.'
          );
        }
        ogBridge.track('slingshot_land', {
          level: this.trackDef.id,
          step: ev.tier,
          score: ev.speedBonusKmh ?? 0,
        });
      } else if (ev.kind === 'ring') {
        this.audio.playRingPass();
        this.trauma.add(0.18);
        this.vfx.emitRingBurst(this.sim.curr.worldPos, this.sim.curr.worldRight, this.sim.curr.worldUp);
        this.hud.showCallout('SLIPSTREAM RING +28% BOOST', 'cobalt', 1050);
      } else if (ev.kind === 'boost_pad') {
        this.audio.playBoostPad();
        this.trauma.add(0.16);
        this.hud.showCallout('BOOST STRIP', 'cobalt', 850);
      } else if (ev.kind === 'ramp_launch') {
        this.audio.playRampLaunch();
      } else if (ev.kind === 'wall_chain_achievement') {
        this.hud.showCallout('CANYON CARVER WALL-CHAIN!', 'gold', 1300);
        void this.tryAchievement(
          'wall_chain',
          'Canyon Carver',
          'Held a continuous banked wall-ride for over 2 seconds.'
        );
      } else if (ev.kind === 'lap' && ev.lap) {
        this.audio.playLapOrFinish(false);
        this.hud.showCallout(`FINAL LAP! (${formatRaceTime(ev.lapMs ?? 0)})`, 'vermilion', 1800);
        ogBridge.track('lap_complete', {
          level: this.trackDef.id,
          step: ev.lap - 1,
          duration_ms: Math.round(ev.lapMs ?? 0),
        });
      } else if (ev.kind === 'finish' && ev.totalMs) {
        void this.handleRunFinished(ev.totalMs);
      }
    }

    this.sim.events.length = 0;
  }

  private placeGliderForTitle(t: number): void {
    const c = this.sim.curr;
    const hoverY = 1.45 + Math.sin(t * 2.2) * 0.16;
    this.spline.sampleFrame(c.s, this._interpPos, this._interpFwd, this._interpRight, this._interpUp);
    this._interpPos.addScaledVector(this._interpUp, hoverY);

    // Build orthonormal glider basis where -Z is forward
    this._basisMat.makeBasis(
      this._interpRight,
      this._interpUp,
      this._interpFwd.clone().negate()
    );
    this.glider.root.position.copy(this._interpPos);
    this.glider.root.quaternion.setFromRotationMatrix(this._basisMat);
    this.glider.bodyGroup.rotation.set(Math.sin(t * 1.4) * 0.025, 0, Math.cos(t * 1.1) * 0.035);
    this.glider.updateAnimation({
      dt: 0.016,
      time: t,
      speedNorm: 0.35,
      steer: Math.sin(t * 0.8) * 0.15,
      boostCharge: 0.65,
      isBoosting: false,
      isDiving: false,
      isBraking: false,
      slingshotFlash: 0,
    });

    // Hero 3/4 desert showroom angle centered squarely in the open gap between left & right UI panels!
    const orbitAngle = Math.sin(t * 0.22) * 0.16 + 0.42;
    const dist = 10.8;
    const camRight = Math.sin(orbitAngle) * dist;
    const camBack = Math.cos(orbitAngle) * dist;
    this.camera.position
      .copy(this._interpPos)
      .addScaledVector(this._interpRight, camRight - 1.2)
      .addScaledVector(this._interpFwd, -camBack)
      .addScaledVector(this._interpUp, 3.35 + Math.sin(t * 0.4) * 0.18);
    this._targetLook
      .copy(this._interpPos)
      .addScaledVector(this._interpRight, -0.8)
      .addScaledVector(this._interpFwd, 2.2)
      .addScaledVector(this._interpUp, 0.75);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this._targetLook);
    this.camera.fov = 52;
    this.camera.updateProjectionMatrix();

    // Update contact shadow right on the start grid beneath the craft
    this.updateContactShadow(c.s, c.lateral, hoverY);
  }

  private syncGliderAndCamera(dt: number, alpha: number, orbitVictory = false): void {
    const p = this.sim.prev;
    const c = this.sim.curr;

    const sInterp = p.s + (c.s - p.s) * alpha;
    const uInterp = p.lateral + (c.lateral - p.lateral) * alpha;
    const hInterp = p.height + (c.height - p.height) * alpha;
    const rollInterp = p.roll + (c.roll - p.roll) * alpha;
    const pitchInterp = p.pitch + (c.pitch - p.pitch) * alpha;

    this.spline.sampleFrame(sInterp, this._interpPos, this._interpFwd, this._interpRight, this._interpUp);
    this._interpPos
      .addScaledVector(this._interpRight, uInterp)
      .addScaledVector(this._interpUp, hInterp);

    // Orient glider root to spline frame (-Z = forward, +X = right, +Y = up)
    const negFwd = this._targetLook.copy(this._interpFwd).negate();
    this._basisMat.makeBasis(this._interpRight, this._interpUp, negFwd);
    this._quat.setFromRotationMatrix(this._basisMat);
    this.glider.root.position.copy(this._interpPos);
    this.glider.root.quaternion.copy(this._quat);

    // Apply carve roll & launch/dive pitch on local bodyGroup
    this.glider.bodyGroup.rotation.set(pitchInterp, 0, rollInterp);

    const speedNorm = c.speed / this.rigSpec.maxCruiseSpeed;
    this.glider.updateAnimation({
      dt,
      time: this.elapsedTotalSec,
      speedNorm,
      steer: this.input.state.steer,
      boostCharge: c.boostCharge,
      isBoosting: c.isBoosting || c.slingshotTimer > 0,
      isDiving: c.isDiving,
      isBraking: this.input.state.brake > 0.1 && !c.airborne,
      slingshotFlash: c.slingshotFlash,
    });

    // Update world-space ribbon speed trails from exact wingtip transforms
    this.glider.root.updateMatrixWorld(true);
    this._tipL.copy(this.glider.wingtipLeftLocal).applyMatrix4(this.glider.bodyGroup.matrixWorld);
    this._tipR.copy(this.glider.wingtipRightLocal).applyMatrix4(this.glider.bodyGroup.matrixWorld);
    const trailW = 0.20 + Math.min(0.45, speedNorm * 0.22) + (c.isBoosting ? 0.18 : 0) + c.slingshotFlash * 0.28;
    const trailHot = Math.min(1, (c.isBoosting ? 0.55 : 0) + c.slingshotFlash);
    if (c.speed > 18) {
      this.vfx.update(dt, this._tipL, this._tipR, this._interpUp, trailW, trailHot);
    }

    // Ground contact shadow + peripheral speed lines above 460 km/h
    this.updateContactShadow(sInterp, uInterp, c.altitude);
    const kmh = c.speed * 3.6;
    const speedLineAlpha =
      this.save.settings.reducedMotion || this.phase !== 'racing' || kmh < 460
        ? 0
        : Math.min(0.85, (kmh - 460) / 160);
    this.setSpeedLineOpacity(speedLineAlpha);

    if (orbitVictory) {
      const ang = this.elapsedTotalSec * 0.65;
      this.camera.position
        .copy(this._interpPos)
        .addScaledVector(this._interpRight, Math.sin(ang) * 14)
        .addScaledVector(this._interpFwd, Math.cos(ang) * 14)
        .addScaledVector(this._interpUp, 4.5);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this._interpPos);
      return;
    }

    this.syncCameraBehindGlider(dt, false);
  }

  private syncCameraBehindGlider(dt: number, snap: boolean): void {
    const c = this.sim.curr;
    const reduced = this.save.settings.reducedMotion;
    const speedRatio = Math.max(0, Math.min(1.65, c.speed / this.rigSpec.maxCruiseSpeed));

    // Heroic third-person chase offset: pulls slightly wider & higher in air so Snap-Dive targets read clearly!
    const distBack = 9.4 + speedRatio * 2.1 + (c.airborne ? 2.2 : 0) + (c.isDiving ? 1.8 : 0);
    const liftUp = 3.55 + Math.min(3.4, c.altitude * 0.14) + (c.isDiving ? 1.6 : 0);

    this._targetCamPos
      .copy(this._interpPos)
      .addScaledVector(this._interpFwd, -distBack)
      .addScaledVector(this._interpUp, liftUp)
      .addScaledVector(this._interpRight, -this.input.state.steer * (reduced ? 0.35 : 1.1));

    this._targetLook
      .copy(this._interpPos)
      .addScaledVector(this._interpFwd, 28)
      .addScaledVector(this._interpUp, c.isDiving ? -2.8 : 1.6);

    if (snap) {
      this.camPos.copy(this._targetCamPos);
      this.camLook.copy(this._targetLook);
      this.camFov = 65;
      this.camBankRoll = 0;
    } else {
      const followRate = 11.5;
      this.camPos.x = damp(this.camPos.x, this._targetCamPos.x, followRate, dt);
      this.camPos.y = damp(this.camPos.y, this._targetCamPos.y, followRate, dt);
      this.camPos.z = damp(this.camPos.z, this._targetCamPos.z, followRate, dt);

      const lookRate = 15.0;
      this.camLook.x = damp(this.camLook.x, this._targetLook.x, lookRate, dt);
      this.camLook.y = damp(this.camLook.y, this._targetLook.y, lookRate, dt);
      this.camLook.z = damp(this.camLook.z, this._targetLook.z, lookRate, dt);
    }

    // Dynamic FOV widens smoothly with speed & slingshot (returns faster than it widens per opengame-game-feel!)
    const maxFovKick = reduced ? 6 : 22;
    const targetFov =
      64 +
      Math.min(maxFovKick, speedRatio * (reduced ? 3.5 : 10.5) + (c.isBoosting ? 5.5 : 0) + c.slingshotFlash * 7.5);
    const fovRate = targetFov > this.camFov ? 5.5 : 9.2;
    this.camFov = damp(this.camFov, targetFov, fovRate, dt);

    // Subtle banked camera horizon roll when riding vertical walls
    const targetBank = reduced ? 0 : c.roll * 0.32;
    this.camBankRoll = damp(this.camBankRoll, targetBank, 8.5, dt);

    const shake = this.trauma.update(dt, reduced);

    this.camera.position.copy(this.camPos);
    const tiltedUp = this._interpUp
      .clone()
      .multiplyScalar(Math.cos(this.camBankRoll + shake.roll))
      .addScaledVector(this._interpRight, Math.sin(this.camBankRoll + shake.roll))
      .normalize();
    this.camera.up.copy(tiltedUp);
    this.camera.lookAt(
      this.camLook.x + shake.yaw * 14,
      this.camLook.y + shake.pitch * 14,
      this.camLook.z
    );

    if (Math.abs(this.camera.fov - this.camFov) > 0.02) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateGhostVisual(elapsedMs: number): void {
    if (this.activeGhostSamples.length < 2) {
      this.ghostVisuals.root.visible = false;
      return;
    }
    const ok = evaluateGhostAtTime(this.activeGhostSamples, elapsedMs, this.ghostEval);
    if (!ok) {
      this.ghostVisuals.root.visible = false;
      return;
    }
    this.ghostVisuals.root.visible = true;
    this.spline.sampleFrame(
      this.ghostEval.s,
      this._ghostPos,
      this._ghostFwd,
      this._ghostRight,
      this._ghostUp
    );
    this._ghostPos
      .addScaledVector(this._ghostRight, this.ghostEval.u)
      .addScaledVector(this._ghostUp, this.ghostEval.h);

    this._basisMat.makeBasis(
      this._ghostRight,
      this._ghostUp,
      this._ghostFwd.clone().negate()
    );
    this.ghostVisuals.root.position.copy(this._ghostPos);
    this.ghostVisuals.root.quaternion.setFromRotationMatrix(this._basisMat);
    this.ghostVisuals.root.rotateZ(this.ghostEval.roll);
    this.ghostVisuals.root.rotateX(this.ghostEval.pitch);
  }

  private computeLiveGhostDeltaMs(): number | null {
    if (this.activeGhostSamples.length < 2 || this.activeGhostTargetMs <= 0) return null;
    const totalDist = this.spline.totalLength * this.trackDef.laps;
    const playerProgress = Math.max(0, Math.min(1, this.sim.curr.s / totalDist));
    const expectedTimeAtProgress = playerProgress * this.activeGhostTargetMs;
    return this.sim.curr.elapsedMs - expectedTimeAtProgress;
  }

  private emitDynamicParticles(dt: number): void {
    const c = this.sim.curr;
    if (c.speed < 28) return;

    this.wakeEmitAccum += dt;
    const interval = c.isWallRiding !== 0 ? 0.018 : c.altitude < 2.6 ? 0.028 : 0.06;
    if (this.wakeEmitAccum < interval) return;
    this.wakeEmitAccum = 0;

    if (c.isWallRiding !== 0) {
      // Bright amber-gold wall-ride carve sparks!
      const side = c.isWallRiding;
      this.vfx.emitParticle(
        c.worldPos.x + c.worldRight.x * side * 1.4,
        c.worldPos.y,
        c.worldPos.z + c.worldRight.z * side * 1.4,
        -c.worldForward.x * 16 + c.worldUp.x * (6 + Math.random() * 8) - c.worldRight.x * side * 8,
        -c.worldForward.y * 16 + c.worldUp.y * (6 + Math.random() * 8) - c.worldRight.y * side * 8,
        -c.worldForward.z * 16 + c.worldUp.z * (6 + Math.random() * 8) - c.worldRight.z * side * 8,
        0.55,
        0.4,
        0.28,
        -22,
        Math.random() > 0.35 ? 0xffe46b : 0xff7b2e
      );
    } else if (!c.airborne && c.altitude < 2.8) {
      // Twin sunlit desert sand-wake puffs behind hover skis
      const sandCol = this.trackDef.palette.sandLight;
      for (const side of [-1, 1]) {
        this.vfx.emitParticle(
          c.worldPos.x + c.worldRight.x * side * 1.15 - c.worldForward.x * 1.6,
          c.worldPos.y - 0.65,
          c.worldPos.z + c.worldRight.z * side * 1.15 - c.worldForward.z * 1.6,
          c.worldRight.x * side * 4.5 + c.worldUp.x * 3.5,
          c.worldRight.y * side * 4.5 + c.worldUp.y * 3.5,
          c.worldRight.z * side * 4.5 + c.worldUp.z * 3.5,
          0.65,
          1.9,
          0.36,
          -6,
          sandCol
        );
      }
    }
  }

  private updateContactShadow(s: number, lateral: number, altitude: number): void {
    const surf = this.spline.querySurface(s, lateral, this._shadowSurf);
    const shadow = this.glider.contactShadow;
    const vis = altitude < 36;
    shadow.visible = vis;
    if (!vis) return;

    shadow.position.copy(surf.worldPos).addScaledVector(surf.worldNormal, 0.14);
    shadow.quaternion.setFromUnitVectors(this._upAxis, surf.worldNormal);
    const altFrac = Math.max(0, Math.min(1, altitude / 28));
    const sx = 1.0 - altFrac * 0.45;
    const sz = 1.35 - altFrac * 0.5;
    shadow.scale.set(sx, 1, sz);
    const mat = shadow.material as THREE.MeshBasicMaterial;
    mat.opacity = Math.max(0.06, 0.42 * (1 - altFrac * 0.85));
  }

  private setSpeedLineOpacity(alpha: number): void {
    if (!this.speedLinesEl) return;
    const q = Math.round(alpha * 25) / 25;
    if (q !== this.lastSpeedLineOpacity) {
      this.lastSpeedLineOpacity = q;
      this.speedLinesEl.style.opacity = String(q);
    }
  }

  private syncStateContract(): void {
    const c = this.sim.curr;
    const p = this.perf.snapshot;
    this.debugState.buildId = BUILD_ID;
    this.debugState.phase = this.phase;
    this.debugState.trackId = this.trackDef.id;
    this.debugState.rigId = this.rigSpec.id;
    this.debugState.renderer = 'webgl2';
    this.debugState.tier = this.save.settings.quality;
    this.debugState.pixelRatio = Math.round(this.currentPixelRatio * 100) / 100;
    this.debugState.viewport = `${this.currentScreenW}x${this.currentScreenH}`;
    this.debugState.drawingBuffer = `${this.canvas.width}x${this.canvas.height}`;
    this.debugState.perf = p;
    this.debugState.player = {
      position: {
        x: Math.round(c.worldPos.x * 100) / 100,
        y: Math.round(c.worldPos.y * 100) / 100,
        z: Math.round(c.worldPos.z * 100) / 100,
      },
      s: Math.round(c.s * 100) / 100,
      lateral: Math.round(c.lateral * 100) / 100,
      altitude: Math.round(c.altitude * 100) / 100,
      speedKmh: Math.round(c.speed * 3.6),
      boostCharge: Math.round(c.boostCharge * 100),
      slingshotCount: c.slingshotCount,
      ringsHit: c.ringsHit,
      lap: c.lap,
      elapsedMs: Math.round(c.elapsedMs),
      mode: c.mode,
    };
  }

  dispose(): void {
    window.cancelAnimationFrame(this.rafId);
    this.input?.dispose();
    this.audio.dispose();
    this.world?.dispose();
    this.glider?.dispose();
    this.ghostVisuals?.dispose();
    this.vfx?.dispose();
    this.renderer?.dispose();
  }
}
