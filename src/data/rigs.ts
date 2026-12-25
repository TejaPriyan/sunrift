export interface RigSpec {
  id: string;
  code: string;
  name: string;
  role: string;
  description: string;
  // Colors (hex)
  bodyColor: number;
  accentColor: number;
  trimColor: number;
  scarfColor: number;
  trailColor: number;
  // Display stats (0-100)
  statSpeed: number;
  statHandling: number;
  statSlingshot: number;
  // Physics tuning
  maxCruiseSpeed: number;     // m/s (1 m/s = 3.6 km/h)
  maxBoostSpeed: number;      // m/s
  maxSlingshotSpeed: number;  // m/s
  accel: number;              // m/s^2
  steerSpeed: number;         // lateral m/s^2 responsiveness
  airControl: number;         // air lateral control factor
  wallChargeRate: number;     // boost per second on wall-ride
  skimChargeRate: number;     // boost per second skimming low
  diveConversion: number;     // speed burst multiplier from altitude drop
}

export const RIGS: readonly RigSpec[] = [
  {
    id: 'kestrel',
    code: 'SOL-01',
    name: 'KESTREL',
    role: 'ALL-ROUNDER',
    description: 'Balanced twin-fork solar skiff with crisp dive recovery and predictable canyon carve.',
    bodyColor: 0xf6efe3,
    accentColor: 0xe85a2c,
    trimColor: 0x4b5875,
    scarfColor: 0xe85a2c,
    trailColor: 0xffa73b,
    statSpeed: 82,
    statHandling: 86,
    statSlingshot: 88,
    maxCruiseSpeed: 108,      // ~389 km/h
    maxBoostSpeed: 146,       // ~526 km/h
    maxSlingshotSpeed: 176,   // ~634 km/h
    accel: 64,
    steerSpeed: 64,
    airControl: 0.72,
    wallChargeRate: 0.34,
    skimChargeRate: 0.14,
    diveConversion: 1.0,
  },
  {
    id: 'scimitar',
    code: 'SOL-04',
    name: 'SCIMITAR',
    role: 'SLINGSHOT INTERCEPTOR',
    description: 'Extended capacitor prongs convert deep Snap-Dives into blistering straightaway velocity.',
    bodyColor: 0xf3ba43,
    accentColor: 0x2260b8,
    trimColor: 0x48405c,
    scarfColor: 0x2268c8,
    trailColor: 0x45d6ff,
    statSpeed: 96,
    statHandling: 72,
    statSlingshot: 98,
    maxCruiseSpeed: 114,      // ~410 km/h
    maxBoostSpeed: 154,       // ~554 km/h
    maxSlingshotSpeed: 188,   // ~677 km/h
    accel: 60,
    steerSpeed: 55,
    airControl: 0.60,
    wallChargeRate: 0.30,
    skimChargeRate: 0.13,
    diveConversion: 1.16,
  },
  {
    id: 'zephyr',
    code: 'SOL-07',
    name: 'ZEPHYR',
    role: 'WALL-RIDER AGILE',
    description: 'Featherweight desert carver tuned for tight aqueduct chicanes and rapid wall-ride charging.',
    bodyColor: 0x359c96,
    accentColor: 0xf27d3b,
    trimColor: 0x44526b,
    scarfColor: 0xf4c84c,
    trailColor: 0x5ff0c8,
    statSpeed: 78,
    statHandling: 96,
    statSlingshot: 84,
    maxCruiseSpeed: 105,      // ~378 km/h
    maxBoostSpeed: 144,       // ~518 km/h
    maxSlingshotSpeed: 172,   // ~619 km/h
    accel: 70,
    steerSpeed: 76,
    airControl: 0.88,
    wallChargeRate: 0.44,
    skimChargeRate: 0.19,
    diveConversion: 0.96,
  },
];

export function getRigById(id: string): RigSpec {
  return RIGS.find((r) => r.id === id) ?? RIGS[0];
}
