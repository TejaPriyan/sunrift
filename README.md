# SUNRIFT · Cel-Shaded 3D Desert Hover-Racer

**Live Game:** [tejapriyan-sunrift.vercel.app](https://tejapriyan-sunrift.vercel.app/)

[![CI](https://github.com/TejaPriyan/sunrift/actions/workflows/ci.yml/badge.svg)](https://github.com/TejaPriyan/sunrift/actions/workflows/ci.yml)

A 120Hz fixed-timestep cel-shaded Three.js desert hover-racer built around the **Altitude-for-Speed Kinetic Slingshot** mechanic. Skim canyon floors, ride banked amber walls to build Solar Boost, launch off desert ramps, and Snap-Dive (`S` / `Down` / `E`) mid-air to turn altitude into explosive speed bursts.

## Highlights

- **3 Handcrafted 3D Spline Tracks**: Ochre Spine, Cobalt Aqueduct, and Solar Caldera.
- **3 Tuned Hover-Rigs**: SOL-01 Kestrel (balanced), SOL-04 Scimitar (top speed), and SOL-07 Zephyr (agile carving).
- **Custom Cel Shaders & Ink Outlines**: Two-band sunlit sandstone shading, ribbon speed trails, peripheral speed lines, and 720p–4K pixel budget quality tiers.
- **Ghost Time Trials & Local Saves**: Personal best and gold medal ghosts saved locally, plus procedural Web Audio engine.

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Thrust |
| `A` / `D` or `←` / `→` | Carve |
| `Space` | Solar Boost |
| `S` / `↓` / `E` (airborne) | Snap-Dive Kinetic Slingshot |
| `R` | Quick Restart |

## Run Locally

```bash
npm install
npm run dev
npm run build
```

## License

MIT © 2026 Teja Priyan
