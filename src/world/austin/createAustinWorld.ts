import { Color, Entity, FOG_LINEAR, FogParams, MeshInstance, Quat, Vec3 } from 'playcanvas';
import type { AppBase } from 'playcanvas';

import type { AustinCorridorPack } from '../../data/contracts/austinCorridor.ts';
import { buildSkyDomeMesh } from '../../rendering/proceduralMesh.ts';
import type { ResetPoint } from '../testTrack/testTrackTypes.ts';

import { AustinChunkStreamer } from './austinChunks.ts';
import { buildAustinCorridorContext } from './austinGeo.ts';
import type { AustinCorridorContext } from './austinGeo.ts';
import { createAustinMaterials } from './austinMaterials.ts';
import type { AustinMaterials } from './austinMaterials.ts';
import { AustinSignTextures } from './austinSigns.ts';
import { buildAustinVehicleRig } from './austinVehicleRig.ts';
import type { AustinWorld, AustinWorldStats } from './austinWorldTypes.ts';

/**
 * M2 Austin I-35 corridor world (vertical slice, Round Rock → Buda).
 *
 * Real OSM corridor geometry from the pack: motorway carriageways, frontage
 * roads, ramps and connectors as merged road ribbons; 49 signed exits; 69 POI
 * sites (fuel, travel centers, hotels, ...); connector overpasses; streamed in
 * 4 km chunks along the corridor with a one-build-per-frame streaming budget.
 *
 * Scene layout:
 * - `root` (AmeriDriveAustin, identity transform) holds the camera, vehicle
 *   chassis, wheels, lights and sky — everything living in simulation world
 *   coordinates.
 * - `drawRoot` (AustinDrawRoot) holds all streamed environment chunks and is
 *   the only node moved by `setOriginOffset` (floating origin).
 */
export function createAustinWorld(app: AppBase, pack: AustinCorridorPack): AustinWorld {
    const root = new Entity('AmeriDriveAustin');
    app.root.addChild(root);

    const drawRoot = new Entity('AustinDrawRoot');
    root.addChild(drawRoot);
    const chunkContainer = new Entity('AustinChunks');
    drawRoot.addChild(chunkContainer);

    const device = app.graphicsDevice;
    const mats: AustinMaterials = createAustinMaterials(device);
    const signTextures = new AustinSignTextures(device);
    const ctx: AustinCorridorContext = buildAustinCorridorContext(pack);
    const spawn = ctx.spawn;

    // Dusk lighting identical to the M1.5 look (shadow map 2048 / 140 m).
    const sun = new Entity('SunLight');
    sun.addComponent('light', {
        type: 'directional',
        color: new Color(1.0, 0.74, 0.52),
        intensity: 2.3,
        castShadows: true,
        shadowResolution: 2048,
        shadowDistance: 140
    });
    sun.setRotation(new Quat().setFromDirections(Vec3.DOWN, new Vec3(-0.55, -0.78, 0.3).normalize()));
    root.addChild(sun);
    const fill = new Entity('FillLight');
    fill.addComponent('light', {
        type: 'directional',
        color: new Color(0.5, 0.6, 0.85),
        intensity: 0.35,
        castShadows: false
    });
    fill.setRotation(new Quat().setFromDirections(Vec3.DOWN, new Vec3(0.2, -0.6, -0.3).normalize()));
    root.addChild(fill);
    app.scene.ambientLight = new Color(0.26, 0.2, 0.22);

    // Sky dome (follows the player every update).
    const sky = new Entity('SkyDome');
    sky.addComponent('render', {
        meshInstances: [new MeshInstance(buildSkyDomeMesh(device, 850, 48, 16), mats.sky)],
        castShadows: false,
        receiveShadows: false
    });
    drawRoot.addChild(sky);
    sky.setPosition(spawn.position[0], 0, spawn.position[2]);

    // Vehicle rig + camera, in simulation world coordinates under `root`.
    const yawRad = (spawn.rotationDeg[1] * Math.PI) / 180;
    const forward = new Vec3(Math.sin(yawRad), 0, Math.cos(yawRad));
    const rig = buildAustinVehicleRig(app, root, mats, spawn.position, spawn.rotationDeg[1]);

    const camera = new Entity('MainCamera');
    camera.addComponent('camera', {
        clearColor: new Color(0.35, 0.24, 0.2),
        fov: 58,
        nearClip: 0.1,
        farClip: 1400
    });
    const camPos = new Vec3(
        spawn.position[0] - forward.x * 7.2,
        spawn.position[1] + 3.05,
        spawn.position[2] - forward.z * 7.2
    );
    camera.setLocalPosition(camPos.x, camPos.y, camPos.z);
    camera.lookAt(spawn.position[0] + forward.x * 3, spawn.position[1] + 0.3, spawn.position[2] + forward.z * 3);
    root.addChild(camera);
    const fog = new FogParams();
    fog.type = FOG_LINEAR;
    fog.color = new Color(0.56, 0.4, 0.3);
    fog.start = 120;
    fog.end = 900;
    const cameraComponent = camera.camera;
    if (cameraComponent) {
        cameraComponent.fog = fog;
    }

    // Streaming.
    const streamer = new AustinChunkStreamer(ctx, mats, app, signTextures, chunkContainer);
    const spawnBand = ctx.chunkIndexOfZ(spawn.position[2]);
    streamer.prime([spawnBand, spawnBand + 1]);

    let originX = 0;
    let originZ = 0;
    let lastStats: AustinWorldStats = {
        chunksLoaded: 0,
        chunksTotal: ctx.chunkCount,
        pending: 0,
        activeChunkKeys: [],
        lastPlayerChunk: '',
        drawRootName: drawRoot.name
    };

    const toResetPoint = (spec: {
        position: [number, number, number];
        rotationDeg: [number, number, number];
    }): ResetPoint => ({
        position: [spec.position[0], spec.position[1], spec.position[2]],
        rotationDeg: [spec.rotationDeg[0], spec.rotationDeg[1], spec.rotationDeg[2]]
    });

    const world: AustinWorld = {
        root,
        camera,
        chassis: rig.chassis,
        wheels: rig.wheels,
        spawn: toResetPoint(spawn),
        resetPoints: ctx.resetPoints.map(toResetPoint),
        entityNames: root.children.map((child) => child.name),
        update(playerWorldX: number, playerWorldZ: number, _velocityX?: number, velocityZ?: number): void {
            const px = Number.isFinite(playerWorldX) ? playerWorldX : 0;
            const pz = Number.isFinite(playerWorldZ) ? playerWorldZ : 0;
            streamer.bias(velocityZ ?? 0);
            streamer.update(px, pz, originX, originZ);
            // Keep the sky dome centred on the player in world space.
            sky.setPosition(px + originX, 0, pz + originZ);
            const stats = streamer.stats();
            lastStats = {
                chunksLoaded: stats.loaded,
                chunksTotal: stats.total,
                pending: stats.pending,
                activeChunkKeys: stats.keys,
                lastPlayerChunk: stats.last,
                drawRootName: drawRoot.name
            };
        },
        getStats(): AustinWorldStats {
            return lastStats;
        },
        setOriginOffset(offsetX: number, offsetZ: number): void {
            originX = offsetX;
            originZ = offsetZ;
            drawRoot.setLocalPosition(-offsetX, 0, -offsetZ);
        },
        dispose(): void {
            streamer.dispose();
            root.destroy();
            signTextures.destroy();
            mats.destroy();
        }
    };

    // Initial stats so diagnostics are meaningful before the first update().
    const initial = streamer.stats();
    lastStats = {
        chunksLoaded: initial.loaded,
        chunksTotal: initial.total,
        pending: initial.pending,
        activeChunkKeys: initial.keys,
        lastPlayerChunk: ctx.chunkKey(spawnBand),
        drawRootName: drawRoot.name
    };

    return world;
}
