import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import type { AustinCorridorPack } from '../../src/data/contracts/austinCorridor.ts';
import { lonLatToWorld } from '../../src/navigation/geo/worldProjection.ts';
import { NavSession } from '../../src/navigation/NavSession.ts';

const PACK_PATH = resolve(process.cwd(), 'public/data/v1/packs/tx/austin/corridor.json.gz');

function loadPack(): AustinCorridorPack {
    return JSON.parse(gunzipSync(readFileSync(PACK_PATH)).toString('utf8')) as AustinCorridorPack;
}

describe('NavSession (Austin corridor real pack)', () => {
    it("searches Austin destinations and plans a Round Rock → Buc-ee's Buda route with guidance and exits", () => {
        const nav = new NavSession(loadPack());
        const from = lonLatToWorld(-97.6789, 30.5083);
        const results = nav.searchPlaces('buc-ee', from, 5);
        expect(results.length).toBeGreaterThan(0);
        expect(results[0].title).toContain("Buc-ee's");
        expect(nav.planToResult(results[0].id, results[0].title, from)).toBe(true);
        const snap = nav.getSnapshot();
        expect(snap.status).toBe('navigating');
        expect(snap.destinationTitle).toContain("Buc-ee's");
        expect(snap.totalDistanceM).toBeGreaterThan(40_000);
        expect(snap.totalDistanceM).toBeLessThan(55_000);
        expect(snap.remainingDistanceM).toBeCloseTo(snap.totalDistanceM, 0);
        expect(snap.remainingDurationS).toBeGreaterThan(600);
        expect(snap.currentInstruction?.instruction.length).toBeGreaterThan(5);
        expect(snap.exits.length).toBeGreaterThan(10);
        expect(snap.routeOptions.length).toBeGreaterThanOrEqual(2);
        expect(snap.routeGeometry.length).toBeGreaterThan(50);
    });

    it('tracks progress, upcoming exits, alternatives, off-route rerouting and arrival', () => {
        const nav = new NavSession(loadPack());
        const from = lonLatToWorld(-97.6789, 30.5083);
        const results = nav.searchPlaces('Buc-ee', from, 3);
        expect(nav.planToResult(results[0].id, results[0].title, from)).toBe(true);
        const initial = nav.getSnapshot();
        const mid = initial.routeGeometry[Math.floor(initial.routeGeometry.length / 2)];
        const progressed = nav.update({ x: mid[0], z: mid[1] }, 0.1);
        expect(progressed.remainingDistanceM).toBeLessThan(initial.totalDistanceM * 0.75);
        expect(progressed.remainingDistanceM).toBeGreaterThan(5_000);
        expect(progressed.progressFraction).toBeGreaterThan(0.2);
        expect(progressed.currentInstruction).not.toBeNull();
        expect(progressed.upcomingExit).not.toBeNull();
        expect(progressed.distanceToRouteM).toBeLessThan(5);
        expect(progressed.offRoute).toBe(false);

        const revisionBefore = progressed.routeRevision;
        expect(nav.selectAlternative(0)).toBe(true);
        if (initial.routeOptions.length > 1) {
            const revBeforeAlt = nav.getSnapshot().routeRevision;
            expect(nav.selectAlternative(1)).toBe(true);
            expect(nav.getSnapshot().selectedAlternative).toBe(1);
            expect(nav.getSnapshot().routeRevision).toBe(revBeforeAlt + 1);
            nav.selectAlternative(0);
        }

        // Sustained off-route position triggers a reroute revision.
        const farOff = { x: mid[0] + 500, z: mid[1] + 500 };
        let rerouted = nav.getSnapshot();
        for (let i = 0; i < 9; i++) {
            rerouted = nav.update(farOff, 0.25);
        }
        expect(rerouted.routeRevision).toBeGreaterThan(revisionBefore);
        expect(rerouted.status).toBe('navigating');

        // Snapping onto the destination ends navigation.
        const dest = nav.getSnapshot().destinationWorld;
        expect(dest).not.toBeNull();
        const arrived = nav.update({ x: dest![0], z: dest![1] }, 0.1);
        expect(arrived.status).toBe('arrived');
        expect(arrived.arrived).toBe(true);
        expect(arrived.remainingDistanceM).toBe(0);
    });

    it('supports category/exit searches and reports no-route for unknown destinations', () => {
        const nav = new NavSession(loadPack());
        const from = lonLatToWorld(-97.7431, 30.2672);
        const gas = nav.searchPlaces('gas', from, 5);
        expect(gas.length).toBeGreaterThan(0);
        expect(gas.every((result) => result.kind === 'poi')).toBe(true);
        const exits = nav.searchPlaces('238', from, 5);
        expect(exits.some((result) => result.kind === 'exit' || result.title.includes('238'))).toBe(true);
        expect(nav.planToResult('does-not-exist', 'Nowhere', from)).toBe(false);
        expect(nav.getSnapshot().status).toBe('no-route');
        expect(nav.getSnapshot().message).toBeTruthy();
    });
});
