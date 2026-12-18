import { describe, expect, it } from 'vitest';

import {
    float32ResolutionMeters,
    geoToLocal,
    haversineMeters,
    headingToForwardVector,
    localToGeo,
    metersPerDegLat,
    metersPerDegLon
} from '../../src/geo/geodesy.ts';
import type { LonLatAlt } from '../../src/geo/types.ts';

const AUSTIN: LonLatAlt = { lon: -97.7431, lat: 30.2672, altM: 165 };
const DALLAS = { lon: -96.797, lat: 32.7767 };

describe('geodesy (WGS84 local frame contract)', () => {
    it('computes meters per degree close to WGS84 reference values', () => {
        expect(metersPerDegLat(0)).toBeCloseTo(110574.27, 0);
        expect(metersPerDegLat(30)).toBeCloseTo(110852.32, 0);
        expect(metersPerDegLon(0)).toBeCloseTo(111319.49, 0);
        expect(metersPerDegLon(30)).toBeCloseTo(96486.3, 0);
    });

    it('maps +X east, +Y up and +Z south (north = -Z)', () => {
        const east = geoToLocal(AUSTIN, { lon: AUSTIN.lon + 0.001, lat: AUSTIN.lat, altM: AUSTIN.altM });
        expect(east[0]).toBeGreaterThan(90);
        expect(east[0]).toBeLessThan(100);
        expect(Math.abs(east[1])).toBeLessThan(0.05);
        expect(Math.abs(east[2])).toBeLessThan(0.1);

        const north = geoToLocal(AUSTIN, { lon: AUSTIN.lon, lat: AUSTIN.lat + 0.001, altM: AUSTIN.altM });
        expect(Math.abs(north[0])).toBeLessThan(0.1);
        expect(Math.abs(north[1])).toBeLessThan(0.05);
        expect(north[2]).toBeLessThan(-105);
        expect(north[2]).toBeGreaterThan(-115);

        const up = geoToLocal(AUSTIN, { lon: AUSTIN.lon, lat: AUSTIN.lat, altM: (AUSTIN.altM ?? 0) + 10 });
        expect(up[1]).toBeCloseTo(10, 4);
        expect(Math.abs(up[0])).toBeLessThan(1e-4);
        expect(Math.abs(up[2])).toBeLessThan(1e-4);
    });

    it('round-trips local coordinates back to geographic coordinates', () => {
        const point: LonLatAlt = { lon: -97.75, lat: 30.28, altM: 180 };
        const local = geoToLocal(AUSTIN, point);
        const roundTrip = localToGeo(AUSTIN, local);
        expect(roundTrip.lon).toBeCloseTo(point.lon, 8);
        expect(roundTrip.lat).toBeCloseTo(point.lat, 8);
        expect(roundTrip.altM).toBeCloseTo(180, 2);
        expect(haversineMeters(point, roundTrip)).toBeLessThan(0.01);
    });

    it('maps compass headings with 0 = north and clockwise positive', () => {
        const north = headingToForwardVector(0);
        expect(north[0]).toBeCloseTo(0, 12);
        expect(north[1]).toBe(0);
        expect(north[2]).toBeCloseTo(-1, 12);

        const east = headingToForwardVector(90);
        expect(east[0]).toBeCloseTo(1, 12);
        expect(east[2]).toBeCloseTo(0, 12);

        const south = headingToForwardVector(180);
        expect(south[2]).toBeCloseTo(1, 12);
    });

    it('measures Austin–Dallas great-circle distance within expected range', () => {
        const austin = { lon: -97.7431, lat: 30.2672 };
        const distance = haversineMeters(austin, DALLAS);
        expect(distance).toBeGreaterThan(285_000);
        expect(distance).toBeLessThan(300_000);
        expect(haversineMeters(DALLAS, austin)).toBeCloseTo(distance, 6);
    });

    it('keeps float32 precision under 2 mm inside the 8 km floating-origin radius', () => {
        expect(float32ResolutionMeters(8000)).toBeLessThan(0.001);
        expect(float32ResolutionMeters(16_000)).toBeLessThan(0.002);
        expect(Math.abs(Math.fround(7999.123) - 7999.123)).toBeLessThan(0.002);
    });
});
