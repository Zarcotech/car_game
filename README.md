# AmeriDrive

AmeriDrive is a browser-native 3D open-world driving simulator targeting the United States. Austin, Texas is the first development vertical slice; the product goal is a connected interstate network across all 50 states with offline geographic data, navigation, streaming, POIs, businesses, and in-car infotainment.

The project uses **PlayCanvas 2.25.0**, TypeScript, and Vite. The original brief's Godot wording is superseded by the approved [specification erratum](docs/SPEC_ERRATUM.md) and [ADR 0001](docs/adr/0001-playcanvas-authoritative.md).

## Status

**M2 — Austin I-35 vertical slice — initial implementation landed locally (2026-12-18).** M0/M1 complete & verified (M1 track still available at `?world=track`). Default world is now a 47 km Austin I-35 corridor slice (Round Rock→downtown→Buda) with streamed chunks, floating-origin rebase, offline A* routing/search, interactive Austin map overlay (M), nav HUD, minimap, and a curated corridor dataset (explicitly not OSM; real data pipeline pending). Verified results and open blockers are recorded in [GAME_STATE.md](GAME_STATE.md): 67/67 unit tests, 10/10 Playwright browser tests, passing fmt/lint/typecheck/data:verify/build, and zero cross-origin runtime requests. Physical reference-Chromebook measurement remains open.

M1 includes:

- Ammo `btRaycastVehicle` port behind a vehicle-simulation boundary, fixed 60 Hz physics / max 10 substeps, reset, collision counting and auto-reset.
- Chase + cockpit cameras (cockpit shows a rotating steering wheel, dashboard/gauges/center screen, seats and tinted windshield), speed-scaled FOV, keyboard and standard-mapping gamepad controls.
- Realistic extended Texas highway corridor (≈750 m from spawn): procedural asphalt/grass/sign textures, W-beam guardrails, right-hand signed exit + service area with gas station, overpass, motel, warehouse, billboards, trees, streetlights, sunset sky/fog/shadows; graphite-blue crossover with clearly visible 0.88 m wheels and metallic rims.
- Driving HUD with speed, gear, camera/input mode, throttle/brake bars, reset/collision counters and controls legend.
- **Austin minimap** (downtown/I-35 corridor, start marker, rotating player arrow, live lat/lon coordinates) with the **last location persisted in a first-party cookie** and restored on reload; `R` resets to the Austin start and updates the cookie.

M0 foundations include:

- WebGPU-first device creation with WebGL 2 fallback, forced-backend/quality query overrides, selected-backend diagnostics, and boot error/Retry UI.
- Byte-weighted loading of a deterministic, synthetic Austin sample through manifest, size, SHA-256, gzip, ADR1, and graph validation.
- Self-hosted Ammo WebAssembly assets and an opt-in `?probe=ammo` PlayCanvas physics-world/API probe.
- Pure TypeScript geodesy, tile addressing, floating-origin revision helpers, data contracts, and sample graph codecs.
- Unit/browser test scaffolding, CI workflows, and the ADR/documentation set.

### Driving controls (M1)

| Input             | Action                                                                     |
| ----------------- | -------------------------------------------------------------------------- |
| `W` / `↑`         | Throttle                                                                   |
| `S` / `↓`         | Brake, then reverse when stopped                                           |
| `A` `D` / `←` `→` | Steer left / right                                                         |
| `Space`           | Handbrake                                                                  |
| `C`               | Toggle chase / cockpit camera                                              |
| `R`               | Reset vehicle to track spawn                                               |
| Gamepad           | Left stick steer, RT throttle, LT brake, A handbrake, Y camera, Back reset |

Real Austin road/terrain rendering, production GIS/streaming, routing/search/map, businesses, traffic/weather, infotainment/audio, saves, and native companions remain future milestone work. The physical reference Chromebook, full Texas/3DEP build spike, and ODbL legal review are still open. See [MILESTONES.md](MILESTONES.md) and [REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md) for exact status and blockers.

## Technology

| Component       | Version / policy                                                                            |
| --------------- | ------------------------------------------------------------------------------------------- |
| Runtime         | Chrome; WebGPU requested first, WebGL 2 required fallback                                   |
| Engine          | PlayCanvas **2.25.0** (exact pin)                                                           |
| Language        | TypeScript **~6.0.3**                                                                       |
| Build           | Vite **^8.3.8**, relative `base: './'`                                                      |
| Package manager | **npm** (`package-lock.json`; `packageManager: npm@11.19.1`)                                |
| Unit tests      | Vitest **5.1.2**                                                                            |
| Browser tests   | Playwright **1.66.0**                                                                       |
| Physics         | Vendored **ammojs-typed@1.1.0** through PlayCanvas; Rapier only after measured Ammo failure |
| Runtime support | Node.js **≥22.23.2** for development/build tooling                                          |

## Install and run

Use npm and the committed lockfile:

```bash
npm ci
npm run dev
```

Vite opens the development server, normally at <http://localhost:5173>. Always test through HTTP(S); do not open the game with `file://`.

For a production build and local preview:

```bash
npm run build
npm run preview
```

The static output in `dist/` uses relative asset/data paths and can be hosted at a domain root or subpath.

## Scripts

Run these as `npm run <script>`:

| Script        | Description                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `dev`         | Start Vite with browser open and development-only Inspector wiring.                                                                  |
| `build`       | Create the production static site in `dist/`.                                                                                        |
| `preview`     | Serve the production build locally.                                                                                                  |
| `start`       | Serve the production build and open the browser.                                                                                     |
| `check`       | Run format check, ESLint, typecheck, unit tests, deterministic-data verification, and production build. Does not include Playwright. |
| `fmt`         | Check Prettier formatting across the repository.                                                                                     |
| `fmt:fix`     | Apply Prettier formatting across the repository.                                                                                     |
| `lint`        | Run ESLint.                                                                                                                          |
| `lint:fix`    | Run ESLint with automatic fixes.                                                                                                     |
| `typecheck`   | Run `tsc --noEmit`.                                                                                                                  |
| `test`        | Run Vitest unit tests once.                                                                                                          |
| `test:watch`  | Run Vitest in watch mode.                                                                                                            |
| `test:e2e`    | Build and run Playwright Chromium browser tests against the preview server.                                                          |
| `data:build`  | Rebuild the deterministic synthetic Austin manifest, attribution file, and gzip sample graph.                                        |
| `data:verify` | Verify committed sample artifacts byte-for-byte against a deterministic rebuild.                                                     |

Install the Playwright browser before the first local browser-test run:

```bash
npx playwright install chromium
npm run test:e2e
```

CI runs the verification job and a separate Chromium browser-smoke job. See `.github/workflows/ci.yml`.

## QA URL overrides

Overrides can be combined, for example:

<http://localhost:5173/?backend=webgl2&quality=low&probe=ammo>

| Query parameter | Values                          | Behavior                                                                                                                                                          |
| --------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend`       | `auto`, `webgpu`, `webgl2`      | `auto` requests WebGPU then WebGL 2. Forced WebGL 2 requests only WebGL 2. Forced WebGPU verifies that fallback did **not** occur and reports an error if it did. |
| `quality`       | `auto`, `low`, `medium`, `high` | Explicit values override coarse `hardwareConcurrency`/`deviceMemory` auto-selection. No user-agent sniffing is used.                                              |
| `probe`         | `ammo`                          | Accepted for QA compatibility; Ammo and both physics systems now always load for the M1 test track and the probe reports the same installed physics world.        |

Quality presets are:

| Tier   | DPR cap | Reported render scale | FPS target |
| ------ | ------: | --------------------: | ---------: |
| Low    |       1 |                  0.67 |         30 |
| Medium |    1.25 |                  0.85 |         60 |
| High   |       2 |                     1 |         60 |

M0 applies the DPR cap and reports the other preset values; adaptive render-scale/frame-pacing enforcement and hardware calibration are not yet complete. Invalid overrides and device/probe failures use the boot error UI with Retry.

Diagnostics are available in:

- `window.__AMERIDRIVE__` for boot stage, progress, backend, dataset, errors, and optional Ammo probe;
- `<html data-boot-state="…" data-backend="…" data-quality="…">` for automation;
- the HUD and browser console for selected backend/quality information.

## PlayCanvas Inspector

Development mode loads the [PlayCanvas Inspector](https://github.com/playcanvas/inspector), which is excluded from production builds. Press backquote (<kbd>`</kbd>) to toggle it, <kbd>F9</kbd> to pause, and <kbd>F10</kbd> to step a frame. The existing Inspector wiring is intentional and should remain development-only.

## Documentation

### Decisions and specification

- [ADR 0001 — PlayCanvas authority](docs/adr/0001-playcanvas-authoritative.md)
- [ADR 0002 — Ammo physics](docs/adr/0002-ammo-physics.md)
- [ADR 0003 — Coordinates, origin, tiles, and vertical datum](docs/adr/0003-coordinates-origin-tiles.md)
- [ADR 0004 — Data contracts and streaming](docs/adr/0004-data-contracts-streaming.md)
- [ADR 0005 — Budgets and browser baseline](docs/adr/0005-budgets-and-browser-baseline.md)
- [Specification erratum — Godot references superseded](docs/SPEC_ERRATUM.md)
- [Requirements traceability](docs/REQUIREMENTS_TRACEABILITY.md)

### Architecture and planning

- [System architecture](ARCHITECTURE.md)
- [World data and GIS architecture](WORLD_DATA.md)
- [Milestones and acceptance criteria](MILESTONES.md)
- [What to expect at every milestone (STEPS)](STEPS.md) — playable state and visual-quality targets for M0–M10
- [Game state](GAME_STATE.md) — verified M0 results, acceptance assessment, and remaining blockers.
- [Attribution and content-source policy](ATTRIBUTION.md)

## Data and attribution

The M0 Austin graph is a **project-owned synthetic test fixture, not real navigation data**. It contains 7 nodes, 12 directed edges, 1 POI, and 24 shape points.

Production packs plan to use OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0), Census TIGER/Line, USGS 3DEP/NHD, MRLC NLCD, and separately verified state DOT sources. Real logos/branding are not licensed by ODbL; fictional branding is the default. See [ATTRIBUTION.md](ATTRIBUTION.md), including the open ODbL legal review and vendored Ammo notices.

## Engine credit

Built with the [PlayCanvas Engine](https://playcanvas.com/). See the PlayCanvas [manual](https://developer.playcanvas.com/user-manual/engine/) and [examples](https://playcanvas.com/examples) for engine-specific guidance.
