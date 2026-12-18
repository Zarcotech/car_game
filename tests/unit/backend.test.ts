import { describe, expect, it } from 'vitest';

import {
    BackendOverrideError,
    backendLabel,
    parseBackendPreference,
    planDeviceTypes
} from '../../src/platform/graphics/backend.ts';
import {
    QUALITY_PRESETS,
    QualityOverrideError,
    getQualityPreset,
    parseQualityPreference,
    selectQualityTier
} from '../../src/platform/graphics/quality.ts';

describe('graphics backend selection policy', () => {
    it('defaults to auto and parses explicit overrides', () => {
        expect(parseBackendPreference('')).toBe('auto');
        expect(parseBackendPreference('?backend=auto')).toBe('auto');
        expect(parseBackendPreference('?backend=webgl2')).toBe('webgl2');
        expect(parseBackendPreference('?backend=webgpu')).toBe('webgpu');
        expect(() => parseBackendPreference('?backend=gl')).toThrow(BackendOverrideError);
    });

    it('requests WebGPU first for auto/forced WebGPU and WebGL2 only when forced', () => {
        expect(planDeviceTypes('auto')).toEqual(['webgpu', 'webgl2']);
        expect(planDeviceTypes('webgpu')).toEqual(['webgpu', 'webgl2']);
        expect(planDeviceTypes('webgl2')).toEqual(['webgl2']);
        expect(backendLabel('webgpu')).toBe('WebGPU');
        expect(backendLabel('webgl2')).toBe('WebGL 2');
    });
});

describe('quality tier selection', () => {
    it('parses override and rejects invalid values', () => {
        expect(parseQualityPreference('')).toBe('auto');
        expect(parseQualityPreference('?quality=low')).toBe('low');
        expect(parseQualityPreference('?quality=medium')).toBe('medium');
        expect(parseQualityPreference('?quality=high')).toBe('high');
        expect(() => parseQualityPreference('?quality=ultra')).toThrow(QualityOverrideError);
    });

    it('honours explicit override before hardware signals', () => {
        expect(selectQualityTier('high', { hardwareConcurrency: 2, deviceMemoryGb: 4 })).toBe('high');
        expect(selectQualityTier('low', { hardwareConcurrency: 16, deviceMemoryGb: 16 })).toBe('low');
    });

    it('selects provisional tiers from coarse capability signals', () => {
        expect(selectQualityTier('auto', { hardwareConcurrency: 2, deviceMemoryGb: 8 })).toBe('low');
        expect(selectQualityTier('auto', { hardwareConcurrency: 8, deviceMemoryGb: 4 })).toBe('low');
        expect(selectQualityTier('auto', { hardwareConcurrency: 4, deviceMemoryGb: 8 })).toBe('medium');
        expect(selectQualityTier('auto', { hardwareConcurrency: 8, deviceMemoryGb: 6 })).toBe('medium');
        expect(selectQualityTier('auto', { hardwareConcurrency: 8, deviceMemoryGb: 8 })).toBe('high');
        expect(selectQualityTier('auto', {})).toBe('high');
    });

    it('exposes low-tier Chromebook preset targets', () => {
        const low = getQualityPreset('low');
        expect(low).toBe(QUALITY_PRESETS.low);
        expect(low.maxPixelRatio).toBe(1);
        expect(low.renderScale).toBeLessThan(1);
        expect(low.targetFps).toBe(30);
        expect(getQualityPreset('high').maxPixelRatio).toBe(2);
    });
});
