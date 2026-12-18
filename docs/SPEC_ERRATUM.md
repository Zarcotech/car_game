# AmeriDrive Specification Erratum AE-2026-001

- **Issued:** 2026-12-17
- **Subject:** Superseding Godot implementation wording with the approved PlayCanvas browser stack
- **Approval:** Product Owner instruction, 2026-12-17
- **Normative decision:** [ADR 0001: PlayCanvas is the authoritative game engine](adr/0001-playcanvas-authoritative.md)
- **Requirements mapping:** [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md)

## 1. Preservation and scope

The original AmeriDrive project brief remains the preservation copy. This erratum does not silently rewrite that text or erase its audit history. It supersedes only obsolete engine-specific implementation wording and records how the requested features map to the browser architecture.

Product goals, driving/world features, attribution duties, and milestone priorities remain requirements unless separately changed by an approved requirement update. This erratum is not an M0 completion approval.

## 2. Obsolete text

The original brief includes the following Godot references, quoted here for identification:

> “fresh Godot architecture”

> “Godot game”

Other Godot-specific implementation directions in the brief are superseded by the same rule. They are not authorization to install Godot, maintain a second engine path, or reinterpret the repository's PlayCanvas requirement as optional.

## 3. Approved replacement

The authoritative implementation is **PlayCanvas 2.25.0 + TypeScript ~6.0.3 + Vite ^8.3.8**, delivered as a static browser application for Chrome, requesting WebGPU with WebGL 2 fallback and using npm/`package-lock.json` for reproducible installation.

| Obsolete Godot concept                   | Authoritative AmeriDrive equivalent                                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Godot project/scenes/nodes               | PlayCanvas `AppBase`, entities, components, and modular TypeScript composition                                        |
| GDScript or Godot C# gameplay scripts    | TypeScript gameplay/system modules using installed PlayCanvas APIs                                                    |
| Godot renderer and export pipeline       | PlayCanvas rendering on WebGPU/WebGL 2; Vite static HTTP(S) deployment                                                |
| Godot vehicle/physics nodes              | Ammo/Bullet through PlayCanvas, with native `btRaycastVehicle` access isolated behind the M1 vehicle-simulation port  |
| Godot editor/resource import assumptions | Versioned offline GIS builders, binary data contracts, asynchronous browser loading, and PlayCanvas resource handlers |
| Engine-specific UI assumptions           | DOM HUD/menus/search/settings, Canvas2D map, and a shared infotainment controller/view-model                          |
| Godot plugins for routing/GIS/services   | Engine-agnostic TypeScript data contracts, workers, and studio-controlled static data artifacts                       |

Feature names in the brief describe product behavior, not a requirement to reproduce a Godot class or scene hierarchy. Browser-specific acceptance remains defined by [MILESTONES.md](../MILESTONES.md).

## 4. Android Auto and Apple CarPlay clarification

Android Auto and Apple CarPlay do not become in-engine PlayCanvas features through this terminology correction:

- **Apple CarPlay:** games are not a supported CarPlay category. Native audio/navigation companion categories require Apple-approved entitlements and a separate iOS implementation.
- **Android Auto:** native parked-only game support and eligible media/navigation categories do not host the game's HTML5 canvas. Any companion requires native Android work, policy compliance, and applicable approvals.

M10 is therefore a separate, optional, timeboxed native feasibility investigation. The browser game must ship its own functional navigation, media, vehicle-information, settings, and simulated phone interface without either integration.

## 5. Approval record

On **2026-12-17**, the Product Owner instructed the project to resolve the Godot/PlayCanvas specification conflict through a formal ADR and specification erratum and approved **PlayCanvas as authoritative**. The decision is recorded normatively in [ADR 0001](adr/0001-playcanvas-authoritative.md).

This approval supersedes the obsolete engine wording; it does not approve unmeasured performance, incomplete milestones, nationwide data claims, or native-platform availability.

## 6. Required downstream references

- [ADR 0001](adr/0001-playcanvas-authoritative.md) — engine authority and rationale.
- [ADR 0002](adr/0002-ammo-physics.md) — browser physics implementation boundary.
- [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) — feature-to-milestone mapping and implementation status.
- [ARCHITECTURE.md](../ARCHITECTURE.md) and [WORLD_DATA.md](../WORLD_DATA.md) — authoritative technical design details.
