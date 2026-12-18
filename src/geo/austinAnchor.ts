import type { Vec3Tuple } from '../gameplay/vehicle/vehicleSpec.ts';

import { metersPerDegLat, metersPerDegLon } from './geodesy.ts';
import type { LonLat } from './types.ts';

/**
 * M1 test-track georeference: the synthetic 580 m track is anchored at
 * downtown Austin, Texas (I-35 corridor). Engine +X is east and +Z is south
 * (north = -Z), matching the project's local ENU convention.
 */
export const AUSTIN_ANCHOR: Readonly<LonLat> = Object.freeze({ lat: 30.2672, lon: -97.7431 });

export const AUSTIN_TRACK_START_WORLD: Readonly<Vec3Tuple> = Object.freeze([0, 0.86, -230]);

export function worldToAustinGeo(x: number, z: number): LonLat {
    const metersLat = metersPerDegLat(AUSTIN_ANCHOR.lat);
    const metersLon = metersPerDegLon(AUSTIN_ANCHOR.lat);
    return {
        lat: AUSTIN_ANCHOR.lat - z / metersLat,
        lon: AUSTIN_ANCHOR.lon + x / metersLon
    };
}

export function formatAustinCoords(x: number, z: number): string {
    const { lat, lon } = worldToAustinGeo(x, z);
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = lon >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(5)}°${ns}, ${Math.abs(lon).toFixed(5)}°${ew}`;
}
