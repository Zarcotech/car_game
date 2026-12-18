import { DEVICETYPE_WEBGL2, DEVICETYPE_WEBGPU, createGraphicsDevice } from 'playcanvas';
import type { GraphicsDevice } from 'playcanvas';

import { backendLabel, planDeviceTypes } from './backend.ts';
import type { BackendName, BackendPreference } from './backend.ts';
import { getQualityPreset, selectQualityTier } from './quality.ts';
import type { QualityTier } from './quality.ts';

export class BackendUnavailableError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'BackendUnavailableError';
    }
}

export interface GraphicsSelectionOptions {
    backend: BackendPreference;
    quality: 'auto' | QualityTier;
    hardwareConcurrency?: number;
    deviceMemoryGb?: number;
    devicePixelRatio?: number;
}

export interface GraphicsBackendInfo {
    requested: BackendPreference;
    selected: BackendName;
    deviceType: string;
    qualityTier: QualityTier;
    maxPixelRatio: number;
    renderScale: number;
    webgpuAvailable: boolean;
}

export interface GraphicsDeviceResult {
    device: GraphicsDevice;
    info: GraphicsBackendInfo;
}

function errorMessage(error: unknown): string {
    if (error instanceof AggregateError) {
        const inner = error.errors.map(errorMessage).filter(Boolean).join('; ');
        return inner || error.message;
    }
    if (error instanceof Error) {
        return error.message;
    }
    return String(error);
}

function mapDeviceType(deviceType: string): BackendName | null {
    if (deviceType === DEVICETYPE_WEBGPU) {
        return 'webgpu';
    }
    if (deviceType === DEVICETYPE_WEBGL2) {
        return 'webgl2';
    }
    return null;
}

/**
 * Creates the PlayCanvas graphics device with explicit WebGPU + WebGL2
 * fallback policy and backend reporting.
 */
export async function createGameGraphicsDevice(
    canvas: HTMLCanvasElement,
    options: GraphicsSelectionOptions
): Promise<GraphicsDeviceResult> {
    const qualityTier = selectQualityTier(options.quality, {
        hardwareConcurrency: options.hardwareConcurrency,
        deviceMemoryGb: options.deviceMemoryGb
    });
    const preset = getQualityPreset(qualityTier);
    const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { gpu?: unknown });
    const webgpuAvailable = Boolean(nav?.gpu);
    const dpr = options.devicePixelRatio ?? (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);

    let device: GraphicsDevice;
    try {
        device = await createGraphicsDevice(canvas, {
            deviceTypes: planDeviceTypes(options.backend),
            antialias: qualityTier !== 'low',
            alpha: false,
            powerPreference: 'high-performance'
        });
    } catch (error) {
        throw new BackendUnavailableError(
            `Could not create a graphics device (requested ${options.backend}): ${errorMessage(error)}`,
            { cause: error }
        );
    }

    const selected = mapDeviceType(device.deviceType);
    if (!selected) {
        device.destroy();
        throw new BackendUnavailableError(
            `Graphics device returned unsupported backend "${device.deviceType}" (requested ${options.backend})`
        );
    }
    if (options.backend === 'webgpu' && selected !== 'webgpu') {
        device.destroy();
        throw new BackendUnavailableError(
            `WebGPU was requested with ?backend=webgpu but the device fell back to ${backendLabel(selected)}`
        );
    }
    if (options.backend === 'webgl2' && selected !== 'webgl2') {
        device.destroy();
        throw new BackendUnavailableError(
            `WebGL 2 was requested with ?backend=webgl2 but the device selected ${backendLabel(selected)}`
        );
    }

    device.maxPixelRatio = Math.min(dpr, preset.maxPixelRatio);
    const info: GraphicsBackendInfo = {
        requested: options.backend,
        selected,
        deviceType: device.deviceType,
        qualityTier,
        maxPixelRatio: device.maxPixelRatio,
        renderScale: preset.renderScale,
        webgpuAvailable
    };
    console.info(
        `[AmeriDrive] Graphics backend ${backendLabel(selected)} (requested ${options.backend}, quality ${qualityTier}, maxPixelRatio ${device.maxPixelRatio})`
    );
    return { device, info };
}
