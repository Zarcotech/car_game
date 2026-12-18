# AmeriDrive M0 — Task List

_Last updated: 2026-12-17. Status values: Done / In progress / Pending / Blocked._

## Assignees

- **Lead (Studio)**: this session (`opencode-go/deepseek-v4.1-flash`)
- **Docs agent (`architect`)**: child session `ses_d798ea69cffe1U7x0qoy001UCo` (`opencode-go/kimi-k3.1-pro`)
- **Code agent (`general`)**: child session `ses_d798e5a60ffeDueikDa8V5Prgt` (`opencode-go/deepseek-v4.1-flash`; replaced failed model `deepseek-v4-pro` due to region restriction)
- **QA agent (`qa`)**: to be launched after final integration

## Task list

| #   | Task                                                                                       | Assignee          | Status      | Notes / result                                                                                                            |
| --- | ------------------------------------------------------------------------------------------ | ----------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1   | Read GAME_STATE, ARCHITECTURE, WORLD_DATA, MILESTONES, AGENTS; inspect starter             | Lead              | Done        | Starter state verified.                                                                                                   |
| 2   | ADR 0001 — PlayCanvas authoritative + product-owner approval record                        | Docs agent        | Done        | `docs/adr/0001-playcanvas-authoritative.md`.                                                                              |
| 3   | ADR 0002 — Ammo decision, pinned payload hashes, WasmModule/engine integration             | Docs agent        | Done        | `docs/adr/0002-ammo-physics.md`.                                                                                          |
| 4   | ADR 0003 — Coordinates, floating origin, tiles, high-latitude correction                   | Docs agent        | Done        | `docs/adr/0003-coordinates-origin-tiles.md`.                                                                              |
| 5   | ADR 0004 — Data contracts, ADR1 container, manifest/sample pipeline, streaming             | Docs agent        | Done        | `docs/adr/0004-data-contracts-streaming.md`.                                                                              |
| 6   | ADR 0005 — Budgets, quality presets, reference hardware profiles                           | Docs agent        | Done        | `docs/adr/0005-budgets-and-browser-baseline.md`.                                                                          |
| 7   | Formal specification erratum                                                               | Docs agent        | Done        | `docs/SPEC_ERRATUM.md`.                                                                                                   |
| 8   | Requirements traceability matrix                                                           | Docs agent        | Done        | `docs/REQUIREMENTS_TRACEABILITY.md`; updated to verified M0 status.                                                       |
| 9   | Attribution and branding/licensing notice                                                  | Docs agent        | Done        | `ATTRIBUTION.md`.                                                                                                         |
| 10  | README for AmeriDrive/M0, scripts, overrides, docs index                                   | Docs + Lead       | Done        | `README.md`; M0 verification result added.                                                                                |
| 11  | Update MILESTONES/ARCHITECTURE/WORLD_DATA for M0 verified status + tile correction         | Docs + Lead       | Done        | Status and stale pending notes updated.                                                                                   |
| 12  | Repo hygiene: Git init, `.gitignore`, `.prettierignore`, npm lockfile, remove `bun.lock`   | Lead              | Done        | `git init -b main`; `package-lock.json`; PlayCanvas 2.25.0 pinned.                                                        |
| 13  | CI workflow + git commit                                                                   | Lead              | In progress | `.github/workflows/ci.yml` valid and locally equivalent checks pass; initial commit pending final QA. GitHub run pending. |
| 14  | Fix documented Prettier failure across repository                                          | Code agent + Docs | Done        | `npm run fmt` passes after final docs update.                                                                             |
| 15  | Graphics backend: WebGPU request + WebGL2 fallback + overrides + failure UI + quality      | Lead + Code agent | Done        | Verified by 5/5 Playwright tests; real WebGPU hardware remains unverified (headless fallback).                            |
| 16  | Boot/loading shell with byte-weighted progress + error/retry                               | Lead + Code agent | Done        | Verified by unit + browser tests.                                                                                         |
| 17  | Ammo payload self-host + loader + M0 probe                                                 | Lead + Code agent | Done        | Node WASM test + Playwright probe; AmmoPhysicsWorld/dynamicsWorld installed.                                              |
| 18  | Geo/floating-origin/tile contracts + tests                                                 | Lead + Code agent | Done        | 50/50 unit tests pass; high-lat tile correction recorded.                                                                 |
| 19  | Manifest/ADR1/sample graph contracts + runtime loader                                      | Lead + Code agent | Done        | Tamper/size/cross-origin rejection tests pass.                                                                            |
| 20  | Offline Austin sample pipeline + deterministic committed artifacts                         | Lead              | Done        | `npm run data:build` / `data:verify` pass; 516-byte gzip / 1,136-byte raw; 7 nodes, 12 edges, 1 POI, 24 shape points.     |
| 21  | Unit test suite green                                                                      | Code agent        | Done        | 8 files, 50/50 tests pass (Lead re-ran).                                                                                  |
| 22  | Lint, typecheck, Prettier, build, data:verify all pass                                     | Code agent + Lead | Done        | `npm run check` passes; clean `npm ci` passes.                                                                            |
| 23  | Browser E2E (Playwright Chromium)                                                          | Code agent        | Done        | 5/5 pass: auto/no cross-origin, forced WebGL2, invalid backend error UI, forced WebGPU behavior, Ammo probe.              |
| 24  | Fix E2E/app issues found (gzip Content-Encoding, shape count, test fixes)                  | Lead + Code agent | Done        | Vite dev/preview serves `.gz` payloads as identity; documented production-host requirement.                               |
| 25  | Update `GAME_STATE.md` with verified results and blockers                                  | Lead              | Done        | Rewritten with evidence table, acceptance assessment, blockers.                                                           |
| 26  | Independent QA review of M0 acceptance criteria                                            | QA agent          | Pending     | Launch after final checks.                                                                                                |
| 27  | Final lead verification run + acceptance report + stop before M1                           | Lead              | In progress | `npm run check` + `npm run test:e2e` to re-run after QA fixes; then report.                                               |
| 28  | Record unresolved blockers (reference Chromebook, full TX/3DEP spike, ODbL review, WebGPU) | Lead              | Done        | Recorded in GAME_STATE, MILESTONES, ADR 0005, traceability.                                                               |
| 29  | Address QA findings (D1 initial commit, D2 stale traceability line, D3 wording)            | Lead              | Done        | Fixed in docs + initial commit; QA confirmed no M1 gameplay code.                                                         |

## Blockers / notes

- `general` subagent with `opencode-go/deepseek-v4-pro` failed: provider region restriction. Retried with `opencode-go/deepseek-v4.1-flash`.
- Physical CB-Low reference Chromebook not acquired/measured; adaptive render scaling/frame pacing not enforced yet.
- Full Texas/OSM/TIGER/3DEP build spike not run; ODbL legal review open; hosted GitHub CI not run; real WebGPU hardware not exercised.
- Do not start M1 until M0 is approved.
