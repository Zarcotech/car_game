import { WasmModule } from 'playcanvas';

import { resolveSameOriginUrl } from '../../data/sources/http.ts';

export const AMMO_PAYLOAD_VERSION = 'ammojs-typed@1.1.0 (ammo.wasm.js + ammo.wasm.wasm, vendored in public/ammo)';
export const AMMO_GLUE_PATH = 'ammo/ammo.wasm.js';
export const AMMO_WASM_PATH = 'ammo/ammo.wasm.wasm';
export const AMMO_LOAD_TIMEOUT_MS = 15000;

export class AmmoLoadError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'AmmoLoadError';
    }
}

export interface AmmoModuleLike {
    btRaycastVehicle?: unknown;
    btDefaultVehicleRaycaster?: unknown;
    btVehicleTuning?: unknown;
    btScaledBvhTriangleMeshShape?: unknown;
    btDiscreteDynamicsWorld?: unknown;
    [key: string]: unknown;
}

export interface AmmoProbeResult {
    available: boolean;
    version: string;
    glueUrl: string;
    wasmUrl: string;
    hasRaycastVehicle: boolean;
    hasVehicleRaycaster: boolean;
    hasVehicleTuning: boolean;
    hasScaledTriangleMesh: boolean;
    hasDynamicsWorld: boolean;
}

export interface LoadAmmoOptions {
    baseUri: string;
    timeoutMs?: number;
}

interface AmmoGlobalScope {
    Ammo?: AmmoModuleLike;
}

export function resolveAmmoUrls(baseUri: string): { glueUrl: string; wasmUrl: string } {
    return {
        glueUrl: resolveSameOriginUrl(AMMO_GLUE_PATH, baseUri),
        wasmUrl: resolveSameOriginUrl(AMMO_WASM_PATH, baseUri)
    };
}

export function probeAmmoApi(ammo: AmmoModuleLike, glueUrl: string, wasmUrl: string): AmmoProbeResult {
    const has = (name: keyof AmmoModuleLike): boolean => typeof ammo[name] === 'function';
    const result: AmmoProbeResult = {
        available: true,
        version: AMMO_PAYLOAD_VERSION,
        glueUrl,
        wasmUrl,
        hasRaycastVehicle: has('btRaycastVehicle'),
        hasVehicleRaycaster: has('btDefaultVehicleRaycaster'),
        hasVehicleTuning: has('btVehicleTuning'),
        hasScaledTriangleMesh: has('btScaledBvhTriangleMeshShape'),
        hasDynamicsWorld: has('btDiscreteDynamicsWorld')
    };
    if (
        !result.hasRaycastVehicle ||
        !result.hasVehicleRaycaster ||
        !result.hasVehicleTuning ||
        !result.hasScaledTriangleMesh ||
        !result.hasDynamicsWorld
    ) {
        throw new AmmoLoadError('Ammo payload is missing required Bullet vehicle/physics APIs');
    }
    return result;
}

/**
 * Loads the self-hosted Ammo WASM build through PlayCanvas's WasmModule so the
 * engine's RigidBodyComponentSystem can install AmmoPhysicsWorld. M0 validates
 * this path only; M1 consumes it for the vehicle.
 */
export async function loadAmmo(options: LoadAmmoOptions): Promise<AmmoProbeResult> {
    const { glueUrl, wasmUrl } = resolveAmmoUrls(options.baseUri);
    const timeoutMs = options.timeoutMs ?? AMMO_LOAD_TIMEOUT_MS;
    let reportedError: unknown = null;
    WasmModule.setConfig('Ammo', {
        glueUrl,
        wasmUrl,
        errorHandler: (error) => {
            reportedError = error;
        }
    });

    let loadedInstance: AmmoModuleLike | undefined;
    await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                reject(new AmmoLoadError(`Timed out after ${timeoutMs} ms loading Ammo from ${glueUrl}`));
            }
        }, timeoutMs);
        const finish = (error: unknown): void => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            if (error) {
                reject(error instanceof Error ? error : new AmmoLoadError(String(error)));
            } else {
                resolve();
            }
        };
        WasmModule.getInstance(
            'Ammo',
            (instance) => {
                loadedInstance = instance as AmmoModuleLike | undefined;
                finish(reportedError ? new AmmoLoadError(`Ammo module failed: ${String(reportedError)}`) : null);
            },
            (error) => {
                finish(new AmmoLoadError(`Failed to load Ammo WASM module: ${String(error)}`));
            }
        );
    });

    const scope = globalThis as unknown as AmmoGlobalScope;
    const ammo = scope.Ammo ?? loadedInstance;
    if (!ammo) {
        throw new AmmoLoadError('Ammo module loaded but no global Ammo API was exposed');
    }
    // The engine's rigid-body system checks the global `Ammo` binding.
    if (!scope.Ammo) {
        scope.Ammo = ammo;
    }
    return probeAmmoApi(ammo, glueUrl, wasmUrl);
}
