import type { LonLat, LonLatAlt, Vec3 } from './types.ts';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** WGS84 semi-major axis (m). */
export const WGS84_A = 6378137;
/** WGS84 flattening. */
export const WGS84_F = 1 / 298.257223563;
/** WGS84 first eccentricity squared. */
export const WGS84_E2 = WGS84_F * (2 - WGS84_F);

/** Mean Earth radius used for sphere-based haversine planning distances (m). */
export const MEAN_EARTH_RADIUS_M = 6371008.8;

interface Ecef {
    x: number;
    y: number;
    z: number;
}

function assertFinite(value: number, name: string): void {
    if (!Number.isFinite(value)) {
        throw new RangeError(`${name} must be a finite number`);
    }
}

export function assertLonLat(point: LonLat): void {
    assertFinite(point.lon, 'lon');
    assertFinite(point.lat, 'lat');
    if (point.lon < -180 || point.lon > 180) {
        throw new RangeError(`lon out of range [-180, 180]: ${point.lon}`);
    }
    if (point.lat < -90 || point.lat > 90) {
        throw new RangeError(`lat out of range [-90, 90]: ${point.lat}`);
    }
}

/** Meters per degree of latitude on the WGS84 ellipsoid at the given latitude. */
export function metersPerDegLat(latDeg: number): number {
    const phi = latDeg * DEG2RAD;
    const sinPhi = Math.sin(phi);
    const denom = Math.pow(1 - WGS84_E2 * sinPhi * sinPhi, 1.5);
    return (DEG2RAD * (WGS84_A * (1 - WGS84_E2))) / denom;
}

/** Meters per degree of longitude on the WGS84 ellipsoid at the given latitude. */
export function metersPerDegLon(latDeg: number): number {
    const phi = latDeg * DEG2RAD;
    const sinPhi = Math.sin(phi);
    const denom = Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
    return (DEG2RAD * WGS84_A * Math.cos(phi)) / denom;
}

export function geodeticToEcef(point: LonLatAlt): Ecef {
    assertLonLat(point);
    const altM = point.altM ?? 0;
    assertFinite(altM, 'altM');
    const phi = point.lat * DEG2RAD;
    const lambda = point.lon * DEG2RAD;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
    return {
        x: (n + altM) * cosPhi * Math.cos(lambda),
        y: (n + altM) * cosPhi * Math.sin(lambda),
        z: (n * (1 - WGS84_E2) + altM) * sinPhi
    };
}

export function ecefToGeodetic(ecef: Ecef): Required<LonLatAlt> {
    const { x, y, z } = ecef;
    const lon = Math.atan2(y, x);
    const p = Math.hypot(x, y);
    if (p === 0) {
        const lat = z >= 0 ? 90 : -90;
        return { lon: lon * RAD2DEG, lat, altM: Math.abs(z) - WGS84_A * (1 - WGS84_F) };
    }
    let lat = Math.atan2(z, p * (1 - WGS84_E2));
    let altM = 0;
    for (let i = 0; i < 10; i++) {
        const sinLat = Math.sin(lat);
        const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
        altM = p / Math.cos(lat) - n;
        const nextLat = Math.atan2(z, p * (1 - (WGS84_E2 * n) / (n + altM)));
        if (Math.abs(nextLat - lat) < 1e-14) {
            lat = nextLat;
            break;
        }
        lat = nextLat;
    }
    return { lon: lon * RAD2DEG, lat: lat * RAD2DEG, altM };
}

/**
 * Converts a geographic point to a local tangent-plane frame around `origin`.
 * Engine axes: +X east, +Y up, +Z south (north = -Z). Altitudes are passed
 * through as-is (orthometric vs ellipsoidal handling is declared per dataset).
 */
export function geoToLocal(origin: LonLatAlt, point: LonLatAlt): Vec3 {
    const o = geodeticToEcef(origin);
    const p = geodeticToEcef(point);
    const dx = p.x - o.x;
    const dy = p.y - o.y;
    const dz = p.z - o.z;
    const phi = origin.lat * DEG2RAD;
    const lambda = origin.lon * DEG2RAD;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    // ECEF -> ENU rotation at origin.
    const east = -sinLambda * dx + cosLambda * dy;
    const north = -sinPhi * cosLambda * dx - sinPhi * sinLambda * dy + cosPhi * dz;
    const up = cosPhi * cosLambda * dx + cosPhi * sinLambda * dy + sinPhi * dz;
    return [east, up, -north];
}

/** Inverse of {@link geoToLocal}. */
export function localToGeo(origin: LonLatAlt, local: Vec3): Required<LonLatAlt> {
    assertFinite(local[0], 'local[0]');
    assertFinite(local[1], 'local[1]');
    assertFinite(local[2], 'local[2]');
    const east = local[0];
    const up = local[1];
    const north = -local[2];
    const o = geodeticToEcef(origin);
    const phi = origin.lat * DEG2RAD;
    const lambda = origin.lon * DEG2RAD;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    const dx = -sinLambda * east - sinPhi * cosLambda * north + cosPhi * cosLambda * up;
    const dy = cosLambda * east - sinPhi * sinLambda * north + cosPhi * sinLambda * up;
    const dz = cosPhi * north + sinPhi * up;
    return ecefToGeodetic({ x: o.x + dx, y: o.y + dy, z: o.z + dz });
}

/** Great-circle distance in meters using a spherical Earth approximation. */
export function haversineMeters(a: LonLat, b: LonLat): number {
    assertLonLat(a);
    assertLonLat(b);
    const phi1 = a.lat * DEG2RAD;
    const phi2 = b.lat * DEG2RAD;
    const dPhi = phi2 - phi1;
    const dLambda = (b.lon - a.lon) * DEG2RAD;
    const sinDPhi = Math.sin(dPhi / 2);
    const sinDLambda = Math.sin(dLambda / 2);
    const h = sinDPhi * sinDPhi + Math.cos(phi1) * Math.cos(phi2) * sinDLambda * sinDLambda;
    return 2 * MEAN_EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Unit forward vector in the engine frame for a compass heading (0 = north, clockwise).
 * North is -Z, east is +X.
 */
export function headingToForwardVector(headingDeg: number): Vec3 {
    assertFinite(headingDeg, 'headingDeg');
    const h = headingDeg * DEG2RAD;
    return [Math.sin(h), 0, -Math.cos(h)];
}

/** Upper-bound float32 position resolution at a given offset magnitude (meters). */
export function float32ResolutionMeters(offsetM: number): number {
    const magnitude = Math.abs(offsetM);
    if (magnitude === 0) {
        return Number.MIN_VALUE;
    }
    return magnitude * Math.pow(2, -23);
}
