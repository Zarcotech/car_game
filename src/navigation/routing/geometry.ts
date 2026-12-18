import type { WorldPoint } from '../geo/worldProjection.ts';

import type { RouteProgressInput, RouteProjection } from './types.ts';

/**
 * Projects a world point onto a route polyline, returning the closest point,
 * perpendicular distance, and distance along the polyline from its start.
 * Empty geometries yield `Infinity` distance and `segmentIndex: -1`.
 */
export function projectPointToRoute(point: WorldPoint, geometry: [number, number][]): RouteProjection {
    if (geometry.length === 0) {
        return {
            point: [point.x, point.z],
            distanceM: Infinity,
            alongM: 0,
            segmentIndex: -1
        };
    }
    if (geometry.length === 1) {
        const only = geometry[0];
        return {
            point: [only[0], only[1]],
            distanceM: Math.hypot(point.x - only[0], point.z - only[1]),
            alongM: 0,
            segmentIndex: 0
        };
    }

    let bestDistance = Infinity;
    let bestAlong = 0;
    let bestSegment = 0;
    let bestX = geometry[0][0];
    let bestZ = geometry[0][1];
    let cumulative = 0;

    for (let i = 0; i < geometry.length - 1; i++) {
        const a = geometry[i];
        const b = geometry[i + 1];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len2 = dx * dx + dz * dz;
        const segmentLength = Math.sqrt(len2);
        let t = len2 > 0 ? ((point.x - a[0]) * dx + (point.z - a[1]) * dz) / len2 : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const px = a[0] + dx * t;
        const pz = a[1] + dz * t;
        const distance = Math.hypot(point.x - px, point.z - pz);
        if (distance < bestDistance - 1e-12) {
            bestDistance = distance;
            bestAlong = cumulative + segmentLength * t;
            bestSegment = i;
            bestX = px;
            bestZ = pz;
        }
        cumulative += segmentLength;
    }

    return {
        point: [bestX, bestZ],
        distanceM: bestDistance,
        alongM: bestAlong,
        segmentIndex: bestSegment
    };
}

/** Total polyline length in metres. */
export function polylineLengthM(geometry: [number, number][]): number {
    let total = 0;
    for (let i = 1; i < geometry.length; i++) {
        total += Math.hypot(geometry[i][0] - geometry[i - 1][0], geometry[i][1] - geometry[i - 1][1]);
    }
    return total;
}

/** Perpendicular distance from a world point to a route polyline (metres). */
export function distanceToRouteM(point: WorldPoint, geometry: [number, number][]): number {
    return projectPointToRoute(point, geometry).distanceM;
}

/**
 * Remaining route distance from the closest point on the route to `point`.
 * Uses the ratio along the polyline so reported edge-based distance and
 * geometric polyline length stay consistent even when they differ slightly.
 */
export function remainingDistanceM(route: RouteProgressInput, point: WorldPoint): number {
    if (!(route.distanceM > 0)) return 0;
    const projection = projectPointToRoute(point, route.geometry);
    if (!Number.isFinite(projection.distanceM)) return route.distanceM;
    const total = polylineLengthM(route.geometry);
    if (!(total > 0)) return 0;
    const fraction = Math.min(1, Math.max(0, projection.alongM / total));
    return Math.max(0, route.distanceM * (1 - fraction));
}
