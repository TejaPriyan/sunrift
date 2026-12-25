/**
 * Single typed schema for SUNRIFT settings and profile saves.
 * Stored under one fixed key ("sunrift_save_v1") so progress survives updates on OpenGame.
 */

export type QualityTier = 'low' | 'balanced' | 'high' | 'ultra';
export type GhostMode = 'auto' | 'pb' | 'gold' | 'off';
export type HudScale = 0.85 | 1 | 1.15;

export interface SunriftSettings {
  quality: QualityTier;
  outlines: boolean;
  reducedMotion: boolean;
  showFps: boolean;
  ghostMode: GhostMode;
  hudScale: HudScale;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  ambienceVolume: number;
}

export interface GhostSample {
  t: number; // elapsed ms
  s: number; // arc length meters
  u: number; // lateral offset meters
  h: number; // height above surface meters
  roll: number;
  pitch: number;
}

export interface TrackRecord {
  bestTimeMs: number;
  bestLapMs: number;
  bestSlingshots: number;
  rigId: string;
  ghost: GhostSample[];
}

export interface SunriftSave {
  version: number;
  settings: SunriftSettings;
  selectedTrackId: string;
  selectedRigId: string;
  onboardingSeen: boolean;
  records: Record<string, TrackRecord>;
  unlockedAchievements: string[];
}

export const SAVE_KEY = 'sunrift_save_v1';

export const DEFAULT_SETTINGS: SunriftSettings = Object.freeze({
  quality: 'high',
  outlines: true,
  reducedMotion:
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? true
      : false,
  showFps: false,
  ghostMode: 'auto',
  hudScale: 1,
  masterVolume: 0.85,
  musicVolume: 0.65,
  sfxVolume: 0.9,
  ambienceVolume: 0.7,
});

export const QUALITY_PIXEL_CAPS: Record<QualityTier, { maxPixels: number; maxDpr: number; particles: number; label: string }> = {
  low: { maxPixels: 1280 * 720, maxDpr: 1.0, particles: 0.45, label: 'LOW (720P)' },
  balanced: { maxPixels: 1600 * 900, maxDpr: 1.25, particles: 0.75, label: 'BALANCED (900P)' },
  high: { maxPixels: 1920 * 1080, maxDpr: 1.5, particles: 1.0, label: 'HIGH (1080P)' },
  ultra: { maxPixels: 3840 * 2160, maxDpr: 2.0, particles: 1.0, label: 'ULTRA (NATIVE)' },
};

function clamp01(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(1, v));
}

export function sanitizeSettings(raw: Partial<SunriftSettings> | undefined): SunriftSettings {
  const s = raw ?? {};
  const quality: QualityTier =
    s.quality === 'low' || s.quality === 'balanced' || s.quality === 'high' || s.quality === 'ultra'
      ? s.quality
      : DEFAULT_SETTINGS.quality;
  const ghostMode: GhostMode =
    s.ghostMode === 'auto' || s.ghostMode === 'pb' || s.ghostMode === 'gold' || s.ghostMode === 'off'
      ? s.ghostMode
      : DEFAULT_SETTINGS.ghostMode;
  const hudScale: HudScale =
    s.hudScale === 0.85 || s.hudScale === 1 || s.hudScale === 1.15
      ? s.hudScale
      : DEFAULT_SETTINGS.hudScale;

  return {
    quality,
    outlines: typeof s.outlines === 'boolean' ? s.outlines : DEFAULT_SETTINGS.outlines,
    reducedMotion: typeof s.reducedMotion === 'boolean' ? s.reducedMotion : DEFAULT_SETTINGS.reducedMotion,
    showFps: typeof s.showFps === 'boolean' ? s.showFps : DEFAULT_SETTINGS.showFps,
    ghostMode,
    hudScale,
    masterVolume: clamp01(s.masterVolume, DEFAULT_SETTINGS.masterVolume),
    musicVolume: clamp01(s.musicVolume, DEFAULT_SETTINGS.musicVolume),
    sfxVolume: clamp01(s.sfxVolume, DEFAULT_SETTINGS.sfxVolume),
    ambienceVolume: clamp01(s.ambienceVolume, DEFAULT_SETTINGS.ambienceVolume),
  };
}

export interface StorageStatus {
  available: boolean;
  save: SunriftSave;
}

export function loadSave(): StorageStatus {
  const fallback: SunriftSave = {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    selectedTrackId: 'ochre_spine',
    selectedRigId: 'kestrel',
    onboardingSeen: false,
    records: {},
    unlockedAchievements: [],
  };

  try {
    const testKey = '__sunrift_probe__';
    window.localStorage.setItem(testKey, '1');
    window.localStorage.removeItem(testKey);
  } catch {
    return { available: false, save: fallback };
  }

  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return { available: true, save: fallback };
    const parsed = JSON.parse(raw) as Partial<SunriftSave>;
    return {
      available: true,
      save: {
        version: 1,
        settings: sanitizeSettings(parsed.settings),
        selectedTrackId:
          typeof parsed.selectedTrackId === 'string' ? parsed.selectedTrackId : fallback.selectedTrackId,
        selectedRigId:
          typeof parsed.selectedRigId === 'string' ? parsed.selectedRigId : fallback.selectedRigId,
        onboardingSeen: Boolean(parsed.onboardingSeen),
        records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
        unlockedAchievements: Array.isArray(parsed.unlockedAchievements)
          ? parsed.unlockedAchievements.filter((x): x is string => typeof x === 'string')
          : [],
      },
    };
  } catch {
    return { available: true, save: fallback };
  }
}

export function persistSave(save: SunriftSave): boolean {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}
