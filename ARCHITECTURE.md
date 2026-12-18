# AmeriDrive — System Architecture

_Status: M0 architecture decisions are recorded in [ADR 0001](docs/adr/0001-playcanvas-authoritative.md)–[ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md), with the [specification erratum](docs/SPEC_ERRATUM.md) and [requirements traceability](docs/REQUIREMENTS_TRACEABILITY.md). **M0 is complete and verified; M1 vehicle test track (including realistic Texas highway corridor, 0.40 m tires, Austin minimap and cookie-persisted location) is implemented and locally verified (2026-12-17), pending final QA/product-owner sign-off.** Verified results and open blockers are recorded in [GAME_STATE.md](GAME_STATE.md). Production rendering, vehicle, GIS ingestion, navigation, and streaming sections below remain forward-looking unless explicitly identified as implemented M0 foundations. See [MILESTONES.md](MILESTONES.md)._

## 1. Authority, scope and the Godot conflict

- **PlayCanvas + TypeScript + Vite is authoritative.** [ADR 0001](docs/adr/0001-playcanvas-authoritative.md) records the Product Owner's 2026-12-17 approval. Three.js is forbidden; Godot is not used.
- **Spec conflict resolved formally:** the original brief's Godot references (including “fresh Godot architecture” and “Godot game”) are obsolete wording, not an alternative implementation path. The original remains preserved; [SPEC_ERRATUM.md](docs/SPEC_ERRATUM.md) supersedes those references and [REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md) maps features to M0–M10 or separate native work. Engine approval is not overall M0 sign-off.
- **Scope:** nationwide USA driving simulator. Austin, Texas is the initial vertical slice only. The architecture must scale to all 50 states without redesigning the engine.
- **Data-layer boundary:** all GIS/streaming/routing/search contracts and worker code are engine-agnostic pure TypeScript. PlayCanvas is isolated to the composition root and explicit graphics, physics, rendering/world, and UI adapters; it never leaks into geographic/data contracts.

## 2. Executive decisions

| #   | Decision                                                                                                                                                                              | Rationale / source                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | PlayCanvas is authoritative; reject Godot spec wording.                                                                                                                               | Architect review; repo rules.                                                                                                                                                                 |
| 2   | Retain `AppBase` + Vite; `main.ts` now delegates to the M0 composition root. No React, Redux, second renderer or monorepo.                                                            | Architect review.                                                                                                                                                                             |
| 3   | Use **Ammo** for the first playable vehicle, isolated behind a small vehicle-simulation port; reconsider Rapier only after a measured Ammo failure.                                   | PlayCanvas officially supports Ammo components and documents direct `btRaycastVehicle`; Rapier would require owning a custom integration (installed `PhysicsWorld` extension point is alpha). |
| 4   | One canonical, versioned geographic dataset; rendering, collision, routing, search, lanes and POI access derive from the same road graph.                                             | Architect review; GIS report.                                                                                                                                                                 |
| 5   | Nationwide preprocessing offline; runtime loads compact binary products from studio-controlled static storage; never query public map/tile/geocoding servers at runtime.              | Both reviews; user requirement.                                                                                                                                                               |
| 6   | First playable is an Austin vertical slice proving physics, streaming, origin rebases, graph continuity and both graphics backends.                                                   | Architect review.                                                                                                                                                                             |
| 7   | Build the nationwide core (highway backbone + places/exits/search + low-zoom map) early, before state-by-state local enrichment.                                                      | GIS recommendation; architect M3; spec priority to nationwide connectivity.                                                                                                                   |
| 8   | Request WebGPU first with WebGL2 fallback; WebGL2 is a required baseline, not just a startup fallback. Forced-backend overrides and backend reporting required.                       | Architect review.                                                                                                                                                                             |
| 9   | Hybrid UI: DOM overlay for HUD/menus/search/settings/map; Canvas2D vector map using our own tiles; no second WebGL context.                                                           | Architect review; GIS tile data.                                                                                                                                                              |
| 10  | Workers for routing, search, binary chunk decode and mesh generation; bounded queues, transferables, cancellation and dataset-version guards. Physics stays on main thread initially. | Both reviews.                                                                                                                                                                                 |
| 11  | Web Mercator quadtree is the canonical tile-addressing scheme; **never** used for routing distances or near-player physics. Local ENU meters are the simulation frame.                | Reconciled GIS tile scheme with architect coordinate constraints (see §7 and [WORLD_DATA.md](WORLD_DATA.md) §11).                                                                             |
| 12  | Android Auto / CarPlay are optional future native companions, not features running inside the browser game. Core game must be fully functional without them.                          | Architect review; spec.                                                                                                                                                                       |

## 3. Implemented M0 foundation (summary)

The following describes code/artifacts present on 2026-12-17, not completed gameplay or accepted performance:

- `src/main.ts` delegates to `src/app/boot.ts`; boot loads the sample, creates graphics, optionally probes Ammo, and starts the AmeriDrive application bootstrap stage (starter rotating cube removed) with development-only Inspector wiring retained.
- Graphics requests WebGPU then WebGL2 in auto mode, supports forced backend/quality overrides, verifies forced selection, reports diagnostics, and shows creation failures with Retry. Details: [ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md).
- The synthetic Austin sample builder/browser loader implements same-origin URLs, byte-weighted progress, size/SHA-256/gzip/ADR1/schema/graph validation, and attribution. Details: [ADR 0004](docs/adr/0004-data-contracts-streaming.md).
- `?probe=ammo` remains accepted for QA; Ammo now loads on every boot for the M1 vehicle test track, and Boot verifies the PlayCanvas physics/dynamics world and the installed Ammo `btRaycastVehicle`. Details: [ADR 0002](docs/adr/0002-ammo-physics.md).
- Pure TypeScript geo/origin/tile helpers and data contracts are present. Scene-wide rebase transactions, production streamers/workers, navigation, search, terrain, businesses, audio, and saves remain future work.
- Tooling uses PlayCanvas 2.25.0, TypeScript ~6.0.3, Vite ^8.3.8, npm/`package-lock.json`, Vitest, Playwright, and CI workflows. This architecture pass does not claim their verification results; see the M0 closeout blockers in [MILESTONES.md](MILESTONES.md).

## 4. Recommended source architecture

Create directories only when their first real module arrives. This is the architect's target tree, reconciled with the GIS report's engine-agnostic module mapping.

```text
src/
  main.ts                     Composition root only
  app/                        Boot, lifecycle, GameSession, feature states
  core/                       IDs, disposable ownership, clocks, shared math/types
  platform/
    graphics/                 Device selection, capabilities, quality presets
    storage/                  Cache Storage/OPFS, IndexedDB, quota and cache policy
  rendering/
    scene/                    Lighting, environment, shared materials
    chunks/                   PlayCanvas chunk views and GPU resource ownership
    lod/                      LOD/HLOD and visibility policy
  physics/
    ammo/                     Ammo loading and backend-specific isolation
    vehicle/                  Player vehicle simulation port
    collision/                Near-player static/dynamic collider activation
  gameplay/
    vehicle/                  Controls-facing vehicle controller, fuel, state
    interaction/              Fuel/park/enter/repair interactions
    traffic/                  Near-player traffic only
    environment/              Time, weather, speed-limit context
  input/                      Keyboard/gamepad/touch and input-focus routing
  camera/                     Chase, cockpit, map/focus transitions
  geo/                        Geographic positions, projections, origins, axis conversion (GIS GeoMath)
  world/
    streaming/                Chunk requests, priorities, cancellation, registry, workers
    spawning/                 Roads, terrain, POI and prop assembly (PlayCanvas adapter)
  navigation/
    routing/                  Route session, rerouting, guidance, map matching
    workers/                  Routing worker (Core CH + local A*)
  search/                     Address/place/category search facade + search worker
  data/
    contracts/                Versioned manifest/chunk/graph/POI schemas
    sources/                  HTTP, Cache Storage and OPFS implementations
  ui/
    hud/
    map/                      Canvas2D map renderer using .admt tiles
    infotainment/
    menus/
  audio/
    music/                    Local files and playlists
    buses/                    Music, engine, ambience, guidance and ducking
tools/gis/                    Offline ingestion/build/validation pipeline
public/data/                  Generated versioned development datasets (data/v1/...)
tests/                        Unit, worker, browser and streaming tests
docs/adr/                     Platform, physics, coordinates, data-format decisions
```

**Reconciliation with GIS module proposal:** the GIS report described `src/gis/core`, `src/gis/workers` and `src/gis/streaming`. To avoid two parallel trees, those map onto the architect boundaries as follows; the engine-agnostic rule is unchanged:

| GIS proposal                                              | Home in project tree                                                                   |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `src/gis/core` (`GeoMath`, schemas, interfaces)           | `src/geo/` and `src/data/contracts/`                                                   |
| `src/gis/streaming` (`ChunkStreamer`, cache, worker pool) | `src/world/streaming/` and `src/platform/storage/`                                     |
| `src/gis/workers`                                         | `src/world/streaming/` (decode/mesh workers), `src/navigation/workers/`, `src/search/` |
| `src/world` PlayCanvas adapter                            | `src/world/spawning/`, `src/rendering/chunks/`                                         |

**Rule:** PlayCanvas imports are limited to the composition root and explicit engine adapters in `src/platform/graphics/`, `src/physics/`, `src/rendering/`, `src/world/spawning/`, and `src/ui/` where needed. Workers plus `src/geo/`, `src/data/`, routing, search, and other shared domain modules must remain pure TypeScript and runnable in Node tests.

### Dependency direction and data flow

- `main.ts`/`app` compose systems; domain systems must not create their own PlayCanvas applications.
- `data` returns immutable descriptors and typed-array payloads; it must **not** return PlayCanvas entities.
- `world/streaming` owns chunk lifetimes and dispatches payload sections to rendering, physics and POI spawn adapters.
- `rendering` never queries GIS directly; physics never reads render meshes to reconstruct road semantics.
- `navigation` reads graph products directly, regardless of whether visual chunks are loaded.
- UI sends typed commands to gameplay/navigation and receives read-only snapshots; it must not mutate entities or worker data.
- Navigation guidance emits events consumed by audio ducking; audio does not control routing.
- Avoid a global untyped event bus; use explicit service contracts and narrow domain events.
- Each loaded chunk has one ownership record covering root entity, meshes, materials, textures, collision bodies, spawn instances, pending requests and shared-resource references. Destruction releases all of them.

## 5. Key engineering decisions

### 5.1 Physics: Ammo first

The exact M0 payload, hashes, probe behavior, native-ownership rule, and fallback condition are normative in [ADR 0002](docs/adr/0002-ammo-physics.md).

| Option                       | Assessment                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PlayCanvas Ammo — chosen** | Official component integration and documented vehicle tutorial. Bullet's raycast vehicle provides chassis dynamics, suspension, steering, braking and wheel raycasts. Lowest schedule risk.                                                                                                                                                           |
| **Rapier JS/WASM**           | Maintained, deterministic, has vehicle functionality, but no Rapier integration exists in the installed PlayCanvas package. The installed `PhysicsWorld` extension point is **alpha**; integrating it means owning shapes, bodies, joints, contacts, raycasts, synchronization and lifecycle. Standalone integration still duplicates component work. |
| **Custom kinematic vehicle** | Useful for simplified traffic, not the player; sacrifices genuine suspension/collision response and conflicts with the real-physics requirement.                                                                                                                                                                                                      |

Constraints:

- Direct `btRaycastVehicle` access touches native Bullet objects, bypasses stable component APIs and requires manual WASM object destruction. PlayCanvas 2.25.0 and the exact Ammo payload are pinned and self-hosted; M1 must verify port-owned `Ammo.destroy` cleanup.
- Isolate native access behind a small **vehicle-simulation port**, not a large generic physics abstraction.
- Use normal PlayCanvas collision/rigidbody components where sufficient. Register only required physics systems/handlers.
- Fixed 60 Hz physics with bounded substeps and render interpolation.
- Activate detailed static collision only near the player; use simple collision proxies, never nationwide render triangles.
- Collision data is engine-agnostic (terrain heightfield + road-ribbon/barrier/building proxies; see [WORLD_DATA.md](WORLD_DATA.md)). The GIS report's note that proxies are "Rapier-compatible" is non-binding; the M1 adapter converts the same proxies to Ammo shapes.
- Reconsider Rapier only after a measured Ammo failure (e.g., inability to hold stable highway behavior or exceeding the Chromebook budget).

### 5.2 Rendering

- Explicitly request **WebGPU first with WebGL2 fallback**; provide developer override to force either backend; log/report the selected backend; show a creation-failure UI.
- WebGL2 is a required product baseline. Avoid WebGPU-only compute or visual features without equivalent fallback behavior.
- Prefer built-in PlayCanvas materials initially; custom shaders require deliberate WebGPU/WebGL2 compatibility work.
- One primary directional sun; near-field, quality-scaled shadows; no unrestricted building/point-light shadows; baked lighting/emissive treatment for stations and night scenes.
- Shared materials, instancing, static batching, merged road geometry per chunk; near/mid/far LOD plus HLOD clusters for cities and businesses.
- Compressed textures; prewarm common material/shader variants.
- Never represent every road segment, pump, sign or building as an independent draw call.
- Adaptive resolution and measured quality tiers, not user-agent detection. M0 selects presets and applies the DPR cap, but only reports `renderScale`/`targetFps`; enforcement and calibration remain M1/M2 work.
- **Low-tier targets** ([ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md), not measured results): ~720p internal rendering on a 1080p display, 30 fps target, p95 frame time ≤40 ms after warm-up; no streaming/GPU-upload stall >100 ms during the acceptance drive; ~400 visible draw calls and ~500k visible triangles as investigation limits; ≤256 MB engine-managed GPU resources and ≤512 MB JS heap on the low preset.
- **Streaming vertex budgets** (GIS): z13 chunk ≤ 80k vertices, z15 chunk ≤ 150k vertices; terrain 65×65 or 129×129 grids at z13/z15; quantized `uint16` positions with chunk-anchor origins; `uint16` indices where possible.

### 5.3 UI and map

- **DOM overlay** for loading, menus, HUD, search, settings, accessible controls and the interactive map.
- Render the 2D map into a dedicated **Canvas2D** surface using our own `.admt` vector tiles (same data as navigation/POIs). Avoid a second WebGL context or second PlayCanvas application.
- For infotainment, share a controller/view-model between a DOM interaction view and the in-cabin presentation. Start with screen-space/cockpit-aligned presentation; add a low-frequency canvas texture on a physical dashboard mesh only if the visual requirement justifies it.
- Do not update DOM at physics frequency. Publish UI snapshots around 10 Hz plus event-driven updates for route/music changes.
- PlayCanvas world-space UI is acceptable for simple in-world buttons; rich address search, playlists and map interaction belong in DOM for speed and accessibility.

### 5.4 State and persistence

- `GameSession` is the authoritative session owner; vehicle, route, environment and music services own their state.
- Durable state in **IndexedDB** with schema versions and migrations: geographic player position and active region; vehicle/fuel/session state; settings and quality selection; destination/route identifiers and dataset version.
- Do not serialize the entity hierarchy or active chunk data.
- Re-route saved destinations after dataset changes rather than assuming graph IDs are stable across imports.
- Pause safely on visibility changes; unlock Web Audio through a user gesture.
- Authoritative position is geographic (double precision), never a transient local engine position.

### 5.5 Workers

- **Routing worker:** Core CH + local A*; hierarchical route calculation and rerouting.
- **Search worker:** prefix/address/POI search, reverse geocode.
- **World decode/mesh workers:** binary chunk decode, terrain normals and procedural mesh generation; 2–4 workers initially, capped from `hardwareConcurrency` (Chromebooks often limited; low-RAM profile clamps to `min(2, hardwareConcurrency - 1)`).
- Bounded queues, request IDs, dataset/format versions, route revisions and cancellation tokens. Discard stale route/chunk responses. A small capped pool is preferable to one worker per tile.
- Transfer `ArrayBuffer`s zero-copy. Do not depend on `SharedArrayBuffer` (requires COOP/COEP headers that static hosts may not provide).
- Physics stays on the main thread initially; moving it to a worker adds transform latency and complex origin/collider synchronization.

### 5.6 Storage, caching and download budgets

Use different storage for different jobs:

- **Immutable static binary chunks on studio-controlled HTTP/CDN storage** for normal streaming.
- Normal HTTP caching for content-hashed chunks; CDN Brotli with gzip fallback.
- **Cache Storage** for streamed immutable chunk/tile responses (per-data-version cache, LRU cap by quota, default **1 GB user-adjustable**). This is the GIS-first choice and remains planned beyond M0.
- **OPFS** for user-downloaded full state packs and generated buffers; LRU cleanup and quota handling.
- **IndexedDB** for saves, settings, pack registry and small mutable state.
- Do not duplicate every streamed chunk across HTTP cache, IndexedDB and OPFS.
- Handle `navigator.storage.estimate()`, persistence denial, quota exhaustion, eviction, and corrupt/incomplete downloads; fall back to streaming from the network if quota is low.
- Vite uses `base: './'`: resolve data/worker URLs via `import.meta.env.BASE_URL`/`document.baseURI`/`new URL(..., import.meta.url)`, never root-absolute `/data`.

**Engineering gates** (architect unless noted):

- Core application + spawn-neighborhood download: **≤ 50 MB compressed**.
- Complete initial Austin pack: **≤ 250 MB compressed**; GIS starter-slice planning estimate **25–60 MB**.
- Typical chunk: **0.25–1 MB compressed**, with a 2 MB hard review threshold.
- Active decoded world/chunk data: **≤ 256 MB**, excluding budgeted GPU resources.
- Default persistent regional cache: **1 GB**, user adjustable.
- JSON only for small manifests/config/attribution/brand registry; geometry, graph arrays, collision and indexes use versioned little-endian binary sections.
- Meaningful loading progress uses manifest byte sizes and separate download/decode/GPU-upload stages, not asset counts.

## 6. System/data flow overview

```text
Offline (tools/gis, Node/TS + Osmium + GDAL)
  OSM PBF / TIGER / 3DEP / NLCD / DOT data
        -> normalize, validate, route-graph build, search indexes, terrain, world chunks, map tiles
        -> data/v1/manifest.json + national core + per-state packs (static, content-hashed)

Runtime
  App/Session
    -> ChunkStreamer (main thread orchestration)
         -> fetch (own static host / Cache Storage / OPFS packs)
         -> decode + mesh worker(s)  (pure TS, transferable buffers)
         -> PlayCanvas world builder (rendering, physics proxies, POI props)
    -> Routing worker  (Core CH + local A* over z12 routing tiles)
    -> Search worker   (national + state shards)
    -> UI (DOM HUD/menus; Canvas2D map from .admt tiles)
    -> Audio (music/engine/guidance ducking)
```

## 7. Coordinates, origin and vertical datum (reconciled contract)

The normative M0 decision and implemented helper behavior are in [ADR 0003](docs/adr/0003-coordinates-origin-tiles.md); production schemas are in [WORLD_DATA.md](WORLD_DATA.md) §3–§4. Summary:

- **Authoritative storage:** EPSG:4326 WGS84; artifacts store `int32` degrees × 1e7 (`lonE7`/`latE7`, ≈1.11 cm latitude resolution); runtime/session arithmetic uses double-precision geodetic/ECEF.
- **Routing distances:** meters computed from geographic/source metric lengths, never raw Web Mercator distances.
- **Tile addressing:** Web Mercator quadtree `z/x/y`; packed key `z * 2^38 + x * 2^19 + y`, evaluated with safe-integer arithmetic (z 0..19; x/y 19 bits); string `z/x/y` for paths/hashing. X wraps across the antimeridian and +180° longitude maps to x=0. Used for map, world, terrain and routing tile addressing only; latitude is limited to Web Mercator's ±85.0511°.
- **Engine frame:** per-chunk local ENU meters, right-handed Y-up: `+X` east, `+Y` up, `+Z` south (north = `-Z`). Heading 0 = north, clockwise.
- **Floating origin:** the implemented default threshold is **8,000 m**. Rebase increments `originRevision`; subtract `shiftLocal` from old-frame local positions and reject stale revisions. M2 must apply this in one fixed-simulation transaction covering vehicle controller/bodies, static near-player bodies, chunk roots, camera, and relevant history. Saves use geographic position; the M0 helper alone does not move the scene.
- **Vertical datum:** 3DEP elevations are orthometric (not WGS84 ellipsoid height). The dataset manifest declares vertical datum/geoid handling per dataset; never mix orthometric and ellipsoidal heights silently. M0 helpers do not perform geoid conversion. Road decks/bridges/tunnels override raw DEM in the road profile.
- **High-latitude correction:** ground width is `2πR·cos(lat)/2^z`, so high-latitude tiles cover **less** ground and **more** tiles fit inside a meter-based streaming radius. z15 is ≈1,056 m in Austin versus ≈589 m in Anchorage, ≈520 m in Fairbanks, and ≈392 m in Utqiaġvik; corresponding z13 widths are ≈4,225/2,355/2,080/1,569 m. Streaming radii remain metric, per-tile ground scale is used, and zone-projected metric chunks remain the fallback if measured tile-count/content variance is unacceptable.

## 8. Versioned chunk and streaming contract

[ADR 0004](docs/adr/0004-data-contracts-streaming.md) records the implemented ADR1/manifest/sample path and the boundary between that M0 foundation and the production streamer described below.

A chunk request key uniquely contains:

- dataset version (`data/v1/...`)
- tile ID (`z/x/y`) and zone/region (state pack/core)
- representation/LOD
- payload/schema version

Manifest entries include geographic/projected bounds, tile anchor, compressed/uncompressed sizes, content hash, dependencies/shared-resource hashes, license/provenance identifiers, and available sections (render, collision, road graph refs, lanes, POIs, search, far/HLOD).

Streaming lifecycle: `request(key, priority, cancellation) → fetch → worker decode → main-thread stage/upload → ready/failed → dispose`.

Required behavior (both reviews):

- Explicit fetching, decoding, uploading, ready, failed, disposed states; retries and error reporting.
- Cancellation (`AbortController`/request tokens) and stale-response rejection by data version + origin revision.
- Priority from distance, velocity/heading, and route corridor; prefetch cone/lookahead at highway speed.
- Hysteresis: load at radius R, unload at ~1.5R, to avoid boundary thrashing; keep one-ring neighbors.
- Separate radii for far rendering, near rendering, collision and interiors (architect); starting values from GIS: near z15 radius ~1.5–2 km + 300–600 m forward cone / 6–10 s lookahead + next 1–2 z13 chunks along route; local z13 radius ~4–6 km; regional z10–11 ~30–50 km.
- Parent-LOD fallback until child ready; never blank holes.
- Bounded main-thread work per frame (chunk integration budget ~2–4 ms; no synchronous parsing); worker decode; zero-copy transfer.
- Atomic data versions: graph, CH, search, chunks and manifest must never mix versions.

## 9. Navigation, search and POI boundaries

Detailed GIS design in [WORLD_DATA.md](WORLD_DATA.md). Architectural contract:

- `RoutingService`, `SearchService`, `PoiService`, `MapTileService`, `TerrainService`, `RoadQuery`, `TrafficService`, `AttributionService` are engine-agnostic interfaces implemented by workers/data layer.
- Navigation operates on the graph independently of 3D chunk residency.
- Guidance events drive UI and audio ducking.
- POIs are data-driven world objects: access link, parking/fuel layout hints and interaction points come from data; world builder instantiates modular assets.
- Map attribution (`© OpenStreetMap contributors`, ODbL 1.0; TIGER; USGS 3DEP; MRLC NLCD) is available to UI via `AttributionService` and shown on the map/credits.

## 10. Platform limitations: Android Auto / Apple CarPlay

Neither platform can host the in-browser PlayCanvas game as an in-engine feature.

- **Android Auto:** Android for Cars includes native parked-only games under platform/version and policy restrictions; this does not make an HTML5 canvas an Android Auto integration. Media/navigation companions require eligible native app categories and driver-distraction compliance.
- **Apple CarPlay:** Apple explicitly does not support games on CarPlay. Audio/navigation companion categories require native iOS implementation and Apple-approved entitlements.

Policy: separate, timeboxed native feasibility projects (M10). The browser game must have no dependency on them and must ship its own fully functional simulated infotainment (navigation, music, media controls, vehicle info, settings, phone interface).

## 11. Major risks and mitigations

| Risk                                | Mitigation                                                                                                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec conflict (Godot vs PlayCanvas) | Resolved by ADR 0001 + erratum + traceability matrix + Product Owner engine approval; overall M0 verification remains separate.                                 |
| Nationwide scope / build scale      | Nationwide core built once up front; state packs incremental; per-state Geofabrik extracts; parallel state builds; discard raws; spike TX build time/RAM first. |
| Chromebook performance              | Measured quality tiers, adaptive resolution, instancing/batching, worker budgets, small cache caps, low-RAM worker limit; real-device testing.                  |
| Physics integration risk            | Ammo via official docs with isolated native port; fixed 60 Hz; fallback to Rapier only on measured failure.                                                     |
| Chromebook storage/memory           | Optional state packs, streaming chunks, default 1 GB user-adjustable cache (lower caps may be configured), on-demand core CH/local graph loading.               |
| OSM quality (ramps/exits/addresses) | Validators, confidence flags, state DOT/TIGER supplements, curated overrides; report exceptions rather than silently dropping.                                  |
| ODbL/share-alike & trademarks       | Separate OSM-derived files, ODbL licensing of packs, attribution, source-offer path, legal review; fictional branding by default.                               |
| Testability                         | Input replays cannot assume bit-identical physics/GPU output; use topology invariants, tolerances, memory/perf checks, real-device tests.                       |
| Alaska/Hawaii/Canada                | Separate components; `DISCONNECTED` with UI explanation or explicit game-layer ferry/transport; no fictitious roads.                                            |

## 12. M0 implementation and closeout

1. Engine authority, Ammo, coordinates/tiles/datum, data contracts, and browser/data budgets are documented in ADR 0001–0005; the Godot erratum, traceability matrix, attribution policy, and README are present.
2. The composition root, backend/quality selection and reporting, boot/error/progress UI, exact-hash Ammo probe, geo/data helpers, deterministic synthetic sample, unit/browser test scaffolding, and CI are implemented. Inspector remains development-only.
3. **Local verification completed (2026-12-17):** clean `npm ci`; `npm run check` (fmt, lint, typecheck, 50/50 unit tests, data:verify, production build); `npm run test:e2e` (5/5 Playwright Chromium tests including auto boot/no cross-origin requests, forced WebGL2, invalid-backend failure UI, forced WebGPU behavior, and Ammo probe installing the PlayCanvas Ammo physics world). The 24-shape-point E2E expectation is reconciled. Results are recorded in [GAME_STATE.md](GAME_STATE.md).
4. **Hardware calibration remains open:** acquire the physical CB-Low Chromebook, enforce/measure effective render scaling and frame pacing, and define process-memory scope before M2 acceptance. Real WebGPU hardware was not exercised (headless Chromium fell back to WebGL2 and forced WebGPU correctly errored); CI has not yet run on GitHub.
5. **Production-data/legal spikes remain open:** full Texas/3DEP wall-time/RAM/size measurement and ODbL downloadable-pack review are not satisfied by the synthetic sample or attribution policy.
6. **M0 is complete and verified**; **M1 is implemented and locally verified (QA/approval pending)** in [GAME_STATE.md](GAME_STATE.md); carried-forward blockers are disclosed there; M2 has not started.

## 13. Decisions remaining after the M0 ADRs

- **M0 ratified:** PlayCanvas authority; Ammo payload/probe and vehicle-port boundary; WGS84/local ENU/origin/tile/vertical-datum contracts; ADR1/manifest/sample schema; display-vs-internal-resolution and memory-target scopes (ADR 0001–0005).
- **M1 vehicle design:** concrete vehicle-simulation-port API, native ownership inventory, fixed-step integration, and measured Ammo fallback criteria.
- **High-latitude operations:** measured Alaska tile counts, memory, and prefetch behavior will confirm Web Mercator addressing or trigger zone-metric chunk fallback.
- **Production schemas:** full world/terrain/map/search/CH payloads and worker/streaming lifecycle must extend—not be inferred from—the M0 sample graph.
- **Routing memory:** ratify the Core CH vertex set (motorway/trunk/primary) and on-device memory budget after the national/Texas spike.
- **Legal:** branding policy is accepted, but ODbL data-pack licensing and source-offer implementation still require legal review.
- **Performance:** physical CB-Low/Desktop-Ref measurements must calibrate all provisional frame, memory, pack-size, and streaming targets before their milestone gates.
