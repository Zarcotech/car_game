/** Shared geographic and engine-frame value types (pure TypeScript, no engine imports). */

export interface LonLat {
    lon: number;
    lat: number;
}

export interface LonLatAlt extends LonLat {
    altM?: number;
}

/** Right-handed engine local meters: +X east, +Y up, +Z south (north = -Z). */
export type Vec3 = [number, number, number];

export interface GeoPose extends LonLat {
    altM: number;
    /** Degrees clockwise from north; 0 = north. */
    headingDeg: number;
    originRevision: number;
}

export interface GeoBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

export interface TileKey {
    z: number;
    x: number;
    y: number;
}
