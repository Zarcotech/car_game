import { Entity } from 'playcanvas';
import type { AppBase, StandardMaterial } from 'playcanvas';

import type { AustinCorridorContext } from './austinGeo.ts';
import { ChunkGeometry } from './austinGeometry.ts';
import type { BucketSpec } from './austinGeometry.ts';
import type { AustinMaterials } from './austinMaterials.ts';
import { buildChunkDecor, buildChunkRoads, addOverpass, addPoiSite } from './austinProps.ts';
import type { AustinSignTextures } from './austinSigns.ts';
import { addExitGantry, addExitSign } from './austinSigns.ts';

/**
 * Streamed corridor chunks. Each chunk is one Entity under the draw root,
 * containing merged static meshes per material (roads, markings, guardrails,
 * POI buildings, decoration) plus its exit/guide signs. Building a chunk is
 * synchronous and deterministic; the streamer caps work at one chunk per
 * `update()` so frame time never spikes.
 */

export interface AustinChunkBuildResult {
    entity: Entity;
    meshes: { destroy(): void }[];
}

/** Bucket plan: one merged mesh per material per chunk. */
export function chunkBucketSpecs(mats: AustinMaterials): BucketSpec[] {
    const shadow = (name: string, material: StandardMaterial, castShadows: boolean): BucketSpec => ({
        name,
        material,
        castShadows
    });
    return [
        shadow('asphalt', mats.asphalt, false),
        shadow('shoulder', mats.shoulder, false),
        shadow('grass', mats.grass, false),
        shadow('lineWhite', mats.lineWhite, false),
        shadow('lineAmber', mats.lineAmber, false),
        shadow('laneDash', mats.laneDash, false),
        shadow('guardrail', mats.guardrail, true),
        shadow('poleDark', mats.poleDark, false),
        shadow('concrete', mats.concrete, true),
        shadow('facadeRetail', mats.facadeRetail, true),
        shadow('facadeMotel', mats.facadeMotel, true),
        shadow('facadeWarehouse', mats.facadeWarehouse, true),
        shadow('roofDark', mats.roofDark, false),
        shadow('window', mats.window, false),
        shadow('treeTrunk', mats.treeTrunk, false),
        shadow('treeFoliage', mats.treeFoliage, true),
        shadow('scrub', mats.scrub, false),
        shadow('mesa', mats.mesa, false),
        shadow('lampGlow', mats.lampGlow, false),
        shadow('gasFascia', mats.gasFascia, false),
        shadow('gasPrice', mats.gasPrice, false),
        shadow('cladding', mats.cladding, false),
        shadow('shield', mats.interstateShield, false)
    ];
}

export class AustinChunk {
    readonly entity: Entity;
    readonly index: number;
    readonly key: string;
    private readonly ctx: AustinCorridorContext;
    private readonly mats: AustinMaterials;
    private readonly device: AppBase['graphicsDevice'];
    private readonly signTextures: AustinSignTextures;
    private readonly geom: ChunkGeometry;
    private built = false;

    constructor(
        index: number,
        key: string,
        ctx: AustinCorridorContext,
        mats: AustinMaterials,
        device: AppBase['graphicsDevice'],
        signTextures: AustinSignTextures,
        parent: Entity
    ) {
        this.index = index;
        this.key = key;
        this.ctx = ctx;
        this.mats = mats;
        this.device = device;
        this.signTextures = signTextures;
        this.entity = new Entity(key);
        parent.addChild(this.entity);
        this.geom = new ChunkGeometry(chunkBucketSpecs(this.mats));
    }

    get isBuilt(): boolean {
        return this.built;
    }

    /** Deterministically builds all chunk content (roads, POIs, decor, signs). */
    build(): void {
        if (this.built) {
            return;
        }
        this.built = true;
        const { ctx, mats, index } = this;

        buildChunkRoads(ctx, index, this.geom, mats);
        for (const spec of ctx.overpasses) {
            const { z0, z1 } = ctx.chunkZRange(index);
            if (spec.at.z >= z0 - 60 && spec.at.z <= z1 + 60) {
                addOverpass(this.geom, mats, spec);
            }
        }
        for (const placed of ctx.poisByChunk[index]) {
            addPoiSite(this.geom, mats, placed);
        }
        for (const placed of ctx.exitsByChunk[index]) {
            addExitSign(this.geom, mats, this.signTextures, placed);
            if (placed.major) {
                addExitGantry(this.geom, mats, this.signTextures, placed);
            }
        }
        buildChunkDecor(ctx, index, this.geom, mats);
        this.geom.buildMeshEntities(this.device, this.entity);
    }

    /** Destroys the chunk's entities and meshes. */
    destroy(): void {
        this.geom.destroyMeshes();
        this.entity.destroy();
        this.built = false;
    }
}

export interface StreamPolicy {
    /** Chunks kept loaded ahead of/behind the current one. */
    lookaheadAhead: number;
    lookaheadBehind: number;
    /** Hysteresis band before unloading. */
    unloadBehind: number;
    unloadAhead: number;
    /** Max chunks built per update tick. */
    buildsPerTick: number;
}

export const DEFAULT_STREAM_POLICY: StreamPolicy = {
    lookaheadBehind: 1,
    lookaheadAhead: 2,
    unloadBehind: 2,
    unloadAhead: 3,
    buildsPerTick: 1
};

/** Chunk streaming state machine over the corridor band indexes. */
export class AustinChunkStreamer {
    readonly chunks = new Map<number, AustinChunk>();
    private readonly queue: number[] = [];
    private readonly ctx: AustinCorridorContext;
    private readonly mats: AustinMaterials;
    private readonly app: AppBase;
    private readonly signTextures: AustinSignTextures;
    private readonly container: Entity;
    private readonly policy: StreamPolicy;
    lastPlayerIndex = -1;

    constructor(
        ctx: AustinCorridorContext,
        mats: AustinMaterials,
        app: AppBase,
        signTextures: AustinSignTextures,
        container: Entity,
        policy: StreamPolicy = DEFAULT_STREAM_POLICY
    ) {
        this.ctx = ctx;
        this.mats = mats;
        this.app = app;
        this.signTextures = signTextures;
        this.container = container;
        // Own a private copy so velocity bias never leaks between worlds.
        this.policy = { ...policy };
    }

    /**
     * Streams around the player position (current world coordinates + tracked
     * origin offset). Builds at most `buildsPerTick` chunks per call.
     */
    update(_playerX: number, playerZ: number, _originX: number, originZ: number): void {
        // Anchor-space z (chunk layout is in pack coordinates).
        const anchorZ = playerZ + originZ;
        const band = this.ctx.chunkIndexOfZ(anchorZ);
        this.lastPlayerIndex = band;

        // Velocity-biased look-ahead uses the raw z direction (corridor runs N-S).
        // The caller applies bias by widening the window; here we use the policy.
        const want = new Set<number>();
        for (let i = band - this.policy.lookaheadBehind; i <= band + this.policy.lookaheadAhead; i++) {
            const clamped = Math.max(0, Math.min(this.ctx.chunkCount - 1, i));
            want.add(clamped);
        }
        for (const index of want) {
            if (!this.chunks.has(index) && !this.queue.includes(index)) {
                this.queue.push(index);
            }
        }
        // Closest-to-player first.
        this.queue.sort((a, b) => Math.abs(a - band) - Math.abs(b - band));

        const builds = Math.min(this.policy.buildsPerTick, this.queue.length);
        for (let n = 0; n < builds; n++) {
            const index = this.queue.shift();
            if (index === undefined || this.chunks.has(index)) {
                continue;
            }
            const chunk = new AustinChunk(
                index,
                this.ctx.chunkKey(index),
                this.ctx,
                this.mats,
                this.app.graphicsDevice,
                this.signTextures,
                this.container
            );
            chunk.build();
            this.chunks.set(index, chunk);
        }

        // Unload outside the hysteresis band.
        for (const [index, chunk] of this.chunks) {
            const keep = index >= band - this.policy.unloadBehind && index <= band + this.policy.unloadAhead;
            if (!keep) {
                chunk.destroy();
                this.chunks.delete(index);
            }
        }
    }

    /** Velocity-biased window tweak: widen forward when driving south (+z). */
    bias(velocityZ: number): void {
        if (velocityZ > 1) {
            this.policy.lookaheadAhead = 2;
            this.policy.lookaheadBehind = 1;
        } else if (velocityZ < -1) {
            this.policy.lookaheadAhead = 1;
            this.policy.lookaheadBehind = 2;
        }
    }

    /** Immediately builds the spawn chunk pair (visible on the first frame). */
    prime(indexes: number[]): void {
        for (const index of indexes) {
            const clamped = Math.max(0, Math.min(this.ctx.chunkCount - 1, index));
            if (this.chunks.has(clamped)) {
                continue;
            }
            const chunk = new AustinChunk(
                clamped,
                this.ctx.chunkKey(clamped),
                this.ctx,
                this.mats,
                this.app.graphicsDevice,
                this.signTextures,
                this.container
            );
            chunk.build();
            this.chunks.set(clamped, chunk);
        }
        this.queue.length = 0;
    }

    stats(): { loaded: number; total: number; pending: number; keys: string[]; last: string } {
        const keys = [...this.chunks.values()].map((c) => c.key).sort();
        return {
            loaded: this.chunks.size,
            total: this.ctx.chunkCount,
            pending: this.queue.length,
            keys,
            last: this.lastPlayerIndex >= 0 ? this.ctx.chunkKey(this.lastPlayerIndex) : ''
        };
    }

    dispose(): void {
        for (const chunk of this.chunks.values()) {
            chunk.destroy();
        }
        this.chunks.clear();
        this.queue.length = 0;
    }
}
