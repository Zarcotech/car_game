import type { TestTrackScene } from '../testTrack/testTrackTypes.ts';

/** Diagnostics for the streamed Austin corridor. */
export interface AustinWorldStats {
    chunksLoaded: number;
    chunksTotal: number;
    pending: number;
    activeChunkKeys: string[];
    lastPlayerChunk: string;
    drawRootName: string;
}

/**
 * M2 Austin I-35 corridor world. Extends the M1.5 scene contract so the
 * existing DriveSession drives it unchanged, adding corridor streaming,
 * diagnostics and a floating-origin visual-shift hook.
 */
export interface AustinWorld extends TestTrackScene {
    /**
     * Streams chunks around the player. `playerWorldX/Z` are current world
     * (physics-space) coordinates; optional velocities bias the lookahead.
     */
    update(playerWorldX: number, playerWorldZ: number, velocityX?: number, velocityZ?: number): void;
    getStats(): AustinWorldStats;
    /**
     * Floating-origin visual shift: moves the environment draw root by
     * `(offsetX, offsetZ)` in local space. The vehicle, wheels and camera stay
     * in unshifted world coordinates; on rebase the lead teleports the vehicle
     * rig by the same delta it applies to the simulation, and subsequent
     * `update()` calls receive the rebased coordinates.
     */
    setOriginOffset(offsetX: number, offsetZ: number): void;
}

/** Result of one streaming step (for diagnostics/tests). */
export interface StreamStep {
    built: string[];
    unloaded: string[];
    pending: number;
}
