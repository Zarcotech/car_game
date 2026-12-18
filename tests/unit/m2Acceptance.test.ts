import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import type { AustinCorridorPack } from '../../src/data/contracts/austinCorridor.ts';
import { lonLatToWorld } from '../../src/navigation/geo/worldProjection.ts';
import { NavSession } from '../../src/navigation/NavSession.ts';
import { buildAustinCorridorContext } from '../../src/world/austin/austinGeo.ts';

const PACK_PATH = resolve(process.cwd(), 'public/data/v1/packs/tx/austin/corridor.json.gz');
const REBASE_M = 6000;

function loadPack(): AustinCorridorPack {
    return JSON.parse(gunzipSync(readFileSync(PACK_PATH)).toString('utf8')) as AustinCorridorPack;
}

function polylineLength(geometry: [number, number][]): number {
    let total = 0;
    for (let i = 1; i < geometry.length; i++) {
        total += Math.hypot(geometry[i][0] - geometry[i - 1][0], geometry[i][1] - geometry[i - 1][1]);
    }
    return total;
}

function pointAlong(geometry: [number, number][], distanceM: number): [number, number] {
    let remaining = distanceM;
    for (let i = 1; i < geometry.length; i++) {
        const dx = geometry[i][0] - geometry[i - 1][0];
        const dz = geometry[i][1] - geometry[i - 1][1];
        const segment = Math.hypot(dx, dz);
        if (remaining <= segment || i === geometry.length - 1) {
            const t = segment > 0 ? Math.min(1, remaining / segment) : 0;
            return [geometry[i - 1][0] + dx * t, geometry[i - 1][1] + dz * t];
        }
        remaining -= segment;
    }
    return geometry[geometry.length - 1] ?? [0, 0];
}

describe('M2 acceptance soak (real Austin corridor pack, pure TS)', () => {
    it("drives the full Round Rock → Buc-ee's Buda route across ≥4 chunks and ≥1 floating-origin rebase to arrival", () => {
        const pack = loadPack();
        const ctx = buildAustinCorridorContext(pack);
        // Real corridor geometry spans 12 × 4 km chunks.
        expect(ctx.chunkIndexOfZ(30_508)).toBeDefined();
        expect(ctx.chunkIndexOfZ(-26_730)).toBe(0);
        expect(ctx.chunkIndexOfZ(20_390)).toBe(11);

        const nav = new NavSession(pack);
        const from = lonLatToWorld(-97.6789, 30.5083); // Round Rock
        const results = nav.searchPlaces("Buc-ee's Buda", from, 5);
        expect(results.length).toBeGreaterThan(0);
        expect(nav.planToResult(results[0].id, results[0].title, from, { alternatives: 2 })).toBe(true);
        const route = nav.getSnapshot();
        expect(route.totalDistanceM).toBeGreaterThan(40_000);
        expect(route.totalDistanceM).toBeLessThan(55_000);
        expect(route.exits.length).toBeGreaterThan(10);
        expect(polylineLength(route.routeGeometry)).toBeGreaterThan(route.totalDistanceM * 0.9);

        // Drive the route at ~100 km/h in 1 s steps; 1 s = 27.78 m.
        const stepM = 27.78;
        let originX = from.x;
        let originZ = from.z;
        let originRevision = 1;
        const visitedChunks = new Set<number>();
        const visitedExits = new Set<string>();
        let arrivedAtStep = -1;
        let sawExitGuidance = false;
        const totalSteps = Math.ceil(route.totalDistanceM / stepM);
        for (let step = 0; step <= totalSteps; step++) {
            const distance = Math.min(route.totalDistanceM, step * stepM);
            const [ax, az] = pointAlong(route.routeGeometry, distance);
            let localX = ax - originX;
            let localZ = az - originZ;
            if (Math.hypot(localX, localZ) > REBASE_M) {
                originX = ax;
                originZ = az;
                originRevision += 1;
                localX = 0;
                localZ = 0;
            }
            visitedChunks.add(ctx.chunkIndexOfZ(az));
            const snapshot = nav.update({ x: ax, z: az }, 0.25);
            if (snapshot.upcomingExit) {
                visitedExits.add(snapshot.upcomingExit.ref);
            }
            if (snapshot.currentInstruction?.maneuver === 'exit') {
                sawExitGuidance = true;
            }
            if (snapshot.status === 'arrived') {
                arrivedAtStep = step;
                break;
            }
        }

        expect(visitedChunks.size).toBeGreaterThanOrEqual(4);
        expect(originRevision).toBeGreaterThanOrEqual(2);
        expect(visitedExits.size).toBeGreaterThan(3);
        expect(sawExitGuidance).toBe(true);
        expect(arrivedAtStep).toBeGreaterThan(0);
        const arrived = nav.getSnapshot();
        expect(arrived.status).toBe('arrived');
        expect(arrived.arrived).toBe(true);
        expect(arrived.remainingDistanceM).toBe(0);
        expect(arrived.destinationTitle).toBe("Buc-ee's Buda");
    });
});
