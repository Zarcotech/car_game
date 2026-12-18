export const BACKEND_PREFERENCES = ['auto', 'webgpu', 'webgl2'] as const;
export type BackendPreference = (typeof BACKEND_PREFERENCES)[number];
export type BackendName = 'webgpu' | 'webgl2';

export class BackendOverrideError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'BackendOverrideError';
    }
}

/** Reads `?backend=auto|webgpu|webgl2` for QA/forced-backend runs. */
export function parseBackendPreference(search: string): BackendPreference {
    const raw = new URLSearchParams(search).get('backend');
    if (raw === null || raw === '') {
        return 'auto';
    }
    if ((BACKEND_PREFERENCES as readonly string[]).includes(raw)) {
        return raw as BackendPreference;
    }
    throw new BackendOverrideError(
        `Invalid backend override "${raw}". Use ?backend=auto, ?backend=webgpu, or ?backend=webgl2.`
    );
}

/**
 * Device type order passed to PlayCanvas `createGraphicsDevice`.
 * Auto and forced WebGPU request WebGPU first; PlayCanvas appends WebGL2 as
 * fallback. Forced WebGPU is enforced by verifying the selected device after
 * creation. Forced WebGL2 requests only WebGL2.
 */
export function planDeviceTypes(preference: BackendPreference): string[] {
    switch (preference) {
        case 'webgl2':
            return ['webgl2'];
        case 'webgpu':
        case 'auto':
            return ['webgpu', 'webgl2'];
    }
}

export function backendLabel(backend: BackendName): string {
    return backend === 'webgpu' ? 'WebGPU' : 'WebGL 2';
}
