# AmeriDrive — Milestones & Acceptance Criteria

_Status: Unified M0–M10 plan. **M0 is complete and verified (2026-12-17). M1 (vehicle test track) is implemented and locally verified; independent QA and product-owner sign-off are pending.** Verified results and carried-forward blockers are in [GAME_STATE.md](GAME_STATE.md). M2–M10 remain planned and unchanged; M2 has not started. See [ARCHITECTURE.md](ARCHITECTURE.md), [WORLD_DATA.md](WORLD_DATA.md), and [REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md)._

## Principles

- Follow the specification's priority order, mapped from Godot wording to **PlayCanvas + TypeScript + Vite**: architecture → vehicle physics → playable local environment → nationwide geographic architecture → connected interstate network → world streaming → navigation/routing → gas stations/POIs → detailed cities/regions → interactive travel centers → infotainment/music → optional native companion integrations.
- **Austin is the first playable slice, not the product boundary.** Prove the slice end-to-end, then de-risk nationwide connectivity with the national core before state-by-state local enrichment.
- Each gate is measurable. A milestone is only "done" when its listed acceptance checks have actually been run; no feature is claimed from compilation alone.
- Every data/gameplay milestone carries the cross-cutting rules: zero runtime requests to non-self origins, no Three.js/Godot, no unlicensed music or branding, no dataset-version mixing, deterministic offline builds, attribution shipped.

## Cross-cutting baseline budgets (M0 targets; physical-hardware calibration open)

- **Low-tier target (architect, provisional):** 720p internal rendering, 30 fps target, p95 frame time ≤ ~40 ms after warm-up; no streaming/GPU-upload stall >100 ms during the acceptance drive; ~400 visible draw calls; ~500k visible triangles; ≤256 MB engine-managed GPU resources; ≤512 MB JS heap.
- **GIS gates:** 60 fps desktop / ≥30 fps Chromebook at 1080p (M2/M5); steady-state ≤350 MB on a 4 GB Chromebook test profile (M4); Core CH query ≤50 ms; warm reroute ≤150 ms, cold ≤500 ms (excluding tile fetch); cached chunk load ~50–300 ms.
- **Data gates:** typical streamed chunk 0.25–1 MB compressed (2 MB hard review threshold); active decoded world data ≤256 MB excluding GPU; core app + spawn-neighborhood ≤50 MB compressed; initial Austin pack ≤250 MB (planning estimate 25–60 MB); default persistent cache 1 GB user-adjustable.
- **M0 resolution:** [ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md) distinguishes 1080p display resolution from the low preset's ~720p internal target, and JS heap from the proposed ≤350 MB steady-state process metric. Physical CB-Low measurement and process-scope calibration remain open before M2.

## Unified milestone map

| Unified | Name                                                                   | Architect source             | GIS source                                               |
| ------- | ---------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------- |
| **M0**  | Architecture & toolchain (+ pipeline spike)                            | Architect M0                 | Pre-a/b spike + risk list                                |
| **M1**  | Vehicle test track                                                     | Architect M1                 | — (collision proxy consumer)                             |
| **M2**  | First playable Austin vertical slice                                   | Architect M2                 | GIS M0 (Austin slice)                                    |
| **M3**  | Nationwide core / interstate backbone                                  | Architect M3                 | National core recommendation (GIS §7 / M1/M3 foundation) |
| **M4**  | Texas statewide core, cross-state corridors & scaled streaming         | Architect M4                 | GIS M1 (Texas interconnected interstate core)            |
| **M5**  | Texas regional enrichment + full navigation/search                     | Architect M5                 | GIS M2 (Texas statewide + regional enrichment)           |
| **M6**  | Businesses, fuel & POI interaction                                     | Architect M6                 | GIS POI/access/brand contracts                           |
| **M7**  | Detailed regions & modular travel centers                              | Architect M7                 | GIS travel-center/POI archetypes                         |
| **M8**  | Infotainment & local music                                             | Architect M8                 | —                                                        |
| **M9**  | Full 50-state network & regional enrichment scale-out                  | Architect M3/M4 continuation | GIS M3                                                   |
| **M10** | Optional native companion investigation (Android Auto / Apple CarPlay) | Architect M9                 | —                                                        |

---

## M0 — Architecture & toolchain (complete and verified)

**Gate status:** **Complete and verified (2026-12-17).** Product-owner direction was to finish and verify M0; final independent QA passed on HEAD `df68819` after the starter-cube replacement. Evidence in [GAME_STATE.md](GAME_STATE.md): clean `npm ci`; 50/50 unit tests; 5/5 Playwright Chromium tests; passing fmt, lint, typecheck, data:verify, build and aggregate check; zero cross-origin runtime requests; empty browser console/page errors on fresh preview; self-hosted Ammo payload and PlayCanvas physics-world probe pass; starter rotating cube removed in favor of the `AmeriDriveStage` application bootstrap. Physical CB-Low reference hardware calibration (carried to M1/M2), the full Texas/3DEP production build spike, ODbL legal review, real WebGPU hardware exercise and hosted GitHub CI execution remain disclosed carried-forward blockers.

**Goal:** make the project reproducible, documented and testable; ratify cross-system contracts; prove one small offline-to-browser data path.

**Scope / deliverables**

- ADRs: [PlayCanvas authority](docs/adr/0001-playcanvas-authoritative.md) + [Godot erratum](docs/SPEC_ERRATUM.md) + [requirements traceability](docs/REQUIREMENTS_TRACEABILITY.md); [Ammo physics](docs/adr/0002-ammo-physics.md), [coordinates/floating origin/vertical datum/tiles](docs/adr/0003-coordinates-origin-tiles.md), [data contracts/streaming](docs/adr/0004-data-contracts-streaming.md), and [performance/memory/browser budgets](docs/adr/0005-budgets-and-browser-baseline.md); [branding/ODbL policy](ATTRIBUTION.md).
- Repo hygiene: Git, `.gitignore`, CI, one npm workflow with `package-lock.json`; pin PlayCanvas/Ammo versions; formatting, README/title/favicon/package metadata, and the separately owned `GAME_STATE.md` closeout.
- Graphics: explicit WebGPU request with WebGL2 fallback; forced-backend developer override; selected-backend reporting; graphics-device creation failure UI; adaptive quality foundation.
- Boot/loading shell with real byte-weighted progress and error/retry path.
- Test scaffolding: unit/browser test runners + CI; define CB-Low/Desktop-Ref profiles and ratify provisional budgets.
- Composition-root/system boundaries and application bootstrap stage replacing the starter cube; development-only Inspector wiring retained.
- GIS pipeline spike: build one small synthetic Austin sample through the offline-to-browser pipeline; compute high-latitude tile ground widths; record remaining full-Texas/3DEP measurement work.

**Implementation landed (2026-12-17)**

- PlayCanvas 2.25.0, TypeScript ~6.0.3, Vite ^8.3.8, npm lockfile workflow, Vitest/Playwright scaffolding, and CI workflows are present.
- `src/app/boot.ts` composes data loading, graphics selection, optional Ammo probing, error/Retry UI, diagnostics, and the application bootstrap stage (rotating starter cube removed).
- Backend/quality overrides and reporting are implemented. Low/medium/high presets are defined; `renderScale`/`targetFps` are currently reported preset metadata, not enforced adaptive resolution/frame pacing.
- The synthetic Austin builder and same-origin browser loader implement ADR1/manifest/sample-graph v1 validation and byte-weighted progress: 7 nodes, 12 edges, 8 motorway edges, 1 POI, 24 shape points.
- Exact-hash Ammo WASM artifacts and `?probe=ammo` are present; no vehicle implementation is claimed.
- Geographic math, 8,000 m origin-revision helper, safe packed tile keys, corrected high-latitude scaling, and the five ADRs/erratum/traceability/attribution documents are present.

**Verification results (2026-12-17)**

- `npm ci`, `npm run check` (fmt, lint, typecheck, 50 unit tests, data:verify, production build) and `npm run test:e2e` (5 Playwright Chromium tests) all pass; see [GAME_STATE.md](GAME_STATE.md) for commands and sizes.
- Browser E2E covers auto boot with zero cross-origin requests, forced WebGL 2, invalid-backend failure UI with Retry, forced WebGPU behavior (headless fell back to WebGL 2 and produced the clear failure UI), and the Ammo probe installing the PlayCanvas Ammo physics world.
- The 24-shape-point E2E expectation was reconciled; deterministic rebuild matches committed `public/data/v1/` byte-for-byte.

**Open blockers and closeout items**

1. **Closure:** M0 is complete and verified; the previous 14-vs-24 shape-point discrepancy and the starter-cube issue are resolved. M1 awaits product-owner go-ahead.
2. **Reference hardware:** CB-Low is a named target profile, but a physical 4 GB reference Chromebook has not been acquired or measured. This blocks M1/M2 calibration and all claims that frame/memory budgets pass. Effective render scaling/frame pacing also remains to be enforced and measured. Real WebGPU hardware was not exercised (headless WebGPU fell back to WebGL 2).
3. **Production data spike:** the full Texas/3DEP build wall-time/RAM/size spike has not been run. The small synthetic fixture is not evidence of nationwide build feasibility.
4. **Legal:** ODbL derivative-pack distribution, share-alike, attribution, and source-offer review remains incomplete.

**Acceptance criteria**

- Platform/physics/coordinate/data ADRs approved; reproducible locked install.
- Explicit WebGPU/WebGL2 selection with forced-backend QA overrides and failure UI; build, typecheck, lint and Prettier all pass; test runner + CI exist.
- Loading/error shell present and byte-weighted progress demonstrated.
- One small Austin sample passes the complete offline-to-browser data pipeline with no external-origin runtime requests; manifest/hash validation works.
- Reference hardware named and budgets (including frame/memory scope) ratified.
- **No product feature is claimed beyond these checks.**

The criteria above remain the gate checklist; implementation presence alone does not mark them passed. Hardware acquisition/calibration and the production-data/legal spikes carry into the explicitly documented M1/M2 risk path rather than being silently treated as completed M0 evidence.

---

## M1 — Vehicle test track (implemented; locally verified; QA/approval pending)

**Gate status:** **Implementation + local verification complete after product-owner follow-up (2026-12-17; commits `d8c551e`, `b34de22`, plus follow-up commit).** Evidence in [GAME_STATE.md](GAME_STATE.md): 67/67 unit tests (including the pure Ammo vehicle lab + cookie/geo tests), 10/10 Playwright Chromium tests on the real preview build (drive/brake/reverse/reset, steer, camera toggle, guardrail collision, mocked gamepad, Austin minimap + cookie reload restore, backend/error paths), no console/page errors, `fixedTimeStep=1/60`, `maxSubSteps=10`. Initial independent QA returned **conditional PASS**; its findings (contact-settle E2E flake, stale M0-only status wording, perf anecdote) were fixed. Follow-up: realistic highway corridor replacing arcade props, Austin minimap + cookie location; M1.5 graphics pass 2 adds 0.44 m wheels visibly protruding from a narrowed graphite crossover, procedural textures/materials/sky/lighting, right-hand exit + service area (gas station/price board), overpass, motel, warehouse, billboards, trees, extended corridor with lane clearance and visible end treatment (E2E 10/10 after pass). **Open blocker:** physical CB-Low Chromebook performance/frame-budget measurement remains unmeasured. Final follow-up QA and product-owner sign-off pending.

**Goal:** prove genuine vehicle physics, controls and cameras before building world content around them.

**Scope:** Ammo raycast vehicle behind the vehicle-simulation port; fixed 60 Hz physics + interpolation; input (keyboard + gamepad; touch later); chase and cockpit cameras; collision against a test track/collision proxies; reset; fuel/vehicle state skeleton.

**Acceptance criteria**

- Vehicle accelerates, brakes, reverses, steers, collides and resets; remains stable at ≥130 km/h.
- Behavior is consistent across 30/60/120 Hz rendering.
- Chase and cockpit cameras work; keyboard and gamepad input work.
- No per-frame WASM allocation leaks; manual Bullet object destruction verified.
- Physics stays within the agreed reference-Chromebook budget.

---

## M2 — First playable Austin vertical slice

**Goal:** a genuinely playable, offline-capable Austin slice exercising physics, streaming, origin rebasing, route-graph continuity, POI access and both graphics backends.

**Scope**

- Austin metro / Travis–Williamson area: I-35 (Round Rock → downtown → Buda corridor), US-183, SH-71, Loop 1 (MoPac), frontage roads, exits/ramps; drivable graph and terrain z15; 2D map, search, routing, rerouting and streaming; attribution shown.
- ~50 curated POIs with access links (including at least one fuel stop/lot that can be entered), graph validators; HUD, pause/reset, destination completion; actual byte-weighted loading progress, retry/error handling.
- Desktop WebGPU and forced WebGL2; WebGL2 on the reference Chromebook.

**Acceptance criteria**

- A 20–30 km continuous drive includes interstate driving, at least one interchange/ramp and frontage/local-road access; specifically drive Round Rock through downtown to Buda on I-35, exit to a frontage road and into a fuel POI lot.
- Drive crosses at least **four stream chunks** and at least **one floating-origin rebase** with no visible snap, missing collision or route discontinuity.
- Planner routes across the metro and highlights the route; turn guidance and rerouting work; destination completion works.
- Graph validator: **0 isolated motorway components**; **100% of motorway exits reachable from mainline** in the slice.
- Rendering: desktop 1080p 60 fps target; Chromebook ≥30 fps at 1080p (GIS gate) and low-tier provisional budget (720p internal / 30 fps / p95 ≤40 ms) ratified in M0.
- Cached local chunk load **< 1 s**; offline operation after first cache; **zero runtime requests to non-self origins**.
- Desktop WebGPU and forced WebGL2 pass; WebGL2 passes the Chromebook low-tier target.

---

## M3 — Nationwide core / interstate backbone

**Goal:** de-risk nationwide connectivity and schemas before expanding local detail. **Build this before state-by-state local enrichment.**

**Scope**

- National core build from pinned US/regional extracts: core graph over motorway/trunk/primary (Core CH) plus places, interstate/US-highway references, exits, search base, brands/categories, and z0–8 overview map; coverage report for all 50 states and DC.
- Offline topology tests (components, one-way restrictions, portals, invalid coordinates, seam continuity); golden routes (Austin–Dallas, coast-to-coast CONUS); explicit Alaska/Hawaii/Canada behavior (`DISCONNECTED` with UI explanation; internal AK/HI networks supported separately).
- No visual chunks required for this gate; routing/search/map data operate independently of 3D loading.

**Acceptance criteria**

- Reproducible pipeline emits a versioned coverage report for all 50 states and the specified interstate backbone.
- Topology tests cover components, one-way restrictions, portals, invalid coordinates and seam continuity.
- Golden routes including **Austin–Dallas** and a **coast-to-coast CONUS trip** succeed **without loading visual chunks**.
- Alaska/Hawaii travel behavior is explicitly implemented or documented; no false road routes across water/international gaps.
- Core CH query target **≤50 ms** (measured on desktop and reference Chromebook); national core pack planning target **~80–200 MB compressed** (≤200 MB gate).
- Incremental state imports do not require schema redesign; no runtime external-origin requests.

---

## M4 — Texas statewide core, cross-state corridors & scaled streaming

**Goal:** connect Texas interstates statewide and into neighboring states, and prove long-distance streaming and memory stability.

**Scope**

- Texas statewide core: I-10, I-20, I-30, I-35/35E/35W, I-37, I-40, I-44, I-45 and major US/state highways, ramps, exits, rest areas/truck stops, border connectors into NM, LA, OK, AR (built from national/regional extracts with border buffers).
- Highway soak and synthetic multi-state traversal tests; route-corridor prefetch; cache eviction/recovery; graph/render version mismatch guards; floating-origin integrity at speed.

**Acceptance criteria**

- Multi-stop route **Houston → Dallas → Austin → San Antonio → El Paso** succeeds with continuous edges and no gaps; cross-state routes into adjacent states compute correctly.
- **100 sampled OD pairs match reference A\***; turn restrictions and avoid options respected.
- Motorway ramp reachability **≥99.5%** (exceptions documented, not silently dropped).
- Core CH query **≤50 ms**; statewide search returns every incorporated place and interstate exit.
- Texas pack **≤400 MB compressed** (planning estimate 200–350 MB).
- Steady-state memory **≤350 MB** on a 4 GB Chromebook test profile (scope defined in M0).
- A live **30-minute highway soak** and a synthetic multi-state traversal complete without missing roads/collision, unbounded memory growth or origin corruption; the country is never loaded wholesale.
- Route-corridor prefetch, cache eviction/recovery and graph/render dataset version mismatch guards are verified.

---

## M5 — Texas regional enrichment + full navigation/search

**Goal:** full-detail Texas state pack and complete Google-Maps-style offline navigation/search.

**Scope / deliverables**

- Full Texas state pack: all drivable classes, TIGER address interpolation + OSM address points, POIs statewide (OSM + curated brands), z13/z15 world chunks for top metros (Austin, Houston, Dallas–Fort Worth, San Antonio, El Paso), 2D map z9–14, land cover/vegetation, parking/fuel layout hints, synthetic traffic profile, downloadable offline Texas pack.
- Navigation UI/features: interactive map pan/zoom, player position/heading, road labels, interstate shields, city/state labels, POI markers, route highlight, multiple route alternatives where available, distance/ETA, turn-by-turn instructions, upcoming exits/exit numbers, off-route detection + rerouting, destination selection, arrival.
- Search: cities, states, addresses, interstates, exits, gas stations, restaurants, hotels, stores, businesses; aliases/abbreviations.
- Workers remain responsive; stale results discarded; search/routing golden tests in CI.

**Acceptance criteria**

- Address search finds **≥95%** of sampled TIGER addresses; POI access snap **≥95%** validated.
- Cross-state navigation between Texas and adjacent states works; navigation operates offline against the actual in-game road graph.
- Full navigation checklist above works against offline data; worker stale results discarded.
- Chunk streaming holds **≥30 fps while driving 75 mph** with route prefetch (reference Chromebook profile).
- Offline mode after pack install makes **zero network calls**; all artifacts reproducible from the pinned manifest (hash match).
- Texas pack target ~200–350 MB compressed; budget gates from M0 maintained.

---

## M6 — Businesses, fuel & POI interaction

**Goal:** make POIs real, interactable world objects — not just map markers.

**Scope:** data-driven POI recipes (access-road linkage, parking and interaction points, modular layouts, shared meshes/materials); fuel stops with buildings, pumps, canopies, parking, road access, signs/prices, lighting, restrooms/convenience-store areas; restaurants, hotels, grocery, convenience, repair, dealerships, parking garages, truck stops, rest areas; searchable names, map locations, access roads and appropriate visual representations; extensible business categories without core architecture change.

**Acceptance criteria**

- A searchable fuel stop can be routed to, entered from the correct road, parked at, and used to refuel with a visible vehicle-state effect.
- POI recipes provide access-road linkage, parking and interaction points; every POI in the acceptance set is reachable via its access link.
- Repeated layouts share meshes/materials and remain within streaming budgets.
- Brand display uses fictional names/logos unless a license registry entry exists.
- Interaction actions (park, fuel, enter selected buildings, visit convenience store, use rest area, access repair) work where modeled.

---

## M7 — Detailed regions & modular travel centers

**Goal:** high-priority recognizable roadside destinations (Buc-ee's-class travel centers) and detailed city/regional content built additively.

**Scope:** at least two data-driven travel-center layouts with varied site plans (e.g., different pump-island counts, store footprints, car wash, food counters, EV canopy, pull-through lanes, parking fields), pumps, canopies, large roadside signs, lighting, parking, highway access, convenience-store interiors, food/merchandise areas, restrooms; detailed metros/regional scenery.

**Acceptance criteria**

- At least two data-driven travel-center layouts demonstrate pumps, canopy, parking, signage, lighting and an enterable interior where required; layouts are not identical.
- Branded presentation ships only with clearance; otherwise generic travel-center trade dress and fictional branding (no copied marks).
- Detailed content is additive and does not change road-graph contracts or break earlier validators/streaming budgets.

---

## M8 — Infotainment & local music

**Goal:** functional in-car experience.

**Scope:** dashboard touchscreen/controller with navigation, music player, media controls, volume, current-track info, playlist interface, vehicle info, settings, phone connectivity interface; local audio files supplied by user; playlists; album/artist metadata where available; radio-style stations only where legally licensed; navigation-announcement ducking; modular audio architecture for future streaming integrations.

**Acceptance criteria**

- User-selected local audio supports play/pause/skip/previous/volume/playlists and supported metadata; navigation ducking works.
- Denied audio/file access fails gracefully; game remains fully functional with music disabled.
- No unlicensed commercial music is bundled.
- Informational displays (navigation, media, vehicle info, settings) share the view-model/controller design in ARCHITECTURE.md §5.3.

---

## M9 — Full 50-state network & regional enrichment scale-out

**Goal:** complete nationwide coverage: all states at nationwide LOD, then regional enrichment using the same pipeline.

**Scope**

- National core (from M3) + per-state low-detail packs for all 50 states (including separate Alaska/Hawaii networks), national places/search/exits and z0–8 map; state imports in priority order; per-state enrichment waves (M5-style) using identical pipeline; automated state-import CLI documenting how new states are added.

**Acceptance criteria**

- Route between any two connected CONUS points (e.g., **Seattle → Miami**, **Boston → San Diego**) succeeds off the Core CH.
- **50/50 state packs** present in manifest and pass validation.
- Selected long routes cross **≥10 states** with **<5% deviation** from reference distance.
- Alaska/Hawaii return explicit no-road-route (`DISCONNECTED`) with UI explanation; no fabricated links.
- Incremental state rebuild touches only its directory + manifest; state import automated CLI documented and run on **two independent machines with identical hashes**.
- Per-state enrichment adheres to all streaming, memory, nav and size budgets; optional packs are never required all at once; total enriched data estimate ~8–20 GB handled as optional downloads.

---

## M10 — Optional native companion investigation (Android Auto / Apple CarPlay)

**Goal:** timeboxed, separate native feasibility only; never blocks the game.

**Scope / deliverables:** separate Android and iOS feasibility reports covering eligible app categories (Android for Cars media/navigation; parked-only game policy vs HTML5 canvas; CarPlay audio/navigation — CarPlay does not support games), required entitlements/approvals, driver-distraction policy, phone-to-game IPC/data requirements, and cost. The browser game must ship its own fully functional infotainment and have no dependency on these integrations.

**Acceptance criteria**

- Reports identify eligible categories, entitlements, policy constraints, IPC/data requirements and cost/effort.
- No native result is represented as running inside PlayCanvas.
- No earlier milestone depends on M10.
