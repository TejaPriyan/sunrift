export type WallType = 0 | 1 | 2; // 0 = open rim/parapet, 1 = amber wall-ride bowl, 2 = canyon cliff

export interface TrackNode {
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  bank: number; // radians, positive tilts right side up
  wallLeft: WallType;
  wallRight: WallType;
  isBridge?: boolean;
}

export interface RampDef {
  t: number;          // normalized spline coordinate [0, 1)
  length: number;     // meters along spline
  uCenter: number;    // lateral center meters
  uHalfWidth: number; // lateral half width meters
  height: number;     // peak ramp lip height meters
}

export interface BoostPadDef {
  t: number;
  length: number;
  uCenter: number;
  uHalfWidth: number;
}

export interface RingDef {
  t: number;
  u: number;          // lateral offset meters
  h: number;          // height above track surface meters
  radius: number;
}

export interface ArchDef {
  t: number;
  scale?: number;
  kind?: 'canyon' | 'solar' | 'aqueduct';
}

export interface TrackPalette {
  skyZenith: number;
  skyMid: number;
  skyHorizon: number;
  sunColor: number;
  sunDir: [number, number, number];
  fogColor: number;
  fogNear: number;
  fogFar: number;
  lightPaint: number;
  shadowPaint: number;
  sandLight: number;
  sandDark: number;
  cliffA: number;
  cliffB: number;
  cliffC: number;
  roadBase: number;
  roadStripe: number;
  wallRideBase: number;
  wallRideAccent: number;
  aqueductStone: number;
  accentCobalt: number;
  inkColor: number;
}

export interface TrackDefinition {
  id: string;
  boardKey: string;
  name: string;
  region: string;
  difficulty: 'FLOW' | 'TECHNICAL' | 'MASTER';
  tagline: string;
  laps: number;
  medalsMs: {
    bronze: number;
    silver: number;
    gold: number;
    solar: number;
  };
  palette: TrackPalette;
  nodes: TrackNode[];
  ramps: RampDef[];
  boostPads: BoostPadDef[];
  rings: RingDef[];
  arches: ArchDef[];
}

export const TRACKS: readonly TrackDefinition[] = [
  {
    id: 'ochre_spine',
    boardKey: 'ochre_spine_time',
    name: 'OCHRE SPINE',
    region: 'RED MESA CORRIDOR',
    difficulty: 'FLOW',
    tagline: 'Sunlit sandstone bowls, sweeping amber wall-rides, and a towering canyon plunge.',
    laps: 2,
    medalsMs: {
      bronze: 62000,
      silver: 53000,
      gold: 46500,
      solar: 42000,
    },
    palette: {
      skyZenith: 0x16418b,
      skyMid: 0x3b7fd0,
      skyHorizon: 0xf7cf9c,
      sunColor: 0xfff0c8,
      sunDir: [0.58, 0.56, -0.59],
      fogColor: 0xf1c28e,
      fogNear: 240,
      fogFar: 1380,
      lightPaint: 0xfff5e2,
      shadowPaint: 0x7c6a9e,
      sandLight: 0xeaa666,
      sandDark: 0xc97644,
      cliffA: 0xd46a3c,
      cliffB: 0xb25135,
      cliffC: 0xe38d52,
      roadBase: 0xdfd0b6,
      roadStripe: 0xe85a2c,
      wallRideBase: 0xe68432,
      wallRideAccent: 0xfad85c,
      aqueductStone: 0xeadac2,
      accentCobalt: 0x267be0,
      inkColor: 0x22172b,
    },
    // Closed sweeping desert canyon loop (~2650m perimeter)
    nodes: [
      { x: 0,    y: 36, z: 0,    halfWidth: 20, bank: 0.0,   wallLeft: 2, wallRight: 2 },
      { x: 0,    y: 34, z: -210, halfWidth: 20, bank: 0.04,  wallLeft: 2, wallRight: 1 },
      { x: 80,   y: 30, z: -410, halfWidth: 21, bank: 0.22,  wallLeft: 1, wallRight: 2 },
      { x: 260,  y: 44, z: -530, halfWidth: 19, bank: 0.14,  wallLeft: 1, wallRight: 0, isBridge: true },
      { x: 460,  y: 52, z: -470, halfWidth: 19, bank: -0.08, wallLeft: 0, wallRight: 0, isBridge: true },
      { x: 610,  y: 28, z: -310, halfWidth: 22, bank: -0.24, wallLeft: 2, wallRight: 1 },
      { x: 650,  y: 12, z: -90,  halfWidth: 22, bank: -0.26, wallLeft: 2, wallRight: 1 },
      { x: 560,  y: 16, z: 120,  halfWidth: 20, bank: -0.10, wallLeft: 1, wallRight: 2 },
      { x: 390,  y: 38, z: 250,  halfWidth: 19, bank: 0.18,  wallLeft: 1, wallRight: 2 },
      { x: 220,  y: 64, z: 360,  halfWidth: 19, bank: 0.12,  wallLeft: 0, wallRight: 0, isBridge: true },
      { x: 40,   y: 56, z: 380,  halfWidth: 21, bank: -0.16, wallLeft: 2, wallRight: 1 },
      { x: -110, y: 24, z: 240,  halfWidth: 22, bank: -0.18, wallLeft: 2, wallRight: 1 },
      { x: -70,  y: 32, z: 110,  halfWidth: 20, bank: -0.05, wallLeft: 2, wallRight: 2 },
    ],
    ramps: [
      { t: 0.19, length: 42, uCenter: 0,  uHalfWidth: 10, height: 6.5 },
      { t: 0.48, length: 40, uCenter: -2, uHalfWidth: 10, height: 6.2 },
      { t: 0.72, length: 46, uCenter: 0,  uHalfWidth: 11, height: 7.4 },
    ],
    boostPads: [
      { t: 0.05, length: 28, uCenter: 0,  uHalfWidth: 5.5 },
      { t: 0.34, length: 28, uCenter: 5,  uHalfWidth: 5.0 },
      { t: 0.61, length: 28, uCenter: -5, uHalfWidth: 5.0 },
      { t: 0.87, length: 34, uCenter: 0,  uHalfWidth: 6.0 },
    ],
    rings: [
      { t: 0.225, u: 0,  h: 17, radius: 9.5 },
      { t: 0.255, u: 2,  h: 21, radius: 9.5 },
      { t: 0.515, u: -2, h: 16, radius: 9.5 },
      { t: 0.755, u: 0,  h: 20, radius: 10.0 },
      { t: 0.790, u: 3,  h: 24, radius: 10.0 },
    ],
    arches: [
      { t: 0.00, scale: 1.2, kind: 'solar' },
      { t: 0.12, scale: 1.0, kind: 'canyon' },
      { t: 0.30, scale: 1.1, kind: 'aqueduct' },
      { t: 0.43, scale: 1.0, kind: 'solar' },
      { t: 0.65, scale: 1.15, kind: 'canyon' },
      { t: 0.84, scale: 1.1, kind: 'solar' },
    ],
  },
  {
    id: 'cobalt_aqueduct',
    boardKey: 'cobalt_aqueduct_time',
    name: 'COBALT AQUEDUCT',
    region: 'SUSPENDED VIADUCTS',
    difficulty: 'TECHNICAL',
    tagline: 'Towering stone viaducts over deep indigo chasms with sky-high ring chains.',
    laps: 2,
    medalsMs: {
      bronze: 72000,
      silver: 62000,
      gold: 54500,
      solar: 49000,
    },
    palette: {
      skyZenith: 0x0f2d6e,
      skyMid: 0x2665be,
      skyHorizon: 0xf4cfa8,
      sunColor: 0xfff5db,
      sunDir: [-0.52, 0.60, -0.60],
      fogColor: 0xd9c2b2,
      fogNear: 250,
      fogFar: 1460,
      lightPaint: 0xfff7ea,
      shadowPaint: 0x6272ad,
      sandLight: 0xe1b080,
      sandDark: 0xbc855d,
      cliffA: 0xb5755a,
      cliffB: 0x7f5b72,
      cliffC: 0xd59770,
      roadBase: 0xe6dfd3,
      roadStripe: 0x1f7be6,
      wallRideBase: 0xea8f3a,
      wallRideAccent: 0x57e2ff,
      aqueductStone: 0xf0e8db,
      accentCobalt: 0x1e88ff,
      inkColor: 0x191a30,
    },
    nodes: [
      { x: 0,    y: 72, z: 0,    halfWidth: 19, bank: 0.0,   wallLeft: 0, wallRight: 0, isBridge: true },
      { x: 0,    y: 78, z: -240, halfWidth: 18, bank: 0.06,  wallLeft: 0, wallRight: 0, isBridge: true },
      { x: 110,  y: 62, z: -470, halfWidth: 20, bank: 0.26,  wallLeft: 1, wallRight: 2 },
      { x: 330,  y: 34, z: -590, halfWidth: 21, bank: 0.20,  wallLeft: 1, wallRight: 2 },
      { x: 560,  y: 48, z: -520, halfWidth: 19, bank: -0.14, wallLeft: 0, wallRight: 0, isBridge: true },
      { x: 740,  y: 74, z: -340, halfWidth: 18, bank: -0.22, wallLeft: 0, wallRight: 1, isBridge: true },
      { x: 760,  y: 52, z: -90,  halfWidth: 20, bank: -0.26, wallLeft: 2, wallRight: 1 },
      { x: 600,  y: 22, z: 120,  halfWidth: 22, bank: 0.14,  wallLeft: 1, wallRight: 2 },
      { x: 430,  y: 38, z: 240,  halfWidth: 20, bank: 0.24,  wallLeft: 1, wallRight: 2 },
      { x: 300,  y: 68, z: 420,  halfWidth: 18, bank: 0.06,  wallLeft: 0, wallRight: 0, isBridge: true },
      { x: 90,   y: 88, z: 480,  halfWidth: 18, bank: -0.14, wallLeft: 0, wallRight: 0, isBridge: true },
      { x: -130, y: 66, z: 360,  halfWidth: 20, bank: -0.24, wallLeft: 2, wallRight: 1 },
      { x: -140, y: 46, z: 160,  halfWidth: 20, bank: -0.12, wallLeft: 2, wallRight: 1 },
    ],
    ramps: [
      { t: 0.09, length: 44, uCenter: 0,  uHalfWidth: 9.5, height: 7.2 },
      { t: 0.35, length: 42, uCenter: 3,  uHalfWidth: 9.5, height: 6.8 },
      { t: 0.62, length: 46, uCenter: -2, uHalfWidth: 10,  height: 7.5 },
      { t: 0.81, length: 44, uCenter: 0,  uHalfWidth: 10,  height: 7.8 },
    ],
    boostPads: [
      { t: 0.03, length: 28, uCenter: 0,  uHalfWidth: 5.5 },
      { t: 0.25, length: 28, uCenter: -5, uHalfWidth: 5.0 },
      { t: 0.50, length: 28, uCenter: 5,  uHalfWidth: 5.0 },
      { t: 0.72, length: 30, uCenter: 0,  uHalfWidth: 5.5 },
      { t: 0.93, length: 34, uCenter: 0,  uHalfWidth: 6.0 },
    ],
    rings: [
      { t: 0.125, u: 0,  h: 20, radius: 9.5 },
      { t: 0.155, u: 2,  h: 25, radius: 9.5 },
      { t: 0.385, u: 3,  h: 19, radius: 9.5 },
      { t: 0.655, u: -2, h: 21, radius: 9.5 },
      { t: 0.845, u: 0,  h: 23, radius: 10.0 },
      { t: 0.875, u: -3, h: 26, radius: 10.0 },
    ],
    arches: [
      { t: 0.00, scale: 1.25, kind: 'aqueduct' },
      { t: 0.18, scale: 1.05, kind: 'canyon' },
      { t: 0.31, scale: 1.1, kind: 'aqueduct' },
      { t: 0.47, scale: 1.15, kind: 'solar' },
      { t: 0.69, scale: 1.1, kind: 'aqueduct' },
      { t: 0.90, scale: 1.2, kind: 'solar' },
    ],
  },
  {
    id: 'solar_caldera',
    boardKey: 'solar_caldera_time',
    name: 'SOLAR CALDERA',
    region: 'MIRROR CRATER BASIN',
    difficulty: 'MASTER',
    tagline: 'Blazing sunset crater drops, chained twin wall-rides, and terminal-velocity plunges.',
    laps: 2,
    medalsMs: {
      bronze: 79000,
      silver: 68000,
      gold: 59000,
      solar: 53000,
    },
    palette: {
      skyZenith: 0x261d5c,
      skyMid: 0xa64257,
      skyHorizon: 0xffb35c,
      sunColor: 0xffe49e,
      sunDir: [0.68, 0.36, -0.63],
      fogColor: 0xec9262,
      fogNear: 230,
      fogFar: 1420,
      lightPaint: 0xffedd1,
      shadowPaint: 0x804f86,
      sandLight: 0xe07e4e,
      sandDark: 0xb14a3b,
      cliffA: 0xba483e,
      cliffB: 0x843548,
      cliffC: 0xda6642,
      roadBase: 0xddb7a1,
      roadStripe: 0xffc83b,
      wallRideBase: 0xf26d2f,
      wallRideAccent: 0xffe46b,
      aqueductStone: 0xe2c7b6,
      accentCobalt: 0x3ad6ff,
      inkColor: 0x1a0e22,
    },
    nodes: [
      { x: 0,    y: 84, z: 0,    halfWidth: 20, bank: 0.0,   wallLeft: 2, wallRight: 2 },
      { x: 0,    y: 78, z: -260, halfWidth: 20, bank: 0.14,  wallLeft: 1, wallRight: 2 },
      { x: 140,  y: 52, z: -500, halfWidth: 21, bank: 0.30,  wallLeft: 1, wallRight: 2 },
      { x: 390,  y: 26, z: -630, halfWidth: 21, bank: 0.24,  wallLeft: 1, wallRight: 1 },
      { x: 640,  y: 46, z: -560, halfWidth: 19, bank: -0.18, wallLeft: 0, wallRight: 1, isBridge: true },
      { x: 820,  y: 76, z: -360, halfWidth: 19, bank: -0.26, wallLeft: 1, wallRight: 1 },
      { x: 830,  y: 40, z: -90,  halfWidth: 21, bank: -0.30, wallLeft: 2, wallRight: 1 },
      { x: 670,  y: 14, z: 140,  halfWidth: 22, bank: -0.14, wallLeft: 2, wallRight: 1 },
      { x: 460,  y: 24, z: 260,  halfWidth: 20, bank: 0.24,  wallLeft: 1, wallRight: 2 },
      { x: 320,  y: 62, z: 450,  halfWidth: 19, bank: 0.16,  wallLeft: 0, wallRight: 0, isBridge: true },
      { x: 120,  y: 96, z: 540,  halfWidth: 18, bank: -0.08, wallLeft: 0, wallRight: 0, isBridge: true },
      { x: -120, y: 92, z: 430,  halfWidth: 20, bank: -0.22, wallLeft: 2, wallRight: 1 },
      { x: -190, y: 54, z: 210,  halfWidth: 22, bank: -0.26, wallLeft: 2, wallRight: 1 },
      { x: -80,  y: 72, z: 95,   halfWidth: 20, bank: -0.06, wallLeft: 2, wallRight: 2 },
    ],
    ramps: [
      { t: 0.08, length: 44, uCenter: 0,  uHalfWidth: 10, height: 7.4 },
      { t: 0.30, length: 44, uCenter: -2, uHalfWidth: 10, height: 7.6 },
      { t: 0.56, length: 42, uCenter: 2,  uHalfWidth: 10, height: 7.2 },
      { t: 0.77, length: 48, uCenter: 0,  uHalfWidth: 11, height: 8.5 },
    ],
    boostPads: [
      { t: 0.03, length: 30, uCenter: 0,  uHalfWidth: 6.0 },
      { t: 0.21, length: 28, uCenter: 5,  uHalfWidth: 5.5 },
      { t: 0.44, length: 28, uCenter: -5, uHalfWidth: 5.5 },
      { t: 0.67, length: 30, uCenter: 0,  uHalfWidth: 5.5 },
      { t: 0.90, length: 38, uCenter: 0,  uHalfWidth: 6.5 },
    ],
    rings: [
      { t: 0.115, u: 0,  h: 20, radius: 9.5 },
      { t: 0.335, u: -2, h: 22, radius: 9.5 },
      { t: 0.365, u: 0,  h: 26, radius: 9.5 },
      { t: 0.595, u: 2,  h: 20, radius: 9.5 },
      { t: 0.805, u: 0,  h: 24, radius: 10.5 },
      { t: 0.835, u: 3,  h: 29, radius: 10.5 },
    ],
    arches: [
      { t: 0.00, scale: 1.25, kind: 'solar' },
      { t: 0.16, scale: 1.1, kind: 'canyon' },
      { t: 0.28, scale: 1.15, kind: 'solar' },
      { t: 0.48, scale: 1.1, kind: 'aqueduct' },
      { t: 0.65, scale: 1.15, kind: 'canyon' },
      { t: 0.86, scale: 1.25, kind: 'solar' },
    ],
  },
];

export function getTrackById(id: string): TrackDefinition {
  return TRACKS.find((t) => t.id === id) ?? TRACKS[0];
}
