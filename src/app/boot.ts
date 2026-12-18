import {
    AppBase,
    AppOptions,
    CameraComponentSystem,
    CollisionComponentSystem,
    ContainerHandler,
    FILLMODE_FILL_WINDOW,
    LightComponentSystem,
    RESOLUTION_AUTO,
    RenderComponentSystem,
    RigidBodyComponentSystem,
    TextureHandler
} from 'playcanvas';

import type { FetchLike } from '../data/sources/http.ts';
import { loadSampleDataset } from '../data/sources/sampleDataset.ts';
import type { LoadedSampleDataset } from '../data/sources/sampleDataset.ts';
import { DriveSession } from '../gameplay/vehicle/DriveSession.ts';
import { AUSTIN_TRACK_START_WORLD, worldToAustinGeo } from '../geo/austinAnchor.ts';
import { loadAmmo } from '../physics/ammo/ammoLoader.ts';
import { parseBackendPreference } from '../platform/graphics/backend.ts';
import { createGameGraphicsDevice } from '../platform/graphics/device.ts';
import type { GraphicsBackendInfo } from '../platform/graphics/device.ts';
import { getQualityPreset, parseQualityPreference } from '../platform/graphics/quality.ts';
import type { QualityTier } from '../platform/graphics/quality.ts';
import { LocationCookie } from '../platform/storage/locationCookie.ts';
import { BootScreen } from '../ui/boot/BootScreen.ts';
import { DriveHud } from '../ui/hud/DriveHud.ts';
import { Minimap } from '../ui/hud/Minimap.ts';
import { createTestTrackScene } from '../world/testTrack/createTestTrackScene.ts';
import type { TestTrackScene } from '../world/testTrack/testTrackTypes.ts';

import type { AmmoProbeDiagnostics, BootDiagnostics, DatasetDiagnostics } from './diagnostics.ts';

export interface BootOptions {
    canvas?: HTMLCanvasElement;
    search?: string;
    baseUri?: string;
    fetchImpl?: FetchLike;
}

export interface BootResult {
    app: AppBase;
    scene: TestTrackScene;
    drive: DriveSession;
    hud: DriveHud;
    backend: GraphicsBackendInfo;
    dataset: LoadedSampleDataset;
    diagnostics: BootDiagnostics;
    dispose(): void;
}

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

/**
 * AmeriDrive application entry point: shows the boot UI, loads and verifies
 * the small Austin sample through the offline-to-browser data pipeline,
 * creates the graphics device with WebGPU→WebGL2 fallback, loads the
 * self-hosted Ammo physics payload, builds the M1 test track and starts the
 * live DriveSession.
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
    let drive: DriveSession | null = null;
    let updateHandler: ((dt: number) => void) | null = null;
    let persistHandler: (() => void) | null = null;
    let visibilityHandler: (() => void) | null = null;
    let disposed = false;
    const locationCookie = new LocationCookie();
    const startGeo = worldToAustinGeo(AUSTIN_TRACK_START_WORLD[0], AUSTIN_TRACK_START_WORLD[2]);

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

        diagnostics.stage = 'loading-data';
        screen.setLoading('Loading Austin sample dataset', 'Fetching manifest and verifying artifacts');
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

        diagnostics.stage = 'creating-graphics';
        screen.setLoading('Initializing graphics backend', 'Requesting WebGPU with WebGL 2 fallback');
        const canvas = options.canvas ?? document.getElementById('application-canvas');
        if (!(canvas instanceof HTMLCanvasElement)) {
            throw new Error('Missing #application-canvas element');
        }
        const nav = navigator as Navigator & { deviceMemory?: number };
        const { device, info } = await createGameGraphicsDevice(canvas, {
            backend: backendPreference,
            quality: qualityPreference,
            hardwareConcurrency: navigator.hardwareConcurrency,
            deviceMemoryGb: nav.deviceMemory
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
        screen.setLoading('Starting PlayCanvas', 'Initializing M1 vehicle test track');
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
        screen.setLoading('Building test track', 'Spawning vehicle and static colliders');
        scene = createTestTrackScene(app);
        diagnostics.scene = {
            rootName: scene.root.name,
            entities: scene.root.children.map((child) => child.name),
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

        const currentScene = scene;
        drive = new DriveSession({ app, scene: currentScene });
        diagnostics.simulation = {
            fixedTimeStep: physicsTimestep,
            maxSubSteps: physicsMaxSubSteps,
            vehicleReady: false
        };

        const hud = new DriveHud();
        const minimap = new Minimap();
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
        const initialSnapshot = drive.getSnapshot();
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
        setMapDiagnostics(initialSnapshot.position[0], initialSnapshot.position[2]);

        const preset = getQualityPreset(info.qualityTier as QualityTier);
        const backendText = info.selected === 'webgpu' ? 'WebGPU' : 'WebGL 2';
        const qualityText = `${info.qualityTier} (${preset.maxPixelRatio}x DPR cap, ${Math.round(preset.renderScale * 100)}% render scale)`;
        screen.setReady({
            backend: backendText,
            quality: qualityText,
            dataset: datasetLabel(dataset),
            attribution: dataset.attributionText
        });
        hud.setRuntime(
            `${backendText} · ${info.qualityTier} quality · ${dataset.manifest.datasetId} v${dataset.manifest.datasetVersion}`,
            dataset.attributionText
        );
        hud.update(initialSnapshot);
        minimap.show();
        minimap.update(initialSnapshot);

        let hudAccumulator = 0;
        let saveAccumulator = 0;
        const currentDrive = drive;
        const persistLocation = (): void => {
            const snapshot = currentDrive.getSnapshot();
            if (!snapshot.ready) {
                return;
            }
            locationCookie.save({
                x: snapshot.position[0],
                y: snapshot.position[1],
                z: snapshot.position[2],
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
            const snapshot = currentDrive.update(dt);
            diagnostics.vehicle = snapshot;
            if (diagnostics.simulation) {
                diagnostics.simulation.vehicleReady = snapshot.ready;
            }
            hudAccumulator += dt;
            saveAccumulator += dt;
            if (saveAccumulator >= 0.5) {
                saveAccumulator = 0;
                persistLocation();
            }
            if (hudAccumulator >= 0.1) {
                hudAccumulator = 0;
                hud.update(snapshot);
                minimap.update(snapshot);
                setMapDiagnostics(snapshot.position[0], snapshot.position[2]);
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
            backend: info,
            dataset,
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
            drive?.dispose();
            scene?.dispose();
        } catch {
            // Best-effort cleanup on boot failure.
        }
        screen.showError(message, () => window.location.reload());
        return null;
    }
}
