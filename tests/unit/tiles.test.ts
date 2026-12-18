import { describe, expect, it } from 'vitest';

import {
    MAX_MERCATOR_LAT,
    TILE_KEY_MAX_ZOOM,
    TileRangeError,
    idToTileKey,
    mercatorGroundScale,
    neighborTile,
    parseTileKey,
    pointToTile,
    tileBounds,
    tileCenter,
    tileContains,
    tileGroundWidthM,
    tileKeyToId,
    tileKeyToString,
    wrapTileX
} from '../../src/geo/tiles.ts';

const AUSTIN = { lon: -97.7431, lat: 30.2672 };
const ANCHORAGE = { lon: -149.9003, lat: 61.2181 };
const UTQIAGVIK = { lon: -156.7886, lat: 71.2906 };

describe('Web Mercator tile addressing contract', () => {
    it('packs, unpacks and stringifies canonical tile keys', () => {
        const tile = pointToTile(AUSTIN, 13);
        expect(tile).toEqual({ z: 13, x: 1871, y: 3372 });
        const id = tileKeyToId(tile);
        expect(Number.isSafeInteger(id)).toBe(true);
        expect(id).toBeLessThan(2 ** 53);
        expect(idToTileKey(id)).toEqual(tile);
        expect(tileKeyToString(tile)).toBe('13/1871/3372');
        expect(parseTileKey('13/1871/3372')).toEqual(tile);
        expect(tileKeyToId({ z: 19, x: 524287, y: 524287 })).toBeLessThan(2 ** 53);
        expect(idToTileKey(tileKeyToId({ z: 0, x: 0, y: 0 }))).toEqual({ z: 0, x: 0, y: 0 });
    });

    it('rejects out-of-range or malformed tiles', () => {
        expect(() => tileKeyToId({ z: TILE_KEY_MAX_ZOOM + 1, x: 0, y: 0 })).toThrow(TileRangeError);
        expect(() => tileKeyToId({ z: 13, x: 8192, y: 0 })).toThrow(TileRangeError);
        expect(() => tileKeyToId({ z: 13, x: 0, y: -1 })).toThrow(TileRangeError);
        expect(() => tileKeyToId({ z: 1.5, x: 0, y: 0 })).toThrow(TileRangeError);
        expect(() => idToTileKey(-1)).toThrow(TileRangeError);
        expect(() => parseTileKey('13/01/2')).toThrow(TileRangeError);
        expect(() => parseTileKey('../etc')).toThrow(TileRangeError);
    });

    it('produces geographic bounds that contain the source point', () => {
        for (const z of [7, 10, 12, 13, 15]) {
            const tile = pointToTile(AUSTIN, z);
            expect(tileContains(tile, AUSTIN)).toBe(true);
            const bounds = tileBounds(tile);
            expect(bounds.west).toBeLessThan(bounds.east);
            expect(bounds.south).toBeLessThan(bounds.north);
            const center = tileCenter(tile);
            expect(tileContains(tile, center)).toBe(true);
        }
    });

    it('clamps Mercator latitude limits and rejects points outside them', () => {
        expect(() => pointToTile({ lon: 0, lat: MAX_MERCATOR_LAT + 1 }, 5)).toThrow(TileRangeError);
        const atPoleLimit = pointToTile({ lon: 0, lat: MAX_MERCATOR_LAT }, 5);
        expect(atPoleLimit.y).toBe(0);
        // +180° is normalized to -180° at the antimeridian wrap, which is tile 0.
        const eastEdge = pointToTile({ lon: 180, lat: 0 }, 5);
        expect(eastEdge.x).toBe(0);
    });

    it('wraps tile X across the antimeridian and returns null past the poles', () => {
        const aleutian = pointToTile({ lon: 179.9, lat: 52.0 }, 5);
        expect(aleutian.x).toBe(31);
        expect(neighborTile(aleutian, 1, 0)?.x).toBe(0);
        expect(neighborTile(aleutian, -1, 0)?.x).toBe(30);
        expect(wrapTileX(-1, 5)).toBe(31);
        expect(wrapTileX(32, 5)).toBe(0);
        const northEdge = pointToTile({ lon: 0, lat: 84 }, 5);
        expect(northEdge.y).toBe(0);
        expect(neighborTile(northEdge, 0, -1)).toBeNull();
    });

    it('reports ground tile width shrinking at high latitude (correction to early planning note)', () => {
        const austin = tileGroundWidthM(pointToTile(AUSTIN, 15));
        const anchorage = tileGroundWidthM(pointToTile(ANCHORAGE, 15));
        const utqiagvik = tileGroundWidthM(pointToTile(UTQIAGVIK, 15));
        expect(austin).toBeGreaterThan(1000);
        expect(austin).toBeLessThan(1100);
        expect(anchorage).toBeGreaterThan(550);
        expect(anchorage).toBeLessThan(630);
        expect(utqiagvik).toBeGreaterThan(370);
        expect(utqiagvik).toBeLessThan(420);
        expect(anchorage).toBeLessThan(austin);
        expect(utqiagvik).toBeLessThan(anchorage);
        expect(mercatorGroundScale(61.2181)).toBeLessThan(mercatorGroundScale(30.2672));

        const austinZ13 = tileGroundWidthM(pointToTile(AUSTIN, 13));
        const anchorageZ13 = tileGroundWidthM(pointToTile(ANCHORAGE, 13));
        expect(austinZ13).toBeGreaterThan(4200);
        expect(anchorageZ13).toBeLessThan(2400);
    });
});
