# ADR 0005: Budgets and browser reference baseline

- **Status:** Accepted as the planning/acceptance baseline; hardware calibration remains open
- **Date:** 2026-12-17
- **Related:** [ADR 0004](0004-data-contracts-streaming.md), [MILESTONES.md](../../MILESTONES.md), [ARCHITECTURE.md](../../ARCHITECTURE.md) §5.2

## Context

Earlier planning mixed display resolution with internal render resolution and mixed JS heap with process memory. It also cited performance numbers without an acquired reference Chromebook. This ADR defines named test profiles and consistent target scopes; it does not turn unmeasured targets into results.

## Decision

### 1. Reference profiles

| Profile         | Target description                                                                                | Current state                                                           |
| --------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **CB-Low**      | Reference Chromebook: 4 GB RAM, 2 physical/4 logical low-power cores, integrated GPU, 1080p panel | Profile named; physical reference hardware **not acquired or measured** |
| **Desktop-Ref** | Modern x86/Apple GPU system, 16 GB RAM, 1080p-or-higher display                                   | Target profile; no performance result recorded by M0 documentation      |

A specific purchasable CB-Low device, Chrome/ChromeOS versions, power state, and measurement procedure must be recorded before calibration. The missing device is an **M1/M2 blocker**, not an M0 performance pass.

### 2. Graphics selection and quality presets

M0 requests `['webgpu', 'webgl2']` for automatic selection and forced WebGPU, and `['webgl2']` for forced WebGL 2. The selected `device.deviceType` is verified; a forced mismatch raises `BackendUnavailableError`. Backend/quality are reported through the HUD, console, HTML data attributes, and `window.__AMERIDRIVE__`.

| Preset | `maxPixelRatio` | `renderScale` | `targetFps` |
| ------ | --------------: | ------------: | ----------: |
| Low    |               1 |          0.67 |          30 |
| Medium |            1.25 |          0.85 |          60 |
| High   |               2 |             1 |          60 |

`?quality=auto|low|medium|high` overrides selection. Auto uses coarse `hardwareConcurrency` and `deviceMemory` signals, not user-agent sniffing. Device creation failures use the boot error UI and Retry/reload path.

**Implementation scope:** M0 applies the DPR cap and selects/reports `renderScale` and `targetFps`. It does not yet enforce adaptive internal render scaling or frame pacing. Consequently, ~720p/30 fps on CB-Low is an acceptance target, not a claim about current runtime behavior. Enforcement and calibration are required before M2 visual acceptance.

### 3. Frame and streaming targets

| Metric                      | CB-Low target                                                       | Desktop-Ref target / scope                    |
| --------------------------- | ------------------------------------------------------------------- | --------------------------------------------- |
| Display/internal resolution | 1080p display; low preset targets ~720p internally (`0.67 × 1080p`) | 1080p at full internal scale for the baseline |
| Frame rate                  | **≥30 fps** acceptance; preset target 30 fps                        | **60 fps target**                             |
| Frame time                  | **p95 ≤40 ms after warm-up**                                        | Calibrate against the 60 fps acceptance drive |
| Streaming/GPU upload        | No stall >100 ms during the acceptance drive                        | Same investigation gate                       |
| Investigation complexity    | ~400 visible draw calls, ~500k visible triangles                    | Diagnostic limits, not proof of performance   |

Measurements must distinguish panel resolution, canvas backing resolution, DPR cap, and effective render scale. Warm-up, route, speed, browser version, backend, and preset must accompany every result.

### 4. Memory and data budgets

| Resource                                   | Budget / target                                               |
| ------------------------------------------ | ------------------------------------------------------------- |
| JS heap, low preset                        | **≤512 MB**                                                   |
| Steady-state process target on 4 GB CB-Low | **≤350 MB**, with exact process scope to define/measure in M1 |
| Engine-managed GPU resources               | **≤256 MB**                                                   |
| Active decoded world data                  | **≤256 MB**, excluding budgeted GPU resources                 |
| Typical streamed chunk                     | **0.25–1 MB compressed**; **2 MB hard review threshold**      |
| Core app + spawn neighborhood              | **≤50 MB compressed**                                         |
| Initial Austin pack                        | **≤250 MB compressed**; planning estimate **25–60 MB**        |
| Default persistent regional cache          | **1 GB**, user adjustable                                     |

The ≤350 MB process proposal and ≤512 MB JS-heap ceiling measure different things and are not interchangeable. M1 must define whether the process metric includes the browser main process, renderer, GPU process, workers, and shared memory, then reconcile the target with measurable browser tooling. Neither value is a measured M0 result.

### 5. Streaming and GIS gates

Starting streaming radii:

- Near: **1.5–2 km**.
- Local: **4–6 km**.
- Regional: **30–50 km**.

Radii are meter-based, with collision/interior radii configured separately and high-latitude tile counts measured rather than inferred from Mercator projected size.

GIS worker/query gates:

| Operation                          |                                                Target |
| ---------------------------------- | ----------------------------------------------------: |
| National Core CH query             |                                                ≤50 ms |
| Warm reroute                       |                                               ≤150 ms |
| Cold reroute, excluding tile fetch |                                               ≤500 ms |
| Cached chunk load                  | ~50–300 ms planning range; M2 acceptance remains <1 s |

### 6. Open calibration and legal/data spikes

- Acquire and measure the physical CB-Low reference Chromebook before M1/M2 sign-off; implement and measure effective render scaling/frame pacing.
- Run the full Texas/3DEP preprocessing spike to measure wall time, RAM, artifact sizes, and nationwide extrapolation. The synthetic M0 sample does not satisfy this spike.
- Complete ODbL legal review for distributed/downloadable derived data packs and the source-offer path. Attribution alone is not a legal determination.

## Consequences

- Chromebook acceptance means **≥30 fps on a 1080p display using the low preset's reduced internal-resolution target**, not native 1080p rendering.
- Desktop and Chromebook reports cannot be compared without backend, quality, resolution, and warm-up metadata.
- Draw/triangle counts are investigation thresholds; frame/memory measurements decide acceptance.
- No milestone may claim these budgets as passed from compilation, unit tests, or the M0 application bootstrap stage.

## Acceptance criteria

### M0 documentation gate

- Profiles, target scopes, quality values, data limits, streaming radii, and GIS gates are recorded here and linked from the milestone plan.
- Documentation explicitly marks physical-hardware, full-Texas/3DEP, and legal work as incomplete.

### M1/M2 calibration gate

- A named physical CB-Low device and reproducible measurement protocol are recorded.
- Effective internal resolution and frame pacing are enforced and logged, not only exposed as preset metadata.
- Process/heap/GPU/decoded-world measurements have defined scopes and repeatable capture steps.
- M2/M4/M5 acceptance reports cite actual p95 frame time, FPS, stalls, memory, and streaming results on the relevant profile.
