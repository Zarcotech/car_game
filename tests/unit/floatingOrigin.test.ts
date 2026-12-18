import { describe, expect, it } from 'vitest';

import { FloatingOrigin } from '../../src/geo/floatingOrigin.ts';
import { MEAN_EARTH_RADIUS_M } from '../../src/geo/geodesy.ts';
import type { LonLat } from '../../src/geo/types.ts';

const AUSTIN: LonLat = { lon: -97.7431, lat: 30.2672 };

const SPHERICAL_METERS_PER_DEG_LAT = (MEAN_EARTH_RADIUS_M * Math.PI) / 180;

function offsetNorth(point: LonLat, meters: number): LonLat {
    return { lon: point.lon, lat: point.lat + meters / SPHERICAL_METERS_PER_DEG_LAT };
}

describe('floating origin contract', () => {
    it('keeps local positions near zero at the anchor and grows with distance', () => {
        const origin = new FloatingOrigin(AUSTIN);
        expect(origin.revision).toBe(0);
        expect(origin.anchor).toEqual(AUSTIN);
        const atOrigin = origin.localFor(AUSTIN);
        expect(Math.hypot(...atOrigin)).toBeLessThan(1e-6);

        const north = origin.localFor(offsetNorth(AUSTIN, 1000));
        expect(north[2]).toBeLessThan(-990);
        expect(north[2]).toBeGreaterThan(-1010);
        expect(Math.abs(north[0])).toBeLessThan(0.01);
    });

    it('requests a rebase at 8 km and records a revision increment', () => {
        const origin = new FloatingOrigin(AUSTIN);
        const near = offsetNorth(AUSTIN, 7990);
        const far = offsetNorth(AUSTIN, 8010);
        expect(origin.needsRebase(near)).toBe(false);
        expect(origin.needsRebase(far)).toBe(true);
        expect(origin.revision).toBe(0);

        const result = origin.rebase(far);
        expect(result.previousRevision).toBe(0);
        expect(result.revision).toBe(1);
        expect(result.from).toEqual(AUSTIN);
        expect(result.to).toEqual(far);
        expect(result.distanceM).toBeGreaterThan(7990);
        expect(result.distanceM).toBeLessThan(8030);
        expect(origin.revision).toBe(1);
        expect(origin.isStale(0)).toBe(true);
        expect(origin.isRevisionCurrent(1)).toBe(true);
        expect(origin.localFor(far).every((value) => Math.abs(value) < 1e-6)).toBe(true);
    });

    it('gives a shift that translates old local coordinates into the new frame', () => {
        const origin = new FloatingOrigin(AUSTIN, { rebaseThresholdM: 4000 });
        const newOrigin = offsetNorth(AUSTIN, 4200);
        const player = offsetNorth(AUSTIN, 5200);
        const oldLocal = origin.localFor(player);
        const result = origin.rebase(newOrigin);
        const newLocal = origin.localFor(player);

        expect(oldLocal[0] - result.shiftLocal[0]).toBeCloseTo(newLocal[0], 6);
        // Tangent-plane frames rotate slightly across a multi-km rebase, so the pure
        // translation matches horizontally to sub-mm and vertically within curvature error.
        expect(oldLocal[2] - result.shiftLocal[2]).toBeCloseTo(newLocal[2], 3);
        expect(Math.abs(oldLocal[1] - result.shiftLocal[1] - newLocal[1])).toBeLessThan(1);
        expect(Math.abs(newLocal[1])).toBeLessThan(0.1);
        expect(Math.abs(newLocal[2])).toBeGreaterThan(990);
        expect(Math.abs(newLocal[2])).toBeLessThan(1010);
    });

    it('rejects invalid thresholds and anchors', () => {
        expect(() => new FloatingOrigin(AUSTIN, { rebaseThresholdM: 0 })).toThrow(RangeError);
        expect(() => new FloatingOrigin({ lon: 200, lat: 0 })).toThrow(RangeError);
    });
});
