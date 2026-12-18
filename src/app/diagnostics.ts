import type { SampleGraphStats } from '../data/formats/sampleGraph.ts';
import type { AmmoProbeResult } from '../physics/ammo/ammoLoader.ts';
import type { GraphicsBackendInfo } from '../platform/graphics/device.ts';

export type BootStage =
    'booting' | 'loading-data' | 'creating-graphics' | 'probing-ammo' | 'starting-app' | 'ready' | 'error';

export interface BootProgressSnapshot {
    phase: string;
    loadedBytes: number;
    totalBytes: number;
    fraction: number;
}

export interface AmmoProbeDiagnostics extends AmmoProbeResult {
    physicsWorldInstalled: boolean;
    dynamicsWorldReady: boolean;
}

export interface DatasetDiagnostics {
    datasetId: string;
    datasetVersion: string;
    fileId: string;
    sha256: string;
    compressedBytes: number;
    uncompressedBytes: number;
    stats: SampleGraphStats;
    attributionText: string;
}

export interface ApplicationSceneDiagnostics {
    rootName: string;
    entities: string[];
    hasStarterCube: boolean;
}

export interface BootDiagnostics {
    stage: BootStage;
    progressEvents: number;
    lastProgress?: BootProgressSnapshot;
    backend?: GraphicsBackendInfo;
    dataset?: DatasetDiagnostics;
    scene?: ApplicationSceneDiagnostics;
    ammoProbe?: AmmoProbeDiagnostics | null;
    error?: string;
}

declare global {
    interface Window {
        __AMERIDRIVE__?: BootDiagnostics;
    }
}

export {};
