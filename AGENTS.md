# Browser Game Studio

You are building a high-quality browser-native 3D game.

## Technology

- PlayCanvas Engine
- TypeScript
- Vite
- Rapier only if compatible with the chosen PlayCanvas integration
- WebGPU with WebGL 2 fallback
- Chrome browser deployment

## Absolute rules

- NEVER use Three.js.
- Do not replace the game engine.
- Inspect existing code before modifying it.
- Follow installed PlayCanvas API declarations.
- Never invent APIs or claim tests passed without running them.
- Preserve existing functionality.
- Do not introduce unnecessary dependencies.

## Development

- Keep rendering, gameplay, physics, input, camera, UI and world systems modular.
- Prioritize graphics quality and gameplay functionality.
- Optimize for Chromebook hardware as well as desktop GPUs.
- Use asynchronous asset loading.
- Implement meaningful loading progress.
- Use real physics and working controls.
- Test using an HTTP development server, never file://.

## AI orchestration

- Delegate independent tasks to specialists.
- Maximum two simultaneous subagents.
- Graphics and gameplay must agree on interfaces.
- QA reviews completed milestones.
- Main agent owns integration.
- Maintain GAME_STATE.md with verified project information.
- Keep reports concise and avoid repeatedly reading the entire repository.

---

# SESSION HANDOFF — 2026-12-18 (AmeriDrive)

Read this before doing anything. Previous model: DeepSeek V4.1 Flash (opencode-go). Project: **AmeriDrive**, PlayCanvas + TypeScript + Vite browser driving simulator, USA-wide goal, Austin I-35 vertical slice first. Authoritative docs: `GAME_STATE.md`, `MILESTONES.md`, `WORLD_DATA.md`, `ARCHITECTURE.md`, `STEPS.md`, `TODO.md`.

## Repo / HEAD state

- Branch `main`, remote `origin` (push at handoff). HEAD `af61fdd` ("first commit") sits on top of `5c20bf8` (M2 initial). Worktree was clean before handoff edits.
- M0 & M1/M1.5 complete locally; M2 mostly implemented locally, acceptance **partial**, QA not yet passed.
- Node v24.22.2, npm 11.x. Commands: `npm run check` (fmt+lint+typecheck+unit+data:verify+build), `npm run test:e2e` (rebuilds, vite preview 4173, Playwright ~4 min), `npm run data:build`, `node tools/gis/build-austin-corridor.ts`, `node tools/gis/verify-austin-corridor.ts`.
- Always use HTTP preview, never file://. Headless Chromium: `--enable-unsafe-swiftshader --use-angle=swiftshader`; `navigator.gpu` exists but falls back to WebGL2 (forced `?backend=webgpu` should show error UI).
- Kill stale preview servers on 4173/419x before E2E (`pkill -f "vite preview"`). Playwright leaves `test-results/`; I added lint ignores for it in `eslint.config.mjs`.

## What is implemented (M2, in HEAD)

- Default world `/` = Austin (`?world=austin`); `?world=track` keeps M1 test track (M1 E2E uses `?world=track`).
- Austin pack: `public/data/v1/packs/tx/austin/corridor.json.gz` (curated fixture, `curated:true`, NOT OSM): 117 nodes, 290 edges, 49 exits, 69 POIs, 21 places; manifest+hash verified same-origin. Schema: `src/data/contracts/austinCorridor.ts`; loader `src/data/sources/austinCorridorPack.ts`.
- Routing/search: `src/navigation/routing/RoutePlanner.ts` (A*, alternatives, exits, steps), `src/search/CorridorSearch.ts`, `src/navigation/NavSession.ts` (progress, upcoming exits, reroute, arrival requiring near route end/dest; added `getNearestPoiWithDistance`).
- World: `src/world/austin/**` (streamer 12×4 km chunks, max 1 build/tick, merged per-material meshes; 49 exit signs, overpasses, 69 POI sites, props; flat following ground collider in `src/app/boot.ts`; floating origin rebase >6 km with `originRevision`).
- UI: HUD (`src/ui/hud/DriveHud.ts`, `index.html`), `DriveHud` shows paused/near-POI (`#hud-poi`), map overlay `src/ui/navigation/NavMapOverlay.ts` (pauses game while open), nav banner, minimap draws real Austin corridor.
- Pause: `P` toggles (`DriveSession.setPaused`, physics `timeScale=0`); opening map pauses too. Diagnostics: `window.__AMERIDRIVE__` (`paused`, `nearbyPoi`, `nav`, `world`, `map`, `vehicle`...), `html[data-boot-state|data-backend|data-quality]`.
- Offline: `public/sw.js` (cache-first same-origin SW, prod only) registered from `src/main.ts` via `src/platform/storage/offlineCache.ts`; precaches index, ammo, sample, Austin pack + hashed JS/CSS. Cookie `ameridrive_location` persists logical Austin pose every 0.5 s/pagehide and on pause; restore validated in `src/platform/storage/locationCookie.ts`.
- Tests: unit **103/103** across 15 files (incl. new `tests/unit/m2Acceptance.test.ts`: pure-TS soak of Round Rock→Buc-ee's Buda route across ≥4 chunks + ≥1 rebase + exit guidance + arrival). E2E `tests/e2e/boot.spec.ts` has **16 tests**: 10 M1 (`?world=track`, uses track selectors) + Austin streaming/boot, map search+routes+alternatives, cookie Buda restore+far chunks+rebase, **new** pause with P/map, **new** routes to Buc-ee's Buda + exits frontage + reaches fuel POI + arrives (cookie start near Buda, drives with W), **new** offline reload via service worker. The 3 new tests were verified individually earlier (paused pass, offline pass, Buc-ee pass after arrival fix); **full 16-test suite was interrupted and not re-run**; `npm run check` last fully passed before handoff fixtures were added, then failed only on unformatted TIGER fixture JSON (I ran `prettier --write` on `tools/gis/fixtures/osm/tiger/*.json`) and leftover `test-results` lint; **re-run `npm run check` first** to confirm.

## State of in-flight work at handoff (unfinished)

1. **Visual defects (P0, user screenshot `/home/zidanharb/image.png`)** — not yet fixed. Fresh spawn screenshot (`/tmp/opencode/austin-spawn.png`) shows same:
    - Whole scene mud-brown/sepia: warm sun (1,0.74,0.52)*2.3, pink ambient (0.26,0.2,0.22), brown fog, dark asphalt texture. Asphalt looks like brown dirt; grass ~ indistinguishable.
    - Sky dome flat brown: `buildSkyDomeMesh` UVs (v=1 zenith, v=0 horizon) vs comment; sky texture top-blue/bottom-warm so visible 0–20° is dark orange. Fix UV mapping + brighter golden-hour/daylight palette.
    - **Spurious at-grade roads crossing I-35**: in pack, secondary edges id 2000/2001 ("Round Rock North Crossing") cross at spawn (world ~x=6160, z=-26730) at grade → horizontal white/orange lane lines across mainline + thick black bar through car; user's screenshot at 30.266,-97.7376 shows same class (minimap white horizontal line + black diagonal bar). Fix visually in `src/world/austin/austinProps.ts` `buildChunkRoads` (skip/clip non-mainline edges crossing motorway, or render as proper overpass) without editing the routing graph/pack edges. Minimap also draws crossing pack edges (fine for real map, but can deemphasize thin roads).
    - Guardrails look solid black; gas canopy is empty slab with no pumps/shop/fascia; billboards blank black rectangles; signs dark; car rig boxy dark toy-like from rear (`src/world/austin/austinVehicleRig.ts`, `austinProps.ts`, `austinSigns.ts`, `src/rendering/proceduralTextures.ts`, `proceduralMesh.ts`, `austinMaterials.ts`, `createAustinWorld.ts`).
    - HUD top-left large (420px) with long attribution paragraph inside; optional polish: slim it/move attribution to small footer. Minimap header etc fine.
    - Tool `graphics` subagent was launched for this at ~08:20 but produced no committed changes; leftover preview server was killed. No graphics agent work is present.
2. **Real OSM/TIGER ingestion (M2 gap #1)** — partial scaffolding committed under `tools/gis/osm/`:
    - `extract-osm.py` (pyosmium extractor from Geofabrik PBF → cache JSON; AOI bbox -97.86..-97.595, 30.05..30.555), `fetch-tiger.py` (TIGERweb REST fixtures already fetched), `queries/major-roads.overpassql`.
    - `tools/gis/fixtures/osm/tiger/{counties,incorporated-places,census-designated-places,primary-roads,secondary-roads}.json` present (recently prettier-formatted).
    - `tools/gis/osm/cache/texas-latest.osm.pbf` is **partial (~163 MB of 731,614,356 bytes)** and gitignored (`cache/.gitignore` has `*`). Resume with `curl -C - -L -o tools/gis/osm/cache/texas-latest.osm.pbf https://download.geofabrik.de/north-america/us/texas/texas-latest.osm.pbf` (or re-download) and verify size.
    - pyosmium is **NOT installed**; a throwaway venv exists at `/tmp/opencode/venv` (pyshp installed only). Install with `/tmp/opencode/venv/bin/pip install osmium` (network works; Geofabrik ~1.8 MB/s). Use that venv's python for `extract-osm.py`: expect cache JSON `tools/gis/osm/cache/osm-corridor.extract.json`.
    - NOT done: conversion from OSM extract + TIGER fixtures into a candidate `AustinCorridorPack` (same schema, `source.curated=false`, OSM ODbL attribution, TIGER/public-domain layers), verifier, manifest/hash, swap into production pack, 3DEP terrain, update `src/data` loader attribution/tests. Keep production curated pack stable until candidate validates. Plan: new script `tools/gis/osm/build-osm-corridor.ts` (or .py) to normalize ways→edges/nodes/exits/POIs/places; DO NOT break reachability (every exit/POI reachable, directed A*, 0 isolated motorway components) and skip/flag at-grade crossings. Note pack also needs frontage/ramps for exits & fuel POI access like Buc-ee's Buda.
3. **M2 acceptance gaps remaining**:
    - Full single browser drive Round Rock→Buda (46 km) not run; covered instead by unit soak + near-Buda driven E2E + cookie teleport. Be honest in docs.
    - Only flat following ground collider; no terrain height, building/pump/guardrail collisions; fuel lot interaction = arrival radius/HUD proximity, no refuel UI/enterable shop.
    - CB-Low Chromebook + real WebGPU + hosted GitHub CI unmeasured.
    - `currentAustinWorld.update(px,pz,0,0)` always passes 0 velocityZ; streamer bias unused (pass actual velocity if touching).
    - Graphics visuals below realistic target (see #1).
    - M2 QA review not done; docs GAME_STATE/TODO/MILESTONES partially stale (GAME_STATE still says 102 tests/13 E2E; update to 103/16 and actual results once full E2E verified).

## Next steps (in order)

1. `npm run check`; fix anything. Then `npm run test:e2e` full 16 tests (kill stale preview first). Fix failures.
2. Visual overhaul per #1 (delegate `graphics` or do directly; files listed above; keep `?world=track` untouched; verify with fresh 1366x600 preview screenshots at spawn, mid-corridor, Buc-ee's, and READ them). Add `P` pause & `nearbyPoi` text to screenshots check.
3. Finish real OSM (+TIGER, optionally 3DEP) ingestion per #2; generate/verify candidate pack; swap active pack + manifest; rerun unit/E2E; update attribution (`austinPack.attributionText`, `src/app/boot.ts` runtime dataset label currently hardcodes `austin-corridor v2.0.0`; manifest version bump to e.g. 3.0.0). Keep curated fallback until validated.
4. Optional M2 polish: fuel-lot interaction/refuel + static colliders for POI buildings/pumps, velocity bias in world update, HUD slimming, map-crossing display.
5. Update `GAME_STATE.md` (M2 section, verified numbers/evidence, gaps), `TODO.md` (#69/#70/#73), `MILESTONES.md`, `STEPS.md`; commit; run independent `qa` subagent on M2; fix findings; commit.
6. Only then start **M3 — nationwide core / interstate backbone**: build national core pack (motorway/trunk/primary Core CH + places + exits + search base + z0–8 overview map, coverage all 50 states+DC), offline topology tests (components, one-way, portals, invalid coords, seams), golden routes Austin→Dallas & coast-to-coast CONUS with no visual chunks, explicit AK/HI `DISCONNECTED` behavior (no false routes across water/international gaps; separate internal AK/HI networks), Core CH query ≤50 ms, pack ≤200 MB gz, incremental state imports. Feasibility research done: Census TIGER/Line 2024 `tl_2024_us_primaryroads.zip` (38 MB, 17,522 records, RTTYP I/M/U/S, 3.58M points, public domain) at `https://www2.census.gov/geo/tiger/TIGER2024/PRIMARYROADS/tl_2024_us_primaryroads.zip` is a good national graph source; national places via `https://www2.census.gov/geo/tiger/TIGER2024/PLACE/` state files (~10 MB each) or Census Gazetteer `2024_Gaz_place_national.zip`; state boundaries `TIGER2024/STATE`. Overpass/Geofabrik only at build time, never runtime. Sample extracted at `/tmp/opencode/primaryroads` + `/tmp/opencode/venv` (pyshp) if still present. M3 design not started; add TODOs/milestone docs then.

## Delegation notes

- Max 2 concurrent subagents; roles: architect, researcher, graphics, gameplay, world, gis, qa, explore.
- `subagent` with model `openrouter/moonshotai/kimi-k2.5` fails: OpenRouter credits (requested up to 228k tokens, only 7k affordable). No Kimi K2.5 image review was obtained; image was reviewed directly by previous model. Don't retry unless credits fixed.
- `opencode-go` provider models available: `opencode-go/kimi-k3.1-pro`, `opencode-go/kimi-k3` (default subagent model works; do not set model unless asked).
- Prefer parallel `graphics` (world/rendering) + `gis` (tools/gis only) when independent; keep file ownership disjoint and verify yourself.
- Long-running builds/E2E can be interrupted by user; re-run and record real output. Never claim pass without running.
