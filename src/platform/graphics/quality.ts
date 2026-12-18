export const QUALITY_TIERS = ['low', 'medium', 'high'] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];
export type QualityPreference = QualityTier | 'auto';

export interface QualityPreset {
    tier: QualityTier;
    label: string;
    maxPixelRatio: number;
    /** Internal render resolution multiplier (foundation for adaptive resolution). */
    renderScale: number;
    targetFps: number;
}

/**
 * Provisional presets; M0 ratifies them as targets and later milestones tune
 * them on measured reference hardware. Low tier keeps an internal ~720p target
 * on a 1080p Chromebook panel instead of relying on a fixed DPR cap.
 */
export const QUALITY_PRESETS: Record<QualityTier, QualityPreset> = {
    low: { tier: 'low', label: 'Low (Chromebook target)', maxPixelRatio: 1, renderScale: 0.67, targetFps: 30 },
    medium: { tier: 'medium', label: 'Medium', maxPixelRatio: 1.25, renderScale: 0.85, targetFps: 60 },
    high: { tier: 'high', label: 'High', maxPixelRatio: 2, renderScale: 1, targetFps: 60 }
};

export class QualityOverrideError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'QualityOverrideError';
    }
}

/** Reads `?quality=auto|low|medium|high`. */
export function parseQualityPreference(search: string): QualityPreference {
    const raw = new URLSearchParams(search).get('quality');
    if (raw === null || raw === '') {
        return 'auto';
    }
    if (raw === 'auto' || (QUALITY_TIERS as readonly string[]).includes(raw)) {
        return raw as QualityPreference;
    }
    throw new QualityOverrideError(`Invalid quality override "${raw}". Use ?quality=auto, low, medium, or high.`);
}

export interface QualitySignals {
    hardwareConcurrency?: number;
    deviceMemoryGb?: number;
}

/**
 * Selects a provisional quality tier from explicit override or coarse hardware
 * capability signals (not user-agent sniffing). Override always wins for QA.
 */
export function selectQualityTier(preference: QualityPreference, signals: QualitySignals = {}): QualityTier {
    if (preference !== 'auto') {
        return preference;
    }
    const memory = signals.deviceMemoryGb;
    const cores = signals.hardwareConcurrency;
    if ((memory !== undefined && memory <= 4) || (cores !== undefined && cores <= 2)) {
        return 'low';
    }
    if ((memory !== undefined && memory <= 6) || (cores !== undefined && cores <= 4)) {
        return 'medium';
    }
    return 'high';
}

export function getQualityPreset(tier: QualityTier): QualityPreset {
    return QUALITY_PRESETS[tier];
}
