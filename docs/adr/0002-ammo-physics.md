# ADR 0002: Ammo/Bullet physics through PlayCanvas

- **Status:** Accepted for M0 payload/probe and M1 vehicle implementation
- **Date:** 2026-12-17
- **Related:** [ADR 0001](0001-playcanvas-authoritative.md), [ARCHITECTURE.md](../../ARCHITECTURE.md) §5.1, [MILESTONES.md](../../MILESTONES.md) M1

## Context

AmeriDrive requires genuine chassis dynamics, suspension, steering, braking, collisions, and stable highway driving. PlayCanvas provides an official Ammo/Bullet integration and exposes the native Bullet objects needed for `btRaycastVehicle`. A different physics engine would require owning a substantial custom integration.

M0 must prove that the exact self-hosted WebAssembly payload loads through PlayCanvas and exposes the required native APIs. It does not implement a vehicle or establish highway performance.

## Decision

Use the vendored **ammojs-typed@1.1.0** Ammo build through PlayCanvas `WasmModule`:

| Artifact                     |          Size | SHA-256                                                            |
| ---------------------------- | ------------: | ------------------------------------------------------------------ |
| `public/ammo/ammo.wasm.js`   | 453,324 bytes | `8481c5250507d3f2c0cecff7cc55a34727f52f96590a2304556a43ca4cf4e0b3` |
| `public/ammo/ammo.wasm.wasm` | 750,028 bytes | `de36b300b25d244a79ae56ef0e7fee5efe2a3281f346a134945eef0b2fbaa5d8` |

The glue header identifies ammo.js as zlib licensed. The vendored package notice is retained in `public/ammo/LICENSE.ammojs-typed.md` (MIT, Alexander Gräfenstein). These notices describe different distributed layers and must be preserved with the payload.

`src/physics/ammo/ammoLoader.ts`:

1. Resolves base-relative glue and WASM URLs against the application base URI and rejects cross-origin data URLs.
2. Configures PlayCanvas `WasmModule` with those same-origin URLs.
3. Loads the module with a 15-second default timeout and ensures the global `Ammo` binding required by PlayCanvas.
4. Requires `btRaycastVehicle`, `btDefaultVehicleRaycaster`, `btVehicleTuning`, `btScaledBvhTriangleMeshShape`, and `btDiscreteDynamicsWorld`.

The opt-in **`?probe=ammo`** boot path registers `RigidBodyComponentSystem` and `CollisionComponentSystem`, then verifies that PlayCanvas installed both `AmmoPhysicsWorld`/`physicsWorld` and `dynamicsWorld`. Normal M0 boot does not register those physics systems. The probe is an integration check, not a driving simulation.

## M1 vehicle boundary

Native Bullet access will be isolated behind a small **vehicle-simulation port**, not a general physics abstraction:

- Use normal PlayCanvas rigid-body/collision components where they are sufficient.
- Run vehicle physics at a fixed **60 Hz**, with bounded substeps and render interpolation.
- Define ownership for every native allocation and call **`Ammo.destroy`** on port-owned Bullet objects during reset and disposal. Engine-owned objects remain governed by the engine lifecycle.
- Convert engine-agnostic terrain, road-ribbon, barrier, and building collision proxies to Ammo shapes near the player; never build nationwide render-triangle collision.
- Test highway stability, frame-rate independence, reset/rebase behavior, and WASM-allocation cleanup before accepting M1.

Rapier is reconsidered **only after a measured Ammo failure**, such as inability to meet highway-stability requirements or the agreed reference-Chromebook budget. A fallback requires measurements and a new integration decision; Rapier is not currently installed or wired.

## Alternatives considered

| Alternative                     | Decision             | Tradeoff                                                                                                                                                                |
| ------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PlayCanvas Ammo                 | **Chosen**           | Official component integration and direct Bullet raycast-vehicle access; native lifecycle must be managed carefully.                                                    |
| Rapier JS/WASM                  | Conditional fallback | Maintained physics/vehicle functionality, but no installed PlayCanvas integration; shapes, bodies, contacts, synchronization, and lifecycle would become project-owned. |
| Custom kinematic player vehicle | Rejected             | May suit simplified traffic, but does not satisfy genuine suspension and collision response.                                                                            |

## Consequences

- Physics payload updates require hash, license, API-probe, and browser regression updates.
- Base-relative asset resolution must keep working for Vite `base: './'` and subpath deployments.
- M1 owns real vehicle behavior and destruction tests; no such behavior is claimed by the M0 probe.
- A future Rapier migration is isolated from gameplay by the vehicle port, but would still be a substantial integration project.

## Acceptance criteria

### M0 integration gate

- The two vendored artifacts match the sizes and hashes above and retain their license notices.
- `?probe=ammo` loads only same-origin Ammo assets, exposes all required constructors, and reports a PlayCanvas physics world and dynamics world.
- Load/probe failures reach the boot error UI; no vehicle feature is inferred from this check.

### M1 vehicle gate

- The M1 driving, collision, reset, camera, stability, and 30/60/120 Hz rendering checks pass.
- Fixed 60 Hz stepping and interpolation are demonstrated.
- Repeated reset/disposal shows no per-frame WASM allocation leak and verifies manual Bullet destruction.
- Reference-profile measurements support Ammo or justify the conditional Rapier review.
