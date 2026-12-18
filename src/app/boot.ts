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
import { loadAmmo } from '../physics/ammo/ammoLoader.ts';
import { parseBackendPreference } from '../platform/graphics/backend.ts';
import { createGameGraphicsDevice } from '../platform/graphics/device.ts';
import type { GraphicsBackendInfo } from '../platform/graphics/device.ts';
import { getQualityPreset, parseQualityPreference } from '../platform/graphics/quality.ts';
import type { QualityTier } from '../platform/graphics/quality.ts';
import { createApplicationScene } from '../rendering/scene/applicationScene.ts';
import type { ApplicationScene } from '../rendering/scene/applicationScene.ts';
import { BootScreen } from '../ui/boot/BootScreen.ts';

import type { AmmoProbeDiagnostics, BootDiagnostics, DatasetDiagnostics } from './diagnostics.ts';

export interface BootOptions {
    canvas?: HTMLCanvasElement;
    search?: string;
    baseUri?: string;
    fetchImpl?: FetchLike;
}

export interface BootResult {
    app: AppBase;
    scene: ApplicationScene;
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
 * creates the graphics device with WebGPU→WebGL2 fallback, optionally probes
 * the Ammo WASM path, and starts the real PlayCanvas application stage.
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
    let disposed = false;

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

        let ammoProbe: AmmoProbeDiagnostics | null = null;
        if (probe === 'ammo') {
            diagnostics.stage = 'probing-ammo';
            screen.setLoading('Probing Ammo physics payload', 'Loading self-hosted WASM module');
            const result = await loadAmmo({ baseUri });
            ammoProbe = { ...result, physicsWorldInstalled: false, dynamicsWorldReady: false };
            diagnostics.ammoProbe = ammoProbe;
        } else {
            diagnostics.ammoProbe = null;
        }

        diagnostics.stage = 'starting-app';
        screen.setLoading('Starting PlayCanvas', 'Initializing AmeriDrive application stage');
        const createOptions = new AppOptions();
        createOptions.graphicsDevice = device;
        createOptions.componentSystems = [
            RenderComponentSystem,
            CameraComponentSystem,
            LightComponentSystem,
            ...(ammoProbe ? [RigidBodyComponentSystem, CollisionComponentSystem] : [])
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

        const applicationScene = createApplicationScene(app);
        diagnostics.scene = {
            rootName: applicationScene.root.name,
            entities: applicationScene.root.children.map((child) => child.name),
            hasStarterCube: app.root.findByName('cube') !== null
        };

        if (ammoProbe) {
            const rigidBodySystem = (
                app.systems as unknown as {
                    rigidbody?: RigidBodyComponentSystem;
                }
            ).rigidbody;
            const physicsWorld = rigidBodySystem?.physicsWorld ?? null;
            const dynamicsWorld = rigidBodySystem?.dynamicsWorld ?? null;
            ammoProbe.physicsWorldInstalled = Boolean(physicsWorld);
            ammoProbe.dynamicsWorldReady = Boolean(dynamicsWorld);
            if (!physicsWorld || !dynamicsWorld) {
                throw new Error('Ammo loaded but the PlayCanvas Ammo physics world was not installed');
            }
        }

        const preset = getQualityPreset(info.qualityTier as QualityTier);
        const backendText = info.selected === 'webgpu' ? 'WebGPU' : 'WebGL 2';
        const qualityText = `${info.qualityTier} (${preset.maxPixelRatio}x DPR cap, ${Math.round(preset.renderScale * 100)}% render scale)`;
        screen.setReady({
            backend: backendText,
            quality: qualityText,
            dataset: datasetLabel(dataset),
            attribution: dataset.attributionText
        });
        diagnostics.stage = 'ready';
        root.dataset.bootState = 'ready';

        const result: BootResult = {
            app,
            scene: applicationScene,
            backend: info,
            dataset,
            diagnostics,
            dispose(): void {
                if (disposed) {
                    return;
                }
                disposed = true;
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
        screen.showError(message, () => window.location.reload());
        return null;
    }
}
