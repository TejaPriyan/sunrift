# SUNRIFT — Design & Performance Bar

Single source of truth for numeric targets, rendering budgets, gameplay feel, and OpenGame compliance.

## Core Identity
- **Title:** SUNRIFT
- **Genre:** `racing-sports` (3D Arcade Hover-Racer / Trick Time-Attack)
- **Hook:** Altitude-for-Speed Kinetic Slingshot — skim canyon surfaces and ride amber banked walls to charge Solar Boost, launch off ramps/aqueducts, and Snap-Dive (`S`/`Down`/`E`) in mid-air to convert height into explosive Slingshot bursts.
- **Look:** Cel-shaded desert-futurism (*Sable* meets *Wipeout*) — sunlit ochre mesas, stratified sandstone cliffs, cobalt skies, crisp two-band cel shading with lavender shadows and warm rim accents, selective dark-indigo ink outlines, ribbon speed-trails, and clean desert-slate HUD.

## Performance Budgets (Average Laptop Target)
| Metric | Target | Hard Ceiling |
| --- | --- | --- |
| Desktop FPS Floor (High tier, 1080p cap) | 60+ fps (aim 120) | 1% low >= 60 fps on native desktop |
| Frame-time p99 / p50 ratio | <= 1.4x | <= 1.5x after warm-up |
| Draw calls (busiest canyon view) | <= 45 | <= 65 |
| Triangles on screen | <= 85,000 | <= 150,000 |
| Shaders compiled after first shown frame | 0 | 0 (all prewarmed before `og.ready()`) |
| Per-frame heap allocations in sim/render | 0 objects | < 1 MB/s |
| Initial download (gzipped total) | <= 500 KiB | <= 50 MiB (OpenGame limit) |
| Time to playable (`og.ready()`) | <= 2.0 s | <= 10.0 s (OpenGame limit) |
| Peak JS heap | <= 180 MiB | <= 1.2 GiB (OpenGame limit) |

## Pixel Budget Tiers
- **Low:** 1280×720 device pixel cap, outlines optional, reduced particle density
- **Balanced:** 1600×900 device pixel cap, outlines on, full gameplay readability
- **High (Default):** 1920×1080 device pixel cap (`2,073,600` px), outlines on, full cel shading + trail ribbons
- **Ultra:** Native device pixel ratio (up to 2.0), outlines on, full density
- **Invariant:** No tier ever changes track geometry, sightlines, rings, ramps, or collision.

## Tracks (3 Handcrafted Closed 3D Spline Circuits, 2 Laps)
1. **Ochre Spine** (`ochre_spine`) — Flowing vermilion canyon, twin banked bowls, cathedral arch launch, massive slingshot finish straight.
2. **Cobalt Aqueduct** (`cobalt_aqueduct`) — High-altitude suspended stone viaducts, deep gorge jumps, elevated ring lines feeding tall Snap-Dives.
3. **Solar Caldera** (`solar_caldera`) — Volcanic crater rim, cascading stair-step launch drops, sweeping twin wall-ride tubes, high-speed mirror chicanes.

## Hover-Rigs (3 Tuned Vehicles, All Selectable)
1. **SOL-01 KESTREL** — Balanced ceramic white & vermilion; sharp dive conversion.
2. **SOL-04 SCIMITAR** — Ochre gold & cobalt; highest top speed & slingshot burst.
3. **SOL-07 ZEPHYR** — Desert teal & terracotta; quickest carve agility & wall-ride charge.

## Supported Viewports (Zero Overlap / Clipping)
- `1024×640`, `1366×768`, `1920×1080`, `2560×1440`, `3440×1440` + live resize without reload.
