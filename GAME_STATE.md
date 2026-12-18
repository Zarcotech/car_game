# AmeriDrive — Game State

_Last updated: 2026-12-17_

## Status

- **Stage:** **M0 — Architecture & Toolchain complete and verified (2026-12-17).** M1 has not started; awaiting product-owner go-ahead to begin M1.
- **Current milestone:** **M0 closed.** Next milestone is **M1 — Vehicle test track** (see [MILESTONES.md](MILESTONES.md)), not started.
- **M0 gate:** **Complete and verified on 2026-12-17**, including final independent QA on HEAD `df68819` (starter-cube removal + fresh preview + full suite). Product-owner direction on 2026-12-17 was to finish and verify M0. Carried-forward blockers (not M0 failures): physical CB-Low hardware calibration (M1/M2), full Texas/3DEP production-build spike, ODbL legal review, real WebGPU hardware exercise, hosted GitHub CI run, and enforcement/measurement of adaptive render scaling and frame pacing. Local environment: Linux, Node v24.22.2, npm 11.19.1, headless Chromium 160 via Playwright 1.66.0.
- **Supporting docs:** [ARCHITECTURE.md](ARCHITECTURE.md), [WORLD_DATA.md](WORLD_DATA.md), [MILESTONES.md](MILESTONES.md), [README.md](README.md), [ATTRIBUTION.md](ATTRIBUTION.md), [TODO.md](TODO.md), ADRs [0001](docs/adr/0001-playcanvas-authoritative.md)–[0005](docs/adr/0005-budgets-and-browser-baseline.md), [SPEC_ERRATUM.md](docs/SPEC_ERRATUM.md), [REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md).

## Platform, engine and technology

- **Product:** AmeriDrive — browser-native USA-wide open-world driving simulator. Austin, Texas is the initial vertical slice; the target is connected interstate driving across all 50 states.
- **Platform:** Browser-first 3D game (Chrome deployment; Chromebook and desktop GPU targets). Always tested over HTTP(S), never `file://`.
- **Engine:** PlayCanvas Engine **2.25.0** (exact pin, authoritative). **Three.js and Godot are not used.** The original brief's Godot wording is superseded by [ADR 0001](docs/adr/0001-playcanvas-authoritative.md) and [SPEC_ERRATUM.md](docs/SPEC_ERRATUM.md) (product-owner instruction, 2026-12-17).
- **Language/build:** TypeScript ~6.0.3, Vite ^8.3.8 (`base: './'`), npm 11.19.1 with committed `package-lock.json` (`bun.lock` removed).
- **Physics:** Ammo/Bullet via PlayCanvas, self-hosted payload `ammojs-typed@1.1.0` in `public/ammo/` ([ADR 0002](docs/adr/0002-ammo-physics.md)). M0 validates loading and engine physics-world installation only; no vehicle exists yet. Rapier is reconsidered only after a measured Ammo failure.
- **Graphics backend:** WebGPU requested first with WebGL2 fallback; WebGL2 is a required product baseline. Forced `?backend=` overrides, backend reporting, diagnostics and failure/Retry UI implemented ([ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md)).

## M0 verified results

All commands below were run in `/home/zidanharb/car-game` after the final M0 changes unless noted. No acceptance claim is made beyond this evidence.

| Check                       | Command                                   | Verified result                                                                                                                                                                                                                                                 |
| --------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Locked clean install        | `npm ci`                                  | **PASS** — completed from committed `package-lock.json` (392 packages added), 0 vulnerabilities.                                                                                                                                                                |
| Unit/contract tests         | `npm run test`                            | **PASS** — 8 files, **50/50 tests** (geodesy, tiles, floating origin, manifest, ADR1 chunk, sample pipeline, backend/quality, Ammo payload).                                                                                                                    |
| Lint                        | `npm run lint`                            | **PASS** — ESLint clean.                                                                                                                                                                                                                                        |
| Typecheck                   | `npm run typecheck`                       | **PASS** — `tsc --noEmit` clean (strict).                                                                                                                                                                                                                       |
| Formatting                  | `npm run fmt`                             | **PASS** — Prettier clean across repository (including docs, `.opencode`, CI YAML).                                                                                                                                                                             |
| Deterministic data artifact | `npm run data:verify`                     | **PASS** — rebuilt manifest + artifact match committed `public/data/v1/` byte-for-byte.                                                                                                                                                                         |
| Data build                  | `npm run data:build`                      | **PASS** — `austin-sample v1.0.0`: 7 nodes, 12 edges (8 motorway), 1 POI, 24 shape points; gzip chunk 516 bytes (1,136 bytes raw).                                                                                                                              |
| Production build            | `npm run build`                           | **PASS** — `dist/index.html` 2.81 kB, CSS 3.28 kB (1.28 kB gzip), JS 1,308.26 kB (346.21 kB gzip).                                                                                                                                                              |
| Aggregate check             | `npm run check`                           | **PASS** — fmt + lint + typecheck + test + data:verify + build.                                                                                                                                                                                                 |
| Browser E2E                 | `npm run test:e2e`                        | **PASS** — **5/5 Playwright Chromium tests**: auto boot/no cross-origin requests/no console errors/application-stage scene; forced WebGL2; invalid backend failure UI + Retry; forced WebGPU behavior; Ammo probe + PlayCanvas Ammo physics world installation. |
| Ammo payload                | Node VM test in `tests/unit/ammo.test.ts` | **PASS** — pinned SHA-256 hashes verified; WASM instantiates; `btRaycastVehicle`, `btDefaultVehicleRaycaster`, `btVehicleTuning`, `btScaledBvhTriangleMeshShape`, `btDiscreteDynamicsWorld` present.                                                            |
| Independent QA review       | `qa` subagent, read-only                  | **PASS with minor discrepancies fixed** — independently reproduced all checks and manual Playwright probes; confirmed no M1 gameplay code. Initial Git commit and stale traceability closeout line were fixed before sign-off.                                  |

### Independent QA review (2026-12-17)

The independent `qa` subagent re-ran fmt, lint, typecheck, 50 unit tests, build, 5 Playwright tests, `npm ci --dry-run`, Ammo hash checks and manual browser probes. It confirmed tests are meaningful and no M1 gameplay code leaked in. Fixed before sign-off: (D1) created the initial Git commit so the repository and push-triggered CI are versioned; (D2) removed the stale 14-vs-24 shape-point closeout line from traceability. Remaining disclosed items are the open blockers below: physical CB-Low hardware, real WebGPU hardware, full Texas/3DEP spike, ODbL legal review, hosted GitHub CI, adaptive render scaling/frame pacing, production-host `.gz` identity header, and the planned-not-implemented CSP header.

| Starter scene removal | `npm run build` + `npm run test:e2e` + fresh preview probe | **PASS** — rotating starter cube removed; fresh preview reaches `data-boot-state="ready"` with scene root `AmeriDriveStage`, `hasStarterCube: false`, and empty browser console/page error lists. |

### M0 deliverables verified

- **Specification conflict resolved:** [ADR 0001](docs/adr/0001-playcanvas-authoritative.md), [SPEC_ERRATUM.md](docs/SPEC_ERRATUM.md), [REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md); product-owner approval of PlayCanvas recorded 2026-12-17.
- **Architecture ADRs:** [ADR 0002](docs/adr/0002-ammo-physics.md) (Ammo), [ADR 0003](docs/adr/0003-coordinates-origin-tiles.md) (coordinates/origin/tiles/vertical datum), [ADR 0004](docs/adr/0004-data-contracts-streaming.md) (contracts/streaming boundary), [ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md) (CB-Low/Desktop-Ref profiles and budgets).
- **Graphics/boot:** `src/platform/graphics/*`, `src/ui/boot/BootScreen.ts`, `src/app/boot.ts`, `src/styles/app.css`, `index.html`, `public/favicon.svg`. Byte-weighted progress phases: `manifest` → `download` → `verify` → `decode` → `complete`. Error/Retry UI covers invalid overrides, device creation failure, data/hash failure and probe failure.
- **Ammo:** `public/ammo/ammo.wasm.js` (453,324 bytes; SHA-256 `8481c5250507d3f2c0cecff7cc55a34727f52f96590a2304556a43ca4cf4e0b3`) and `ammo.wasm.wasm` (750,028 bytes; SHA-256 `de36b300b25d244a79ae56ef0e7fee5efe2a3281f346a134945eef0b2fbaa5d8`), `src/physics/ammo/ammoLoader.ts`; `?probe=ammo` loads via PlayCanvas `WasmModule` from our own origin and verifies `AmmoPhysicsWorld`/dynamics world installation without gameplay.
- **GIS/engine contracts:** `src/geo/*` (WGS84 geodesy, ENU frame `+X` east / `+Y` up / `+Z` south, heading 0 = north clockwise, Web Mercator tile keys, 8,000 m floating-origin revision/rebase helper). `src/data/*` (manifest v1 validator, ADR1 binary container, sample graph schema v1 codec, same-origin HTTP/stream progress/hash/gzip source, byte-weighted sample dataset loader).
- **Offline-to-browser pipeline:** `tools/gis/fixtures/austin-sample.source.json` → `tools/gis/build-sample.ts` → committed `public/data/v1/{manifest.json,ATTRIBUTION.txt,packs/tx/austin-sample/sample-graph.adrg.gz}`; runtime loads it in the browser with size/SHA-256/gzip/decode validation. E2E confirmed zero cross-origin requests.
- **Repo/tooling:** Git repository initialized (`main`) with an initial M0 commit, `.gitignore`, `.prettierignore`, npm lockfile, `README.md`, CI `.github/workflows/ci.yml`, Vitest unit tests, Playwright browser tests, `TODO.md` task log.
- **Starter scene removed / real entry point:** `src/main.ts` → `src/app/boot.ts` now starts the AmeriDrive application stage in `src/rendering/scene/applicationScene.ts` (`AmeriDriveStage`: `MainCamera`, `SunLight`, `StageGround`, runway markers). `src/rendering/scene/smokeScene.ts` (the rotating starter cube) was deleted. PlayCanvas Inspector dev-only wiring remains intact.

### Environment facts from M0 verification

- Headless Chromium 160 exposes `navigator.gpu`, but WebGPU device creation falls back to WebGL2 in this environment. Auto mode therefore selected WebGL2; `?backend=webgl2` selected WebGL2; `?backend=webgpu` failed with the clear error “WebGPU was requested with ?backend=webgpu but the device fell back to WebGL 2” and showed the failure UI. **Real WebGPU hardware was not exercised.** Headless WebGL2 runs through SwiftShader, not Chromebook GPU hardware.
- Build output JS is 1,308.26 kB minified (346.21 kB gzip); the data sample is 516 bytes compressed.

### Corrections and findings recorded during M0

1. **High-latitude tile sizing (correction):** earlier planning said high-latitude tiles are “larger in Alaska.” Ground tile width is `2πR·cos(lat)/2^z`, so tiles cover **less** ground at high latitude and **more** tiles fit inside a meter-based streaming radius. Computed values: Austin (30.2672°N) z15 ≈ 1,056 m / z13 ≈ 4,225 m; Anchorage (61.2181°N) z15 ≈ 589 m / z13 ≈ 2,355 m; Fairbanks (64.8378°N) z15 ≈ 520 m / z13 ≈ 2,080 m; Utqiaġvik (71.2906°N) z15 ≈ 392 m / z13 ≈ 1,569 m. Docs/ADRs corrected; zone-metric chunks remain the fallback.
2. **Static `.gz` serving:** Vite/sirv added `Content-Encoding: gzip` for `.gz` paths, causing browsers to transparently decompress artifacts whose manifest pins compressed bytes. A Vite dev/preview plugin now serves our `.gz` data payloads as `Content-Encoding: identity`, `application/octet-stream`. **Production hosts/CDNs must do the same (or use a non-`.gz` payload extension) before shipping real packs.**
3. **Antimeridian tile behavior:** `+180°` longitude normalizes to `-180°` → tile `x = 0`; neighbor X wraps across ±180°.
4. **E2E shape count:** sample graph has 24 shape points (12 edges × 2 endpoints); tests updated accordingly.
5. **Budget enforcement scope:** M0 applies the DPR cap and selects/reports `renderScale`/`targetFps`, but adaptive internal render scaling and frame pacing are **not yet enforced**; they remain M1/M2 work.

### Starter scene diagnosis and fix (2026-12-17 follow-up)

- **Diagnosis:** preview was **not** serving stale output — `dist/index.html` and its hashed bundle matched the current build and the boot overlay/HUD were present. The rotating cube came from `src/app/boot.ts` calling `createSmokeScene(app)` in `src/rendering/scene/smokeScene.ts`, which created `Entity("cube")`, a `box` render component, and an `app.on("update")` rotation handler. That M0 smoke scene was the only 3D content in the build.
- **Fix:** deleted `smokeScene.ts`; added `src/rendering/scene/applicationScene.ts` (the real application bootstrap stage) and wired it into `boot.ts`. No starter-cube entity, no starter-cube box render component and no rotation update handler remain (the static stage intentionally uses box render primitives for the ground, edge lines and lane dashes). HUD now reads “AmeriDrive · Application bootstrap / Application ready”. Scene diagnostics report `rootName`, entity names and `hasStarterCube: false`.
- **Verification:** fresh `npm run build`, `npm run test:e2e` (5/5, including new scene assertions and empty browser console/page errors on auto boot), and a fresh `vite preview` browser probe at 1280×720: `data-boot-state="ready"`, `backend="webgl2"`, `scene.rootName="AmeriDriveStage"`, `scene.hasStarterCube=false`, `consoleErrors=[]`, `pageErrors=[]`. Screenshot confirmed the static runway stage and HUD with no cube. This follow-up added no gameplay or M1 work.

## M0 acceptance criteria assessment

| Criterion                                                                                                                           | Status                                                                     | Evidence / boundary                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform/physics/coordinate/data ADRs approved; reproducible locked install                                                         | **Met (local)**                                                            | ADRs 0001–0005 + erratum + traceability present; `npm ci` clean from committed lockfile. ADR 0001 approved by product-owner instruction; technical ADRs accepted for M0 baseline.                                                                       |
| Explicit WebGPU/WebGL2 selection, forced overrides, failure UI; build/typecheck/lint/format pass; test runner + CI exist            | **Met locally; real WebGPU hardware path unverified**                      | 5/5 Playwright tests, 50/50 unit tests, all checks pass. CI workflow present and locally equivalent checks pass; not yet executed on GitHub. Headless WebGPU fell back and correctly produced the failure UI under forced WebGPU.                       |
| Loading/error shell present and byte-weighted progress demonstrated                                                                 | **Met**                                                                    | Unit tests assert byte-weighted phases/fraction; E2E asserts progress events and completion; error UI tested with Retry.                                                                                                                                |
| One small Austin sample passes offline-to-browser pipeline with no external-origin runtime requests; manifest/hash validation works | **Met**                                                                    | `npm run data:verify`, pipeline unit tests (tamper/size/cross-origin rejection), E2E auto boot with zero cross-origin requests.                                                                                                                         |
| Reference hardware named and budgets (including frame/memory scope) ratified                                                        | **Met (profiles/budgets ratified); physical calibration carried to M1/M2** | Profiles `CB-Low` and `Desktop-Ref` and target budgets are documented in ADR 0005. Physical CB-Low hardware has not been acquired/measured; performance budgets remain targets, not measured results (QA recommends carrying this as an M1/M2 blocker). |

**M0 closeout:** **M0 is complete and verified** — implementation, documentation, starter-scene replacement and independent QA passed. The final closure documentation is committed after HEAD `df68819`. Physical reference-hardware calibration and the other carried-forward items remain explicitly disclosed blockers for M1/M2 and production data work, not measured results. **Next: M1 — Vehicle test track, pending product-owner go-ahead.**

## Working features

- M0 browser boot: byte-weighted loading of the synthetic Austin sample, WebGPU→WebGL2 selection with overrides/reporting, failure/Retry UI, diagnostics (`window.__AMERIDRIVE__`, `html[data-boot-state|data-backend|data-quality]`), optional `?probe=ammo` PlayCanvas/Ammo physics-world probe.
- AmeriDrive application bootstrap stage (`src/rendering/scene/applicationScene.ts`): PlayCanvas camera, directional light, static runway ground/markers; no starter cube, no animation loop; HUD shows backend, quality and dataset info; Inspector remains dev-only.
- **Not implemented (future milestones):** vehicle physics/controls, real road/terrain rendering, production GIS ingestion, world streaming/chunks, routing/search/map UI, POIs/businesses/interactions, traffic/weather/time, infotainment/audio, saves, mobile companion integrations. The sample graph is synthetic test data, not navigation data.

## Decisions on record

Authoritative details live in [ARCHITECTURE.md](ARCHITECTURE.md), [WORLD_DATA.md](WORLD_DATA.md), and ADRs 0001–0005. Summary:

1. PlayCanvas + TypeScript + Vite authoritative; Godot/Three.js excluded.
2. Ammo/Bullet via PlayCanvas behind a vehicle-simulation port; fixed 60 Hz physics + interpolation planned for M1; Rapier only after measured failure.
3. One canonical, versioned geographic dataset; offline preprocessing; runtime loads compact binaries from studio-controlled storage; no public tile/geocoding/OSM servers at runtime.
4. Coordinates: WGS84 storage (`int32` 1e-7°), runtime doubles, local ENU (`+X` east, `+Y` up, `+Z` south), floating origin rebased around 8 km with `originRevision` stale rejection; Web Mercator quadtree for addressing/map tiles only, never distances/physics; orthometric vertical datum declared per manifest.
5. Web Mercator quadtree tile key `(z << 38) | (x << 19) | y` via safe integer math (z 0–19); x wraps at antimeridian; high-lat tiles cover less ground.
6. Two-tier offline routing planned: national Core CH (motorway/trunk/primary) + local A* on z12 tiles; search in worker with national + per-state shards; hybrid DOM UI + Canvas2D map using `.admt` tiles.
7. Storage: immutable content-hashed chunks on own HTTP/CDN; Cache Storage for streamed chunks; OPFS for packs; IndexedDB for saves/settings.
8. Brands/trademarks: fictional names/logos and generic travel-center archetypes unless licensed; OSM-derived packs handled conservatively under ODbL (legal review pending).
9. Android Auto / Apple CarPlay are optional separate native companion investigations (M10), never running inside PlayCanvas.

## Known issues, risks and blockers

1. **Reference hardware not measured:** CB-Low profile (4 GB RAM, 2 physical/4 logical low-power cores, integrated GPU, 1080p) is a target, not an acquired device. Adaptive render scaling/frame pacing are not enforced yet. Blocks M1/M2 performance claims.
2. **Full production data spike not run:** synthetic Austin fixture is not evidence of full Texas/nationwide OSM/TIGER/3DEP build feasibility, timing, RAM or sizes. OSM ramp/exit/address quality remains unmeasured.
3. **ODbL legal review pending:** whether downloadable packs constitute a derivative database and the source-offer mechanism need legal review; no legal guarantee.
4. **WebGPU hardware unverified:** forced WebGPU correctly errors when headless Chromium falls back to WebGL2; no real WebGPU-capable hardware run yet. WebGL2 headless uses SwiftShader.
5. **Static host compression:** `.gz` payloads must be served with `Content-Encoding: identity` or renamed; only Vite dev/preview is configured so far.
6. **CI not yet run on GitHub:** workflow YAML is valid and local checks pass; hosted runner execution (including `playwright install --with-deps`) is pending.
7. **Known product constraints from planning:** Hawaii has no road link to CONUS; Alaska needs Canada or explicit ferry/transport; no fabricated links. OSM data quality/trademarks/ODbL remain as documented in [WORLD_DATA.md](WORLD_DATA.md).

## Performance

- **Not measured.** Budgets in [ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md) are provisional targets pending reference hardware: low-tier internal ~720p (renderScale 0.67 on 1080p) / 30 fps / p95 ≤ ~40 ms after warm-up; desktop 1080p 60 fps target; JS heap ≤ 512 MB low preset; steady-state process target ≤ 350 MB on 4 GB Chromebook (scope to define/measure); ≤ 256 MB engine-managed GPU resources; ~400 draw calls / ~500k triangles investigation limits; active decoded world data ≤ 256 MB; chunk 0.25–1 MB compressed (2 MB cap); initial Austin pack ≤ 250 MB (planning 25–60 MB); core app + spawn neighborhood ≤ 50 MB; default cache 1 GB.

## Next step

**Stop and await product-owner approval of M0.** Do not start M1 (vehicle test track) until M0 is approved. After approval, M1 begins with the Ammo `btRaycastVehicle` vehicle port, fixed-step physics, controls/cameras and a test track, per [MILESTONES.md](MILESTONES.md).
