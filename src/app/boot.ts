import {
    AppBase,
    AppOptions,
    CameraComponentSystem,
    CollisionComponentSystem,
    ContainerHandler,
    Entity,
    FILLMODE_FILL_WINDOW,
    LightComponentSystem,
    RESOLUTION_AUTO,
    RenderComponentSystem,
    RigidBodyComponentSystem,
    TextureHandler
} from 'playcanvas';

import type { AustinCorridorPack } from '../data/contracts/austinCorridor.ts';
import { loadAustinCorridorPack } from '../data/sources/austinCorridorPack.ts';
import type { FetchLike } from '../data/sources/http.ts';
import { loadSampleDataset } from '../data/sources/sampleDataset.ts';
import type { LoadedSampleDataset } from '../data/sources/sampleDataset.ts';
import { DriveSession } from '../gameplay/vehicle/DriveSession.ts';
import { AUSTIN_TRACK_START_WORLD, worldToAustinGeo } from '../geo/austinAnchor.ts';
import { NavSession } from '../navigation/NavSession.ts';
import { loadAmmo } from '../physics/ammo/ammoLoader.ts';
import { parseBackendPreference } from '../platform/graphics/backend.ts';
import { createGameGraphicsDevice } from '../platform/graphics/device.ts';
import type { GraphicsBackendInfo } from '../platform/graphics/device.ts';
import { getQualityPreset, parseQualityPreference } from '../platform/graphics/quality.ts';
import type { QualityTier } from '../platform/graphics/quality.ts';
import { AUSTIN_LOCATION_BOUNDS, LocationCookie } from '../platform/storage/locationCookie.ts';
import { BootScreen } from '../ui/boot/BootScreen.ts';
import { DriveHud } from '../ui/hud/DriveHud.ts';
import { Minimap } from '../ui/hud/Minimap.ts';
import { NavHud } from '../ui/hud/NavHud.ts';
import { buildCorridorMapData } from '../ui/navigation/CorridorMapRenderer.ts';
import type { CorridorMapData } from '../ui/navigation/CorridorMapRenderer.ts';
import { NavMapOverlay } from '../ui/navigation/NavMapOverlay.ts';
import type { AustinWorld } from '../world/austin/austinWorldTypes.ts';
import { createAustinWorld } from '../world/austin/createAustinWorld.ts';
import { createTestTrackScene } from '../world/testTrack/createTestTrackScene.ts';
import type { TestTrackScene } from '../world/testTrack/testTrackTypes.ts';

import type { AmmoProbeDiagnostics, BootDiagnostics, DatasetDiagnostics } from './diagnostics.ts';

export type WorldMode = 'austin' | 'track';

export interface BootOptions {
    canvas?: HTMLCanvasElement;
    search?: string;
    baseUri?: string;
    fetchImpl?: FetchLike;
}

export interface FollowGround {
    entity: Entity;
    update(x: number, z: number): void;
    dispose(): void;
}

export interface BootResult {
    app: AppBase;
    scene: TestTrackScene;
    drive: DriveSession;
    hud: DriveHud;
    minimap: Minimap;
    worldMode: WorldMode;
    austinWorld: AustinWorld | null;
    nav: NavSession | null;
    navHud: NavHud | null;
    navMap: NavMapOverlay | null;
    backend: GraphicsBackendInfo;
    dataset: LoadedSampleDataset;
    austinPack: { manifest: unknown; pack: AustinCorridorPack; attributionText: string } | null;
    diagnostics: BootDiagnostics;
    dispose(): void;
}

const REBASE_THRESHOLD_M = 6000;

function errorMessage(error: unknown): string {
    if (error instanceof AggregateError) {
        return error.errors.map(errorMessage).filter(Boolean).join('; ') || error.message;
    }
    if (error instanceof Error) {
        return error.message;
    }
    return String(error);
}

function datasetLabel(dataset: LoadedSampleDataset): string {
    const { stats, manifest, file } = dataset;
    return `${manifest.datasetId} v${manifest.datasetVersion} · ${stats.nodeCount} nodes · ${stats.edgeCount} edges · ${stats.poiCount} POI · ${file.id}`;
}

function createFollowGround(app: AppBase): FollowGround {
    const entity = new Entity('AustinGroundCollider');
    app.root.addChild(entity);
    entity.addComponent('collision', { type: 'box', halfExtents: [80, 2, 80] });
    entity.addComponent('rigidbody', { type: 'static', friction: 1.0, restitution: 0 });
    entity.setPosition(0, -2, 0);
    return {
        entity,
        update(x: number, z: number): void {
            const rigidbody = entity.rigidbody;
            if (rigidbody) {
                rigidbody.teleport(x, -2, z);
                rigidbody.activate();
            } else {
                entity.setPosition(x, -2, z);
            }
        },
        dispose(): void {
            entity.destroy();
        }
    };
}

/**
 * AmeriDrive application entry point. Default world is the M2 Austin I-35
 * corridor slice (`?world=austin`); `?world=track` keeps the M1 test track.
 */
export async function boot(options: BootOptions = {}): Promise<BootResult | null> {
    const root = document.documentElement;
    const screen = new BootScreen();
    const diagnostics: BootDiagnostics = { stage: 'booting', progressEvents: 0 };
    window.__AMERIDRIVE__ = diagnostics;
    root.dataset.bootState = 'loading';
    screen.setLoading('Starting AmeriDrive', 'Preparing boot sequence');

    let resizeHandler: (() => void) | null = null;
    let app: AppBase | null = null;
    let scene: TestTrackScene | null = null;
    let austinWorld: AustinWorld | null = null;
    let drive: DriveSession | null = null;
    let ground: FollowGround | null = null;
    let nav: NavSession | null = null;
    let navMap: NavMapOverlay | null = null;
    let updateHandler: ((dt: number) => void) | null = null;
    let persistHandler: (() => void) | null = null;
    let visibilityHandler: (() => void) | null = null;
    let pauseKeyHandler: ((event: KeyboardEvent) => void) | null = null;
    let disposed = false;
    let worldMode: WorldMode = 'austin';
    let austinPack: { manifest: unknown; pack: AustinCorridorPack; attributionText: string } | null = null;

    try {
        const search = options.search ?? window.location.search;
        const baseUri = options.baseUri ?? document.baseURI;
        const backendPreference = parseBackendPreference(search);
        const qualityPreference = parseQualityPreference(search);
        const params = new URLSearchParams(search);
        const probe = params.get('probe');
        if (probe !== null && probe !== '' && probe !== 'ammo') {
            throw new Error(`Unknown probe "${probe}". Supported: ?probe=ammo`);
        }
        const worldParam = params.get('world');
        if (worldParam !== null && worldParam !== '' && worldParam !== 'austin' && worldParam !== 'track') {
            throw new Error(`Unknown world "${worldParam}". Supported: ?world=austin or ?world=track`);
        }
        worldMode = worldParam === 'track' ? 'track' : 'austin';
        root.dataset.world = worldMode;

        diagnostics.stage = 'loading-data';
        screen.setLoading('Loading offline base data', 'Fetching sample manifest and artifacts');
        const dataset = await loadSampleDataset({
            baseUri,
            fetchImpl: options.fetchImpl,
            onProgress: (progress) => {
                diagnostics.progressEvents += 1;
                diagnostics.lastProgress = {
                    phase: progress.phase,
                    loadedBytes: progress.loadedBytes,
                    totalBytes: progress.totalBytes,
                    fraction: progress.fraction
                };
                screen.setProgress(progress);
            }
        });
        const datasetDiagnostics: DatasetDiagnostics = {
            datasetId: dataset.manifest.datasetId,
            datasetVersion: dataset.manifest.datasetVersion,
            fileId: dataset.file.id,
            sha256: dataset.file.sha256,
            compressedBytes: dataset.compressedBytes,
            uncompressedBytes: dataset.uncompressedBytes,
            stats: dataset.stats,
            attributionText: dataset.attributionText
        };
        diagnostics.dataset = datasetDiagnostics;

        if (worldMode === 'austin') {
            screen.setLoading('Loading Austin corridor pack', 'Fetching I-35 corridor dataset and verifying artifacts');
            const loadedPack = await loadAustinCorridorPack({
                baseUri,
                fetchImpl: options.fetchImpl,
                onProgress: (progress) => {
                    diagnostics.progressEvents += 1;
                    diagnostics.lastProgress = {
                        phase: progress.phase,
                        loadedBytes: progress.loadedBytes,
                        totalBytes: progress.totalBytes,
                        fraction: progress.fraction
                    };
                    screen.setProgress(progress);
                }
            });
            austinPack = {
                manifest: loadedPack.manifest,
                pack: loadedPack.pack,
                attributionText: loadedPack.attributionText
            };
        }

        diagnostics.stage = 'creating-graphics';
        screen.setLoading('Initializing graphics backend', 'Requesting WebGPU with WebGL 2 fallback');
        const canvas = options.canvas ?? document.getElementById('application-canvas');
        if (!(canvas instanceof HTMLCanvasElement)) {
            throw new Error('Missing #application-canvas element');
        }
        const navEl = navigator as Navigator & { deviceMemory?: number };
        const { device, info } = await createGameGraphicsDevice(canvas, {
            backend: backendPreference,
            quality: qualityPreference,
            hardwareConcurrency: navigator.hardwareConcurrency,
            deviceMemoryGb: navEl.deviceMemory
        });
        diagnostics.backend = info;
        root.dataset.backend = info.selected;
        root.dataset.quality = info.qualityTier;

        diagnostics.stage = 'probing-ammo';
        screen.setLoading('Loading physics', 'Loading self-hosted Ammo WASM module');
        const ammoResult = await loadAmmo({ baseUri });
        const ammoProbe: AmmoProbeDiagnostics = {
            ...ammoResult,
            physicsWorldInstalled: false,
            dynamicsWorldReady: false
        };
        diagnostics.ammoProbe = ammoProbe;

        diagnostics.stage = 'starting-app';
        screen.setLoading(
            'Starting PlayCanvas',
            worldMode === 'austin' ? 'Initializing Austin corridor world' : 'Initializing M1 vehicle test track'
        );
        const createOptions = new AppOptions();
        createOptions.graphicsDevice = device;
        createOptions.componentSystems = [
            RenderComponentSystem,
            CameraComponentSystem,
            LightComponentSystem,
            RigidBodyComponentSystem,
            CollisionComponentSystem
        ];
        createOptions.resourceHandlers = [TextureHandler, ContainerHandler];

        app = new AppBase(canvas);
        app.init(createOptions);
        app.start();
        app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
        app.setCanvasResolution(RESOLUTION_AUTO);

        const currentApp = app;
        resizeHandler = (): void => {
            currentApp.resizeCanvas();
        };
        window.addEventListener('resize', resizeHandler);
        const removeResize = resizeHandler;
        app.on('destroy', () => window.removeEventListener('resize', removeResize));

        diagnostics.stage = 'initializing-game';
        let mapData: CorridorMapData | null = null;
        if (worldMode === 'austin' && austinPack) {
            screen.setLoading('Building Austin world', 'Spawning I-35 corridor, exits, POIs and vehicle');
            austinWorld = createAustinWorld(app, austinPack.pack);
            scene = austinWorld;
            ground = createFollowGround(app);
            mapData = buildCorridorMapData(austinPack.pack);
            nav = new NavSession(austinPack.pack);
        } else {
            screen.setLoading('Building test track', 'Spawning vehicle and static colliders');
            scene = createTestTrackScene(app);
        }
        const currentScene = scene;
        const currentAustinWorld = austinWorld;

        diagnostics.scene = {
            rootName: currentScene.root.name,
            entities: currentScene.root.children.map((child) => child.name),
            hasStarterCube: app.root.findByName('cube') !== null
        };

        const rigidBodySystem = (
            app.systems as unknown as {
                rigidbody?: RigidBodyComponentSystem;
            }
        ).rigidbody;
        const physicsWorld = rigidBodySystem?.physicsWorld ?? null;
        const dynamicsWorld = rigidBodySystem?.dynamicsWorld ?? null;
        const physicsTimestep = rigidBodySystem?.fixedTimeStep ?? 1 / 60;
        const physicsMaxSubSteps = rigidBodySystem?.maxSubSteps ?? 10;
        ammoProbe.physicsWorldInstalled = Boolean(physicsWorld);
        ammoProbe.dynamicsWorldReady = Boolean(dynamicsWorld);
        if (!physicsWorld || !dynamicsWorld || !rigidBodySystem) {
            throw new Error('Ammo loaded but the PlayCanvas Ammo physics world was not installed');
        }

        const locationCookie =
            worldMode === 'austin'
                ? new LocationCookie(undefined, undefined, AUSTIN_LOCATION_BOUNDS)
                : new LocationCookie();
        const startGeo =
            worldMode === 'austin' && currentScene
                ? worldToAustinGeo(currentScene.spawn.position[0], currentScene.spawn.position[2])
                : worldToAustinGeo(AUSTIN_TRACK_START_WORLD[0], AUSTIN_TRACK_START_WORLD[2]);

        drive = new DriveSession({ app, scene: currentScene });
        diagnostics.simulation = {
            fixedTimeStep: physicsTimestep,
            maxSubSteps: physicsMaxSubSteps,
            vehicleReady: false
        };

        // Session floating origin in anchor-world metres (Austin mode only).
        let originX = 0;
        let originZ = 0;
        let originRevision = 0;
        let logicalX = 0;
        let logicalZ = 0;

        const hud = new DriveHud();
        const minimap = new Minimap();
        const navHud = worldMode === 'austin' ? new NavHud() : null;
        if (mapData && nav) {
            minimap.configureCorridor(mapData, currentScene.spawn.position[0], currentScene.spawn.position[2]);
            navMap = new NavMapOverlay({
                nav,
                mapData,
                start: [currentScene.spawn.position[0], currentScene.spawn.position[2]],
                getPlayer: () => ({ x: logicalX, z: logicalZ, headingDeg: drive?.getSnapshot().headingDeg ?? 0 }),
                onVisibilityChange: (open) => setPaused(open)
            });
        }

        drive.update(0);
        let restoredFromCookie = false;
        const savedLocation = locationCookie.load();
        if (savedLocation) {
            drive.restorePose({
                position: [savedLocation.x, savedLocation.y, savedLocation.z],
                headingDeg: savedLocation.headingDeg
            });
            restoredFromCookie = true;
        }
        let initialSnapshot = drive.getSnapshot();
        if (currentAustinWorld) {
            // Spawn/large saved positions start far from the anchor origin: establish the session origin at the player.
            logicalX = initialSnapshot.position[0] + originX;
            logicalZ = initialSnapshot.position[2] + originZ;
            if (Math.hypot(initialSnapshot.position[0], initialSnapshot.position[2]) > REBASE_THRESHOLD_M) {
                originX = logicalX;
                originZ = logicalZ;
                originRevision = 1;
                drive.shiftWorld(originX, originZ);
                currentAustinWorld.setOriginOffset(originX, originZ);
                initialSnapshot = drive.getSnapshot();
                logicalX = initialSnapshot.position[0] + originX;
                logicalZ = initialSnapshot.position[2] + originZ;
            }
            ground?.update(initialSnapshot.position[0], initialSnapshot.position[2]);
            currentAustinWorld.update(initialSnapshot.position[0], initialSnapshot.position[2]);
        } else {
            logicalX = initialSnapshot.position[0];
            logicalZ = initialSnapshot.position[2];
        }

        diagnostics.vehicle = initialSnapshot;
        diagnostics.simulation.vehicleReady = initialSnapshot.ready;
        const setMapDiagnostics = (x: number, z: number): void => {
            const geo = worldToAustinGeo(x, z);
            diagnostics.map = {
                lat: geo.lat,
                lon: geo.lon,
                startLat: startGeo.lat,
                startLon: startGeo.lon,
                restoredFromCookie
            };
        };
        setMapDiagnostics(logicalX, logicalZ);

        const preset = getQualityPreset(info.qualityTier as QualityTier);
        const backendText = info.selected === 'webgpu' ? 'WebGPU' : 'WebGL 2';
        const qualityText = `${info.qualityTier} (${preset.maxPixelRatio}x DPR cap, ${Math.round(preset.renderScale * 100)}% render scale)`;
        screen.setReady({
            backend: backendText,
            quality: qualityText,
            dataset: worldMode === 'austin' ? 'Austin I-35 corridor' : datasetLabel(dataset),
            attribution: austinPack ? austinPack.attributionText : dataset.attributionText
        });
        const runtimeDataset = worldMode === 'austin' ? 'austin-corridor v2.0.0' : 'austin-sample v1.0.0';
        hud.setRuntime(
            `${backendText} · ${info.qualityTier} quality · ${runtimeDataset}`,
            austinPack ? austinPack.attributionText : dataset.attributionText
        );
        const initialNav = nav ? nav.update({ x: logicalX, z: logicalZ }, 0) : null;
        hud.update(initialSnapshot);
        navHud?.update(initialNav);
        minimap.show();
        minimap.update(initialSnapshot, worldMode === 'austin' ? { x: logicalX, z: logicalZ } : undefined, initialNav);

        const setPaused = (value: boolean): void => {
            currentDrive.setPaused(value);
            if (rigidBodySystem) {
                rigidBodySystem.timeScale = value ? 0 : 1;
            }
            diagnostics.paused = value;
            if (value) {
                persistLocation();
            }
        };
        pauseKeyHandler = (event: KeyboardEvent): void => {
            const target = event.target as HTMLElement | null;
            const typing =
                target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable === true;
            if (event.code === 'KeyP' && !typing && !navMap?.isOpen) {
                event.preventDefault();
                setPaused(!currentDrive.paused);
            }
        };
        window.addEventListener('keydown', pauseKeyHandler);
        let hudAccumulator = 0;
        let saveAccumulator = 0;
        const currentDrive = drive;
        const currentNav = nav;
        const currentNavHud = navHud;
        const currentNavMap = navMap;
        const currentGround = ground;
        const persistLocation = (): void => {
            const snapshot = currentDrive.getSnapshot();
            if (!snapshot.ready) {
                return;
            }
            locationCookie.save({
                x: snapshot.position[0] + originX,
                y: snapshot.position[1],
                z: snapshot.position[2] + originZ,
                headingDeg: snapshot.headingDeg
            });
        };
        persistHandler = persistLocation;
        visibilityHandler = (): void => {
            if (document.visibilityState === 'hidden') {
                persistLocation();
            }
        };
        window.addEventListener('pagehide', persistHandler);
        document.addEventListener('visibilitychange', visibilityHandler);

        updateHandler = (dt: number): void => {
            let snapshot = currentDrive.update(dt);
            logicalX = snapshot.position[0] + originX;
            logicalZ = snapshot.position[2] + originZ;
            if (worldMode === 'austin' && currentAustinWorld) {
                logicalX = snapshot.position[0] + originX;
                logicalZ = snapshot.position[2] + originZ;
                if (Math.hypot(snapshot.position[0], snapshot.position[2]) > REBASE_THRESHOLD_M) {
                    const newOriginX = logicalX;
                    const newOriginZ = logicalZ;
                    const dx = newOriginX - originX;
                    const dz = newOriginZ - originZ;
                    originX = newOriginX;
                    originZ = newOriginZ;
                    originRevision += 1;
                    currentDrive.shiftWorld(dx, dz);
                    currentAustinWorld.setOriginOffset(originX, originZ);
                    snapshot = currentDrive.getSnapshot();
                    logicalX = snapshot.position[0] + originX;
                    logicalZ = snapshot.position[2] + originZ;
                }
                currentGround?.update(snapshot.position[0], snapshot.position[2]);
                currentAustinWorld.update(snapshot.position[0], snapshot.position[2], 0, 0);
            }
            const navSnapshot = currentNav ? currentNav.update({ x: logicalX, z: logicalZ }, dt) : null;
            diagnostics.vehicle = snapshot;
            diagnostics.world = {
                mode: worldMode,
                originRevision,
                originX,
                originZ,
                logicalPosition: [logicalX, logicalZ],
                chunks: currentAustinWorld?.getStats()
            };
            if (navSnapshot) {
                diagnostics.nav = {
                    status: navSnapshot.status,
                    destinationTitle: navSnapshot.destinationTitle,
                    totalDistanceM: navSnapshot.totalDistanceM,
                    remainingDistanceM: navSnapshot.remainingDistanceM,
                    remainingDurationS: navSnapshot.remainingDurationS,
                    routeOptions: navSnapshot.routeOptions.length,
                    selectedAlternative: navSnapshot.selectedAlternative,
                    routeRevision: navSnapshot.routeRevision,
                    currentInstruction: navSnapshot.currentInstruction,
                    upcomingExit: navSnapshot.upcomingExit,
                    offRoute: navSnapshot.offRoute,
                    arrived: navSnapshot.arrived,
                    message: navSnapshot.message
                };
                currentNavHud?.update(navSnapshot);
            }
            if (diagnostics.simulation) {
                diagnostics.simulation.vehicleReady = snapshot.ready;
            }
            hudAccumulator += dt;
            saveAccumulator += dt;
            if (saveAccumulator >= 0.5) {
                saveAccumulator = 0;
                persistLocation();
            }
            diagnostics.paused = currentDrive.paused;
            const nearby = currentNav?.getNearestPoiWithDistance({ x: logicalX, z: logicalZ }, 90) ?? null;
            diagnostics.nearbyPoi = nearby
                ? {
                      id: nearby.poi.id,
                      name: nearby.poi.name,
                      category: nearby.poi.category,
                      distanceM: nearby.distanceM
                  }
                : null;
            if (hudAccumulator >= 0.1) {
                hudAccumulator = 0;
                hud.setNearbyPoi(
                    nearby
                        ? `Near ${nearby.poi.name} · ${nearby.poi.category.replace('_', ' ')} · ${Math.round(nearby.distanceM)} m`
                        : null
                );
                hud.update(snapshot);
                minimap.update(
                    snapshot,
                    worldMode === 'austin' ? { x: logicalX, z: logicalZ } : undefined,
                    navSnapshot
                );
                setMapDiagnostics(logicalX, logicalZ);
                currentNavMap?.update();
            }
        };
        app.on('update', updateHandler);

        diagnostics.stage = 'ready';
        root.dataset.bootState = 'ready';

        const result: BootResult = {
            app,
            scene: currentScene,
            drive: currentDrive,
            hud,
            minimap,
            worldMode,
            austinWorld: currentAustinWorld,
            nav: currentNav,
            navHud: currentNavHud,
            navMap: currentNavMap,
            backend: info,
            dataset,
            austinPack,
            diagnostics,
            dispose(): void {
                if (disposed) {
                    return;
                }
                disposed = true;
                if (app && updateHandler) {
                    app.off('update', updateHandler);
                }
                if (persistHandler) {
                    window.removeEventListener('pagehide', persistHandler);
                }
                if (visibilityHandler) {
                    document.removeEventListener('visibilitychange', visibilityHandler);
                }
                if (pauseKeyHandler) {
                    window.removeEventListener('keydown', pauseKeyHandler);
                }
                currentNavMap?.dispose();
                currentGround?.dispose();
                currentDrive.dispose();
                currentScene.dispose();
                if (resizeHandler) {
                    window.removeEventListener('resize', resizeHandler);
                }
                app?.destroy();
            }
        };
        return result;
    } catch (error) {
        const message = errorMessage(error);
        diagnostics.stage = 'error';
        diagnostics.error = message;
        root.dataset.bootState = 'error';
        console.error('[AmeriDrive] Boot failed:', error);
        try {
            if (app && updateHandler) {
                app.off('update', updateHandler);
            }
            if (persistHandler) {
                window.removeEventListener('pagehide', persistHandler);
            }
            if (visibilityHandler) {
                document.removeEventListener('visibilitychange', visibilityHandler);
            }
            if (pauseKeyHandler) {
                window.removeEventListener('keydown', pauseKeyHandler);
            }
            navMap?.dispose();
            ground?.dispose();
            drive?.dispose();
            scene?.dispose();
        } catch {
            // Best-effort cleanup on boot failure.
        }
        screen.showError(message, () => window.location.reload());
        return null;
    }
}
