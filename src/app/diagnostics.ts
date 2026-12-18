import type { SampleGraphStats } from '../data/formats/sampleGraph.ts';
import type { VehicleSnapshot } from '../gameplay/vehicle/types.ts';
import type { NavSnapshot } from '../navigation/NavSession.ts';
import type { AmmoProbeResult } from '../physics/ammo/ammoLoader.ts';
import type { GraphicsBackendInfo } from '../platform/graphics/device.ts';
import type { AustinWorldStats } from '../world/austin/austinWorldTypes.ts';

export type BootStage =
    | 'booting'
    | 'loading-data'
    | 'creating-graphics'
    | 'probing-ammo'
    | 'starting-app'
    | 'initializing-game'
    | 'ready'
    | 'error';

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

export interface SceneDiagnostics {
    rootName: string;
    entities: string[];
    hasStarterCube: boolean;
}

export interface SimulationDiagnostics {
    fixedTimeStep: number;
    maxSubSteps: number;
    vehicleReady: boolean;
}

export interface MapDiagnostics {
    lat: number;
    lon: number;
    startLat: number;
    startLon: number;
    restoredFromCookie: boolean;
}

export interface WorldDiagnostics {
    mode: 'austin' | 'track';
    originRevision: number;
    originX: number;
    originZ: number;
    logicalPosition: [number, number];
    chunks?: AustinWorldStats;
}

export interface NavDiagnostics {
    status: NavSnapshot['status'];
    destinationTitle: string | null;
    totalDistanceM: number;
    remainingDistanceM: number;
    remainingDurationS: number;
    routeOptions: number;
    selectedAlternative: number;
    routeRevision: number;
    currentInstruction: NavSnapshot['currentInstruction'];
    upcomingExit: NavSnapshot['upcomingExit'];
    offRoute: boolean;
    arrived: boolean;
    message: string | null;
}

export interface BootDiagnostics {
    stage: BootStage;
    progressEvents: number;
    lastProgress?: BootProgressSnapshot;
    backend?: GraphicsBackendInfo;
    dataset?: DatasetDiagnostics;
    scene?: SceneDiagnostics;
    simulation?: SimulationDiagnostics;
    vehicle?: VehicleSnapshot;
    world?: WorldDiagnostics;
    nav?: NavDiagnostics;
    map?: MapDiagnostics;
    nearbyPoi?: { id: number; name: string; category: string; distanceM: number } | null;
    paused?: boolean;
    ammoProbe?: AmmoProbeDiagnostics | null;
    error?: string;
}

declare global {
    interface Window {
        __AMERIDRIVE__?: BootDiagnostics;
    }
}

export {};
