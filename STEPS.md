# AmeriDrive — What to Expect at Every Milestone (STEPS)

_Last updated: 2026-12-17. Companion to [MILESTONES.md](MILESTONES.md), [GAME_STATE.md](GAME_STATE.md), and [ARCHITECTURE.md](ARCHITECTURE.md)._

## Quality scale used in this document

Visual quality is rated **1–10**, where **1 = basic Three.js demo** and **10 = Forza Horizon**. These are honest targets, not promises of photorealism. "Desktop High" means a modern desktop GPU; "CB-Low" means the reference 4 GB Chromebook profile in [ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md).

**Key expectation:** AmeriDrive is a browser game with Chromebook support and procedural generation. A true 10/10 everywhere is not realistic. The intended ceiling is **roughly 8/10 in hero regions on Desktop High by M9**; the rest of the country is necessarily lower detail. See "Raising the ceiling" at the end.

## At a glance

| Phase   | Name                                                             | Status now (2026-12-17)                        | You can…                                                                                                                                | Visual target (Desktop High / CB-Low)                    |
| ------- | ---------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **M0**  | Architecture & toolchain                                         | **Complete & verified**                        | See the application boot, offline Austin sample pipeline, backend selection/diagnostics                                                 | n/a (app shell only, ~1/10)                              |
| **M1**  | Vehicle test track                                               | **Implemented; graphics overhaul in progress** | Drive an Ammo-physics vehicle on a Texas highway-style test corridor, chase/cockpit cameras, HUD, Austin minimap, cookie-saved location | **4–5 / 3–4**                                            |
| **M2**  | First playable Austin vertical slice                             | Not started                                    | Drive a 20–30 km Austin I-35 corridor (Round Rock→downtown→Buda), exits/frontage, fuel POI, 2D map/search/routing, streaming            | **4–5 / 3–4** (procedural; rises with art pipeline)      |
| **M3**  | Nationwide core / interstate backbone                            | Not started                                    | Route Austin→Dallas and coast-to-coast offline over the national core; low-zoom national map                                            | 3D world unchanged (~4–5); map UI quality                |
| **M4**  | Texas statewide core + cross-state corridors + scaled streaming  | Not started                                    | Drive Texas interstates statewide and cross into NM/LA/OK/AR; long-distance streaming                                                   | **4–6 / 3–5**                                            |
| **M5**  | Texas regional enrichment + full navigation/search               | Not started                                    | Full Texas pack, top metros detailed, address/POI search, complete Google-Maps-style offline nav                                        | **5–7 / 4–5** (higher with art pipeline)                 |
| **M6**  | Businesses, fuel & POI interaction                               | Not started                                    | Route into real fuel stops/lots, park, refuel, enter shops; searchable businesses                                                       | **6–7** in modeled POIs / 4–5                            |
| **M7**  | Detailed regions & modular travel centers                        | Not started                                    | Visit Buc-ee's-class travel centers (varied layouts, pumps, interiors), detailed metros                                                 | **6–8 / 5–6**                                            |
| **M8**  | Infotainment & local music                                       | Not started                                    | Dashboard touchscreen UI: nav, local music/playlists, media controls, vehicle info, settings, phone UI                                  | 3D unchanged; UI polish                                  |
| **M9**  | Full 50-state network + regional enrichment scale-out            | Not started                                    | Drive connected nationwide network, all 50 state packs, priority regions enriched                                                       | **Hero 8 / corridors 6–7 / nationwide 4–5 / CB-Low 5–6** |
| **M10** | Optional native companion investigation (Android Auto / CarPlay) | Not started                                    | Feasibility reports only; no in-game feature                                                                                            | No browser visual change                                 |

## Phase-by-phase detail

### M0 — Architecture & toolchain (COMPLETE & VERIFIED)

- **What you see:** an application boot with loading progress, backend/quality/dataset diagnostics, Ammo WASM probe, sample pipeline. No game yet; the original starter cube has been removed.
- **What works:** TypeScript/Vite/PlayCanvas 2.25 toolchain, Git + npm lockfile + CI, ADRs/erratum/traceability, deterministic Austin sample pipeline, same-origin data loading, WebGPU→WebGL2 selection, test suites (67 unit / browser tests exist today; M0 baseline was 50 unit + 5 E2E).
- **Do not expect:** driving, world, audio.

### M1 — Vehicle test track (IMPLEMENTED; GRAPHICS OVERHAUL IN PROGRESS)

- **What you see:** a playable Ammo `btRaycastVehicle` on a realistic Texas highway-style test corridor: 3-lane roadway, guardrails, guide-sign gantry, exit/overpass/roadside buildings (in the current graphics pass), larger 0.40 m wheels, chase/cockpit cameras, speed/gear HUD, Austin minimap and cookie-persisted last location.
- **What you can do:** accelerate, brake, reverse, steer, handbrake, collide, reset (`R`), toggle camera (`C`), drive with keyboard or gamepad; reload restores your last location; minimap shows Austin, TX.
- **Visual target:** **4–5/10 Desktop High, 3–4/10 CB-Low** after the graphics pass — coherent materials/lighting/composition but still procedural geometry, not photoreal.
- **Do not expect:** real Austin roads, exits that lead anywhere in the real road graph, streaming, navigation UI, traffic, or a Forza-like car model.

### M2 — First playable Austin vertical slice

- **What you see:** a 20–30 km continuous Austin I-35 slice (Round Rock → downtown → Buda), at least one interchange/ramp, frontage road, fuel stop lot, terrain, basic buildings/props, 2D map, search, routing/rerouting, byte-weighted loading.
- **What you can do:** drive the slice, exit to frontage/fuel POI, plan a route, follow turn guidance, reload offline after first cache.
- **Visual target:** **4–5/10** with procedural content; **5–6** if the recommended art pipeline lands first. Desktop 1080p 60 fps target; Chromebook ≥30 fps at low tier (720p internal).
- **Do not expect:** Texas statewide or nationwide driving, detailed city art, traffic, weather, audio.

### M3 — Nationwide core / interstate backbone

- **What you see:** no new 3D content; the national core graph (interstates + trunk/primary), places, exits, search base, and z0–8 overview map work.
- **What you can do:** compute and inspect long-distance routes (Austin→Dallas, coast-to-coast CONUS) offline without loading 3D chunks; search places/exits/interstates.
- **Visual target:** 3D remains at M2 level; map/overview UI should feel like a clean, functional navigation app (not Google branding/assets).
- **Do not expect:** detailed 3D roads for the whole country yet.

### M4 — Texas statewide core + cross-state corridors + scaled streaming

- **What you see:** drivable Texas interstates (I-10/20/30/35/45 etc.) and cross-state connectors into NM/LA/OK/AR, procedural terrain and road/streaming chunks, route-corridor prefetch, 30-minute soak stability.
- **What you can do:** multi-stop Texas routes (Houston→Dallas→Austin→San Antonio→El Paso) and cross into adjacent states without reloads or teleports.
- **Visual target:** **4–6/10 Desktop High, 3–5/10 CB-Low** — more world coverage, but statewide areas remain procedural/generated; cities not yet richly authored.
- **Do not expect:** detailed metro content, handcrafted interchanges, or final art everywhere.

### M5 — Texas regional enrichment + full navigation/search

- **What you see:** full Texas state pack: all drivable road classes, TIGER address interpolation, statewide POIs, z13/z15 world chunks in top metros (Austin, Houston, DFW, San Antonio, El Paso), land cover/vegetation, 2D map z9–14, complete offline Google-Maps-style navigation (labels, shields, alternatives, ETA, exits, rerouting).
- **What you can do:** search addresses/businesses/categories; navigate and reroute offline; drive detailed metros with better scenery.
- **Visual target:** **5–7/10 Desktop High, 4–5/10 CB-Low** in top metros; lower in rural areas. Navigation UI should be polished and genuinely usable.
- **Do not expect:** enterable businesses, full 50-state content, or AAA city density.

### M6 — Businesses, fuel & POI interaction

- **What you see:** real interactable roadside POIs: gas stations (buildings, canopy, pumps, price signs, convenience store/restroom areas, lighting), restaurants, hotels, grocery, repair, dealerships, parking garages, truck stops, rest areas; parking lots and driveways connected to roads.
- **What you can do:** route to a fuel stop, enter from the correct road, park, refuel with visible vehicle-state effect, enter selected businesses where modeled.
- **Visual target:** **6–7/10** on modeled POI sites; surrounding areas stay at regional level.
- **Do not expect:** every business in America enterable or real brand logos without licensing clearance (fictional/generic branding default).

### M7 — Detailed regions & modular travel centers

- **What you see:** at least two varied Buc-ee's-class travel-center layouts (pumps, canopy, signage, parking, food/merch areas, restrooms, interiors), plus detailed city/regional scenery kits.
- **What you can do:** visit and explore those travel centers; drive detailed metro districts.
- **Visual target:** **6–8/10 Desktop High in hero areas, 5–6/10 CB-Low** — the first milestone where hero locations can plausibly approach modern driving-game presentation (with an art/asset pipeline; procedural-only tops out lower).
- **Do not expect:** every metro at this level yet, or Forza Horizon density.

### M8 — Infotainment & local music

- **What you see:** a functional in-car interface: dashboard touchscreen/controller, navigation display, music player (user local audio, playlists, metadata, play/pause/skip/volume), media/vehicle/settings/phone panels, navigation-announcement audio ducking.
- **What you can do:** play your own local music while driving; manage playlists and volume; use the infotainment UI without blocking driving.
- **Visual target:** 3D unchanged from M7; UI polish and readability improve.
- **Do not expect:** bundled commercial music, unlicensed radio, or Android Auto/CarPlay inside the browser game.

### M9 — Full 50-state network + regional enrichment scale-out

- **What you see:** national core + per-state packs for all 50 states (Alaska/Hawaii as separate networks), automated incremental state import, priority regions enriched using the same pipeline.
- **What you can do:** drive long-distance routes between connected CONUS points (e.g., Seattle→Miami, Boston→San Diego), cross 10+ states, use navigation/search nationwide, install optional state packs offline.
- **Visual target at completion:**
    - Hero enriched regions, Desktop High: **~8/10**
    - Enriched state corridors/towns: **~6–7/10**
    - Nationwide LOD (non-enriched areas): **~4–5/10**
    - Chromebook CB-Low: **~5–6/10**
- **Do not expect:** uniform 10/10 across all 50 states, full-detail every city, or no loading/streaming at all. Alaska/Hawaii are not road-connected to CONUS; explicit transport/`DISCONNECTED` behavior applies.

### M10 — Optional native companion investigation (Android Auto / Apple CarPlay)

- **What you see in the browser game:** no change; the game's own infotainment remains complete and independent.
- **What it delivers:** separate native Android/iOS feasibility reports (eligible categories, entitlements, policy, IPC, cost). CarPlay does not support games; Android Auto's parked-only game support does not host an HTML5 canvas.
- **Do not expect:** Android Auto or CarPlay running inside PlayCanvas.

## Raising the ceiling (recommended addition)

The current M0–M10 plan is architecture/gameplay/data-led; its procedural art ceiling is roughly **5–6/10**. To make **8–9/10 in hero regions** realistic, add an explicit **Art & Rendering Pipeline milestone** (recommended after M2, before large-scale content):

1. GLB/PBR vehicle models (sculpted body, interior, wheels) and authored building/gas-station/overpass kits.
2. High-resolution PBR road/ground/building textures, decals, signage fonts, HDRI/procedural sky.
3. Renderer upgrade: PBR lighting, improved shadows/contact shadows, tonemapping, bloom, AA, SSAO, reflections, weather/time-of-day (with WebGL2 fallback).
4. Detailed LOD/HLOD pipeline and Desktop-High vs CB-Low quality presets measured on reference hardware.
5. Real Austin road/exit/signage content production integrated with M2 streaming.

Without that milestone, expect the lower end of every range above; with it, hero metros and travel centers can approach 8/10 while the nationwide LOD and Chromebook tiers remain intentionally lighter.
