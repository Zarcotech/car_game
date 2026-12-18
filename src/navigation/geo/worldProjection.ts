import { AUSTIN_ANCHOR } from '../../geo/austinAnchor.ts';
import { metersPerDegLat, metersPerDegLon } from '../../geo/geodesy.ts';

/** Engine-style horizontal world point in metres: +X east, +Z south (north = -Z). */
export interface WorldPoint {
    x: number;
    z: number;
}

/** Geographic WGS84 point in degrees. */
export interface LonLatPoint {
    lon: number;
    lat: number;
}

/**
 * Local tangent-plane metres per degree at the Austin anchor. The corridor
 * world is always placed around the shared downtown Austin anchor so routing,
 * search, rendering and gameplay agree on coordinates.
 */
const METERS_PER_DEG_LAT = metersPerDegLat(AUSTIN_ANCHOR.lat);
const METERS_PER_DEG_LON = metersPerDegLon(AUSTIN_ANCHOR.lat);

/** Projects WGS84 degrees to world metres (+X east, +Z south). */
export function lonLatToWorld(lon: number, lat: number): WorldPoint {
    return {
        x: (lon - AUSTIN_ANCHOR.lon) * METERS_PER_DEG_LON,
        z: -(lat - AUSTIN_ANCHOR.lat) * METERS_PER_DEG_LAT
    };
}

/** Inverse of {@link lonLatToWorld}. */
export function worldToLonLat(point: WorldPoint): LonLatPoint {
    return {
        lon: AUSTIN_ANCHOR.lon + point.x / METERS_PER_DEG_LON,
        lat: AUSTIN_ANCHOR.lat - point.z / METERS_PER_DEG_LAT
    };
}

/** Projects a `[lon, lat]` tuple to a `[x, z]` world tuple. */
export function lonLatToWorldTuple(lon: number, lat: number): [number, number] {
    const world = lonLatToWorld(lon, lat);
    return [world.x, world.z];
}

/** Euclidean distance between two world points in metres. */
export function worldPointDistance(a: WorldPoint, b: WorldPoint): number {
    return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Euclidean distance between two world-space coordinates in metres. */
export function worldDistanceM(ax: number, az: number, bx: number, bz: number): number {
    return Math.hypot(ax - bx, az - bz);
}

export function isFiniteWorldPoint(point: WorldPoint | null | undefined): point is WorldPoint {
    return (
        typeof point === 'object' &&
        point !== null &&
        typeof point.x === 'number' &&
        typeof point.z === 'number' &&
        Number.isFinite(point.x) &&
        Number.isFinite(point.z)
    );
}
