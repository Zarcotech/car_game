import type { GeoBounds, LonLat, TileKey } from './types.ts';

/** Maximum latitude addressable by Web Mercator (degrees). */
export const MAX_MERCATOR_LAT = 85.0511287798066;

/**
 * Packed tile key layout is `(z << 38) | (x << 19) | y`, evaluated with
 * safe-integer arithmetic. X and Y each have 19 bits, so z is capped at 19.
 */
export const TILE_KEY_XY_BITS = 19;
export const TILE_KEY_MAX_ZOOM = 19;
const XY_SPACE = 2 ** TILE_KEY_XY_BITS;
const Z_SPACE = 2 ** (TILE_KEY_XY_BITS * 2);

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6378137;

export class TileRangeError extends RangeError {
    constructor(message: string) {
        super(message);
        this.name = 'TileRangeError';
    }
}

export function validateTile(tile: TileKey): void {
    if (!Number.isInteger(tile.z) || !Number.isInteger(tile.x) || !Number.isInteger(tile.y)) {
        throw new TileRangeError('Tile z, x and y must be integers');
    }
    if (tile.z < 0 || tile.z > TILE_KEY_MAX_ZOOM) {
        throw new TileRangeError(`Tile z must be in [0, ${TILE_KEY_MAX_ZOOM}], got ${tile.z}`);
    }
    const n = 2 ** tile.z;
    if (tile.x < 0 || tile.x >= n) {
        throw new TileRangeError(`Tile x must be in [0, ${n - 1}] for z=${tile.z}, got ${tile.x}`);
    }
    if (tile.y < 0 || tile.y >= n) {
        throw new TileRangeError(`Tile y must be in [0, ${n - 1}] for z=${tile.z}, got ${tile.y}`);
    }
}

export function tileKeyToId(tile: TileKey): number {
    validateTile(tile);
    const id = tile.z * Z_SPACE + tile.x * XY_SPACE + tile.y;
    if (!Number.isSafeInteger(id)) {
        throw new TileRangeError(`Tile key exceeds safe integer range: ${tile.z}/${tile.x}/${tile.y}`);
    }
    return id;
}

export function idToTileKey(id: number): TileKey {
    if (!Number.isSafeInteger(id) || id < 0) {
        throw new TileRangeError(`Tile key id must be a non-negative safe integer, got ${id}`);
    }
    const y = id % XY_SPACE;
    const x = Math.floor(id / XY_SPACE) % XY_SPACE;
    const z = Math.floor(id / Z_SPACE);
    const tile = { z, x, y };
    validateTile(tile);
    return tile;
}

export function tileKeyToString(tile: TileKey): string {
    validateTile(tile);
    return `${tile.z}/${tile.x}/${tile.y}`;
}

export function parseTileKey(value: string): TileKey {
    const match = /^(0|[1-9]\d*)\/(0|[1-9]\d*)\/(0|[1-9]\d*)$/.exec(value);
    if (!match) {
        throw new TileRangeError(`Invalid tile key string: "${value}"`);
    }
    const tile = { z: Number(match[1]), x: Number(match[2]), y: Number(match[3]) };
    validateTile(tile);
    return tile;
}

/** Wraps a tile X index across the antimeridian. */
export function wrapTileX(x: number, z: number): number {
    if (!Number.isInteger(z) || z < 0 || z > TILE_KEY_MAX_ZOOM) {
        throw new TileRangeError(`Invalid zoom: ${z}`);
    }
    const n = 2 ** z;
    return ((x % n) + n) % n;
}

/** Neighbor tile at the same zoom, wrapping X across ±180°; returns null past the poles. */
export function neighborTile(tile: TileKey, dx: number, dy: number): TileKey | null {
    validateTile(tile);
    if (!Number.isInteger(dx) || !Number.isInteger(dy)) {
        throw new TileRangeError('Neighbor offsets must be integers');
    }
    const n = 2 ** tile.z;
    const y = tile.y + dy;
    if (y < 0 || y >= n) {
        return null;
    }
    return { z: tile.z, x: wrapTileX(tile.x + dx, tile.z), y };
}

/** Converts latitude to the continuous Web Mercator tile Y coordinate at zoom z. */
export function latToTileYContinuous(lat: number, z: number): number {
    if (!Number.isFinite(lat)) {
        throw new TileRangeError('Latitude must be finite');
    }
    if (Math.abs(lat) > MAX_MERCATOR_LAT + 1e-9) {
        throw new TileRangeError(`Latitude ${lat} is outside Web Mercator range ±${MAX_MERCATOR_LAT}`);
    }
    const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
    const phi = clamped * DEG2RAD;
    const n = 2 ** z;
    return ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n;
}

/** Converts longitude to the continuous Web Mercator tile X coordinate at zoom z. */
export function lonToTileXContinuous(lon: number, z: number): number {
    if (!Number.isFinite(lon)) {
        throw new TileRangeError('Longitude must be finite');
    }
    const normalized = ((((lon + 180) % 360) + 360) % 360) - 180;
    const n = 2 ** z;
    return ((normalized + 180) / 360) * n;
}

export function pointToTile(point: LonLat, z: number): TileKey {
    if (!Number.isInteger(z) || z < 0 || z > TILE_KEY_MAX_ZOOM) {
        throw new TileRangeError(`Invalid zoom: ${z}`);
    }
    if (!Number.isFinite(point.lon) || point.lon < -180 || point.lon > 180) {
        throw new TileRangeError(`Longitude out of range [-180, 180]: ${point.lon}`);
    }
    if (!Number.isFinite(point.lat)) {
        throw new TileRangeError('Latitude must be finite');
    }
    const n = 2 ** z;
    const x = Math.min(n - 1, Math.max(0, Math.floor(lonToTileXContinuous(point.lon, z))));
    const y = Math.min(n - 1, Math.max(0, Math.floor(latToTileYContinuous(point.lat, z))));
    return { z, x, y };
}

export function tileYToLat(y: number, z: number): number {
    const n = 2 ** z;
    return Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * RAD2DEG;
}

export function tileXToLon(x: number, z: number): number {
    const n = 2 ** z;
    return (x / n) * 360 - 180;
}

export function tileBounds(tile: TileKey): GeoBounds {
    validateTile(tile);
    return {
        west: tileXToLon(tile.x, tile.z),
        east: tileXToLon(tile.x + 1, tile.z),
        north: tileYToLat(tile.y, tile.z),
        south: tileYToLat(tile.y + 1, tile.z)
    };
}

export function tileCenter(tile: TileKey): LonLat {
    validateTile(tile);
    return {
        lon: tileXToLon(tile.x + 0.5, tile.z),
        lat: tileYToLat(tile.y + 0.5, tile.z)
    };
}

/** Approximate ground width of a tile at its center latitude (meters). */
export function tileGroundWidthM(tile: TileKey): number {
    const center = tileCenter(tile);
    return (EARTH_CIRCUMFERENCE_M * Math.cos(center.lat * DEG2RAD)) / 2 ** tile.z;
}

/**
 * Ground scale (ground meters per Web Mercator meter) at a latitude.
 * At high latitude a fixed-zoom tile covers less ground distance, so more
 * tiles fit inside a meter-based streaming radius.
 */
export function mercatorGroundScale(latDeg: number): number {
    if (Math.abs(latDeg) > MAX_MERCATOR_LAT) {
        throw new TileRangeError(`Latitude ${latDeg} is outside Web Mercator range`);
    }
    return Math.cos(latDeg * DEG2RAD);
}

/** A point is inside the tile's geographic bounds (east/north edges inclusive). */
export function tileContains(tile: TileKey, point: LonLat): boolean {
    const bounds = tileBounds(tile);
    return (
        point.lon >= bounds.west && point.lon <= bounds.east && point.lat >= bounds.south && point.lat <= bounds.north
    );
}
