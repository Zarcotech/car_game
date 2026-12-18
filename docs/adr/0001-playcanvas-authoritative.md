# ADR 0001: PlayCanvas is the authoritative game engine

- **Status:** Accepted
- **Date:** 2026-12-17
- **Decision approval:** Product Owner instruction on 2026-12-17
- **Related:** [Specification Erratum](../SPEC_ERRATUM.md), [Requirements Traceability](../REQUIREMENTS_TRACEABILITY.md)

## Context

The original AmeriDrive project brief contains obsolete Godot wording, including “fresh Godot architecture” and “Godot game.” The repository rules, installed dependencies, and browser-game studio direction instead require PlayCanvas, TypeScript, and Vite. This is a specification conflict, not two equally valid implementation options.

The original brief remains the preservation copy. Its Godot wording must be superseded explicitly rather than silently removed so that requirements and the approval trail remain auditable.

## Decision

AmeriDrive is a browser-native PlayCanvas game:

- **Engine:** PlayCanvas **2.25.0**, pinned exactly.
- **Language/build:** TypeScript **~6.0.3** and Vite **^8.3.8**.
- **Package workflow:** npm with `package-lock.json`; the obsolete `bun.lock` is not part of the workflow.
- **Runtime:** Chrome deployment, requesting WebGPU with a required WebGL 2 fallback.
- **Application model:** PlayCanvas `AppBase`, entities, components, and resource handlers composed from TypeScript modules.
- **Delivery:** a static Vite-built site served over HTTP(S), with same-origin versioned data and self-hosted physics assets.

Godot and Three.js are not implementation options. Existing PlayCanvas systems and Inspector wiring are retained; no engine replacement or broad rewrite is authorized.

The Godot references in the original brief are superseded by [SPEC_ERRATUM.md](../SPEC_ERRATUM.md). Product features remain traceable to the unified M0–M10 plan rather than being discarded with the obsolete engine terminology.

Android Auto and Apple CarPlay are not browser rendering targets. Any companion work is a separate native feasibility effort in M10 and cannot block or replace the game's own infotainment.

## Alternatives considered

| Alternative                           | Decision | Reason                                                                                                                            |
| ------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Implement the Godot wording literally | Rejected | Conflicts with the approved browser stack and would replace the installed engine and toolchain.                                   |
| Rewrite in Three.js                   | Rejected | Explicitly forbidden and unnecessary; PlayCanvas already supplies the application, rendering, and physics integration boundaries. |
| Support both Godot and PlayCanvas     | Rejected | Doubles engine adapters, content tooling, QA, and specification ambiguity without a product requirement.                          |
| Silently find/replace “Godot”         | Rejected | Destroys the audit trail and obscures which requirements need browser-specific interpretation.                                    |

## Consequences

- PlayCanvas API declarations and the pinned engine version govern implementation.
- Rendering, physics, input, camera, UI, world, and data systems remain modular; engine-agnostic GIS contracts stay pure TypeScript.
- WebGL 2 remains a supported product baseline, not merely a diagnostic fallback.
- Browser and Chromebook constraints are primary design inputs.
- Native Android Auto/CarPlay feasibility, if pursued, produces separate reports or applications—not a claim that those platforms host the PlayCanvas game.
- Engine-selection approval does **not** constitute acceptance of the overall M0 milestone.

## Acceptance criteria

- This ADR, the formal erratum, and the requirements traceability matrix are linked from the project documentation.
- The original Godot wording remains identifiable and is explicitly marked superseded.
- Implementation and QA use PlayCanvas + TypeScript + Vite; no Godot or Three.js runtime path is introduced.
- Feature requirements map to browser milestones or to the separate M10 native investigation.
