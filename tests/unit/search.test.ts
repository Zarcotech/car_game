import { describe, expect, it } from 'vitest';

import type {
    AustinCorridorPack,
    CorridorEdge,
    CorridorExit,
    CorridorPlace,
    CorridorPoi,
    CorridorRoadClass
} from '../../src/data/contracts/austinCorridor.ts';
import { worldToLonLat } from '../../src/navigation/geo/worldProjection.ts';
import { RoutePlanner } from '../../src/navigation/routing/RoutePlanner.ts';
import { CorridorSearch } from '../../src/search/CorridorSearch.ts';
import type { SearchResult } from '../../src/search/CorridorSearch.ts';

const ANCHOR = { lat: 30.2672, lon: -97.7431 };

function polylineLength(points: [number, number][]): number {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
        total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    }
    return total;
}

function toLonLat(x: number, z: number): [number, number] {
    const ll = worldToLonLat({ x, z });
    return [ll.lon, ll.lat];
}

const NODE_COORDS: Record<number, [number, number]> = {
    1: [0, 1400],
    2: [0, 1200],
    3: [0, 1000],
    4: [0, 300],
    5: [0, -300],
    6: [0, -1000],
    7: [0, -1250],
    8: [0, -1500],
    9: [150, 180],
    10: [150, -320],
    11: [300, 1000],
    12: [300, 700],
    13: [300, 400],
    14: [300, 0],
    15: [300, -300],
    16: [300, -1000],
    17: [-250, 1000],
    18: [-250, 300],
    19: [-250, -300],
    20: [-250, -1000],
    21: [2000, 2000],
    22: [2200, 2000]
};

const RAMP_150_SHAPE: [number, number][] = [
    [0, 300],
    [40, 300],
    [100, 260],
    [140, 205],
    [150, 180]
];
const RAMP_151_SHAPE: [number, number][] = [
    [0, -300],
    [60, -300],
    [110, -310],
    [150, -320]
];

function createSyntheticPack(): AustinCorridorPack {
    const nodes = Object.entries(NODE_COORDS).map(([id, [x, z]]) => {
        const ll = toLonLat(x, z);
        return { id: Number(id), lon: ll[0], lat: ll[1] };
    });

    const edges: CorridorEdge[] = [];
    const addEdge = (
        id: number,
        from: number,
        to: number,
        worldShape: [number, number][],
        opts: {
            roadClass: CorridorRoadClass;
            name?: string;
            ref?: string;
            speedKph: number;
            lanes?: number;
            oneway?: boolean;
            reverseEdge?: number;
            toll?: boolean;
        }
    ): void => {
        edges.push({
            id,
            from,
            to,
            reverseEdge: opts.reverseEdge,
            roadClass: opts.roadClass,
            ref: opts.ref,
            name: opts.name,
            lanes: opts.lanes ?? 2,
            speedKph: opts.speedKph,
            oneway: opts.oneway ?? false,
            toll: opts.toll,
            lengthM: polylineLength(worldShape),
            shape: worldShape.map(([x, z]) => toLonLat(x, z))
        });
    };
    const straight = (from: number, to: number): [number, number][] => [
        [NODE_COORDS[from][0], NODE_COORDS[from][1]],
        [NODE_COORDS[to][0], NODE_COORDS[to][1]]
    ];

    const motorway = { roadClass: 'motorway' as const, ref: 'I-35', name: 'Interstate 35', lanes: 3, speedKph: 100 };
    addEdge(101, 1, 2, straight(1, 2), { ...motorway, reverseEdge: 207 });
    addEdge(102, 2, 3, straight(2, 3), { ...motorway, reverseEdge: 206 });
    addEdge(103, 3, 4, straight(3, 4), { ...motorway, reverseEdge: 205 });
    addEdge(104, 4, 5, straight(4, 5), { ...motorway, reverseEdge: 204 });
    addEdge(105, 5, 6, straight(5, 6), { ...motorway, reverseEdge: 203 });
    addEdge(106, 6, 7, straight(6, 7), { ...motorway, reverseEdge: 202 });
    addEdge(107, 7, 8, straight(7, 8), { ...motorway, reverseEdge: 201 });
    addEdge(201, 8, 7, straight(8, 7), { ...motorway, reverseEdge: 107 });
    addEdge(202, 7, 6, straight(7, 6), { ...motorway, reverseEdge: 106 });
    addEdge(203, 6, 5, straight(6, 5), { ...motorway, reverseEdge: 105 });
    addEdge(204, 5, 4, straight(5, 4), { ...motorway, reverseEdge: 104 });
    addEdge(205, 4, 3, straight(4, 3), { ...motorway, reverseEdge: 103 });
    addEdge(206, 3, 2, straight(3, 2), { ...motorway, reverseEdge: 102 });
    addEdge(207, 2, 1, straight(2, 1), { ...motorway, reverseEdge: 101 });

    addEdge(150, 4, 9, RAMP_150_SHAPE, {
        roadClass: 'motorway_link',
        name: 'Exit 238A Ramp',
        speedKph: 50,
        lanes: 1,
        oneway: true
    });
    addEdge(151, 5, 10, RAMP_151_SHAPE, {
        roadClass: 'motorway_link',
        name: 'Exit 236 Ramp',
        speedKph: 50,
        lanes: 1,
        oneway: true
    });

    addEdge(160, 9, 10, straight(9, 10), {
        roadClass: 'frontage',
        name: 'I-35 Frontage Rd',
        speedKph: 40,
        reverseEdge: 161
    });
    addEdge(161, 10, 9, straight(10, 9), {
        roadClass: 'frontage',
        name: 'I-35 Frontage Rd',
        speedKph: 40,
        reverseEdge: 160
    });

    const local = { roadClass: 'primary' as const, name: 'Congress Ave', speedKph: 80 };
    addEdge(301, 11, 12, straight(11, 12), { ...local, reverseEdge: 307 });
    addEdge(302, 12, 13, straight(12, 13), { ...local, reverseEdge: 306 });
    addEdge(303, 13, 14, straight(13, 14), { ...local, reverseEdge: 308 });
    addEdge(304, 14, 15, straight(14, 15), { ...local, reverseEdge: 309 });
    addEdge(305, 15, 16, straight(15, 16), { ...local, reverseEdge: 310 });
    addEdge(306, 13, 12, straight(13, 12), { ...local, reverseEdge: 302 });
    addEdge(307, 12, 11, straight(12, 11), { ...local, reverseEdge: 301 });
    addEdge(308, 14, 13, straight(14, 13), { ...local, reverseEdge: 303 });
    addEdge(309, 15, 14, straight(15, 14), { ...local, reverseEdge: 304 });
    addEdge(310, 16, 15, straight(16, 15), { ...local, reverseEdge: 305 });

    addEdge(311, 3, 11, straight(3, 11), {
        roadClass: 'primary',
        ref: 'US 290',
        name: 'Ben White Blvd',
        speedKph: 60,
        reverseEdge: 312
    });
    addEdge(312, 11, 3, straight(11, 3), {
        roadClass: 'primary',
        ref: 'US 290',
        name: 'Ben White Blvd',
        speedKph: 60,
        reverseEdge: 311
    });
    addEdge(313, 6, 16, straight(6, 16), {
        roadClass: 'primary',
        name: 'Research Blvd',
        speedKph: 60,
        reverseEdge: 314
    });
    addEdge(314, 16, 6, straight(16, 6), {
        roadClass: 'primary',
        name: 'Research Blvd',
        speedKph: 60,
        reverseEdge: 313
    });
    addEdge(
        315,
        10,
        15,
        [
            [150, -320],
            [225, -310],
            [300, -300]
        ],
        {
            roadClass: 'secondary',
            name: 'Cesar Chavez St',
            speedKph: 40,
            reverseEdge: 316
        }
    );
    addEdge(
        316,
        15,
        10,
        [
            [300, -300],
            [225, -310],
            [150, -320]
        ],
        {
            roadClass: 'secondary',
            name: 'Cesar Chavez St',
            speedKph: 40,
            reverseEdge: 315
        }
    );
    addEdge(317, 3, 11, straight(3, 11), {
        roadClass: 'primary_link',
        name: 'Ben White Express Ln',
        speedKph: 100,
        lanes: 1,
        oneway: true,
        toll: true
    });
    addEdge(320, 3, 17, straight(3, 17), {
        roadClass: 'tertiary',
        name: 'Oltorf St',
        speedKph: 45,
        reverseEdge: 321
    });
    addEdge(321, 17, 3, straight(17, 3), {
        roadClass: 'tertiary',
        name: 'Oltorf St',
        speedKph: 45,
        reverseEdge: 320
    });
    addEdge(322, 20, 6, straight(20, 6), {
        roadClass: 'tertiary',
        name: 'Enfield Rd',
        speedKph: 45,
        reverseEdge: 323
    });
    addEdge(323, 6, 20, straight(6, 20), {
        roadClass: 'tertiary',
        name: 'Enfield Rd',
        speedKph: 45,
        reverseEdge: 322
    });

    const lamar = { roadClass: 'secondary' as const, name: 'Lamar Blvd', speedKph: 45 };
    addEdge(324, 17, 18, straight(17, 18), { ...lamar, reverseEdge: 327 });
    addEdge(325, 18, 19, straight(18, 19), { ...lamar, reverseEdge: 328 });
    addEdge(326, 19, 20, straight(19, 20), { ...lamar, reverseEdge: 329 });
    addEdge(327, 18, 17, straight(18, 17), { ...lamar, reverseEdge: 324 });
    addEdge(328, 19, 18, straight(19, 18), { ...lamar, reverseEdge: 325 });
    addEdge(329, 20, 19, straight(20, 19), { ...lamar, reverseEdge: 326 });

    addEdge(400, 21, 22, straight(21, 22), {
        roadClass: 'service',
        name: 'Private Drive',
        speedKph: 30,
        lanes: 1,
        oneway: true
    });

    const exits: CorridorExit[] = [
        {
            id: 'exit-238a',
            nodeId: 4,
            edgeId: 103,
            ref: '238A',
            name: 'MLK Blvd',
            destinations: 'Downtown / UT Austin',
            direction: 'N'
        },
        {
            id: 'exit-236',
            nodeId: 5,
            edgeId: 104,
            ref: '236',
            name: 'Cesar Chavez St',
            destinations: 'Downtown',
            direction: 'N'
        }
    ];

    const poiInputs: {
        id: number;
        name: string;
        category: CorridorPoi['category'];
        brand?: string;
        world: [number, number];
        accessEdgeId: number;
        accessOffsetM: number;
        address?: string;
    }[] = [
        {
            id: 1,
            name: "Buc-ee's",
            category: 'fuel',
            brand: "Buc-ee's",
            world: [185, 120],
            accessEdgeId: 160,
            accessOffsetM: 60,
            address: '100 I-35 Frontage Rd, Austin, TX'
        },
        {
            id: 2,
            name: 'Shell',
            category: 'fuel',
            brand: 'Shell',
            world: [165, -40],
            accessEdgeId: 160,
            accessOffsetM: 220,
            address: '220 I-35 Frontage Rd'
        },
        {
            id: 3,
            name: 'Hill Country Rest Area',
            category: 'rest_area',
            world: [170, -150],
            accessEdgeId: 160,
            accessOffsetM: 330
        },
        {
            id: 4,
            name: 'Capitol Parking Garage',
            category: 'parking',
            world: [170, -200],
            accessEdgeId: 160,
            accessOffsetM: 380
        },
        {
            id: 5,
            name: 'Lone Star Truck Plaza',
            category: 'truck_stop',
            world: [170, -300],
            accessEdgeId: 161,
            accessOffsetM: 20
        },
        {
            id: 6,
            name: 'Austin Motel',
            category: 'hotel',
            world: [325, 410],
            accessEdgeId: 302,
            accessOffsetM: 290,
            address: '1600 S Congress Ave, Austin, TX'
        },
        {
            id: 7,
            name: 'Whole Foods Market',
            category: 'grocery',
            brand: 'Whole Foods',
            world: [325, 300],
            accessEdgeId: 303,
            accessOffsetM: 100,
            address: '525 N Congress Ave'
        },
        {
            id: 8,
            name: 'Quick Fix Auto',
            category: 'repair',
            brand: 'Quick Fix',
            world: [325, 200],
            accessEdgeId: 303,
            accessOffsetM: 200
        },
        {
            id: 9,
            name: 'Salt & Pepper Pizza',
            category: 'restaurant',
            world: [325, 100],
            accessEdgeId: 303,
            accessOffsetM: 300
        },
        {
            id: 10,
            name: 'Taco Corner',
            category: 'restaurant',
            world: [325, -150],
            accessEdgeId: 304,
            accessOffsetM: 150,
            address: '300 Congress Ave, Austin, TX'
        },
        {
            id: 11,
            name: 'Congress Corner Store',
            category: 'convenience',
            world: [315, 800],
            accessEdgeId: 307,
            accessOffsetM: 100
        },
        {
            id: 12,
            name: 'Lone Star Motors',
            category: 'dealership',
            world: [320, -950],
            accessEdgeId: 305,
            accessOffsetM: 650
        }
    ];

    const pois: CorridorPoi[] = poiInputs.map((input) => {
        const ll = toLonLat(input.world[0], input.world[1]);
        return {
            id: input.id,
            name: input.name,
            category: input.category,
            brand: input.brand,
            lon: ll[0],
            lat: ll[1],
            accessEdgeId: input.accessEdgeId,
            accessOffsetM: input.accessOffsetM,
            address: input.address
        };
    });

    const placeInputs: {
        id: string;
        name: string;
        kind: CorridorPlace['kind'];
        world: [number, number];
        ref?: string;
    }[] = [
        { id: 'place-austin', name: 'Austin', kind: 'city', world: [0, 150] },
        { id: 'place-round-rock', name: 'Round Rock', kind: 'city', world: [0, -4500] },
        { id: 'place-round-top', name: 'Round Top', kind: 'town', world: [2500, 3000] },
        { id: 'place-san-jose', name: 'San José', kind: 'town', world: [-2000, 1500] },
        { id: 'place-capitol', name: 'Capitol Building', kind: 'landmark', world: [0, 0] },
        {
            id: 'place-i35',
            name: 'Interstate 35',
            kind: 'interstate',
            ref: 'I-35',
            world: [0, -300]
        }
    ];
    const places: CorridorPlace[] = placeInputs.map((input) => {
        const ll = toLonLat(input.world[0], input.world[1]);
        return {
            id: input.id,
            name: input.name,
            kind: input.kind,
            lon: ll[0],
            lat: ll[1],
            ref: input.ref
        };
    });

    return {
        format: 'ameridrive-austin-corridor',
        schemaVersion: 1,
        datasetId: 'austin-corridor',
        source: {
            name: 'synthetic-search-test-fixture',
            snapshot: 'test',
            license: 'project-owned',
            provenance: 'hand-authored inline unit-test fixture',
            curated: true
        },
        anchor: ANCHOR,
        bounds: { minLon: -98.0, minLat: 30.0, maxLon: -97.5, maxLat: 30.5 },
        attribution: [],
        nodes,
        edges,
        exits,
        pois,
        places
    };
}

const pack = createSyntheticPack();
const search = new CorridorSearch(pack);

function ids(results: SearchResult[]): string[] {
    return results.map((result) => result.id);
}

describe('CorridorSearch query matching', () => {
    it('matches interstate aliases and resolves them as destinations', () => {
        for (const query of ['I-35', 'IH 35', 'Interstate 35', 'i35', 'I 35', 'i-35']) {
            const results = search.search(query);
            expect(results.length).toBeGreaterThan(0);
            expect(results[0].id).toBe('place:place-i35');
            expect(results[0].kind).toBe('interstate');
            expect(results[0].title).toBe('I-35');
            expect(results[0].subtitle).toBe('Interstate 35');
            expect(results[0].world[0]).toBeCloseTo(0, 4);
            expect(results[0].world[1]).toBeCloseTo(-300, 4);
            expect(search.resolveDestination(results[0].id)).toEqual({ placeId: 'place-i35' });
        }
    });

    it('finds exits by ref, "exit" prefix, and name with world position', () => {
        const ref = search.search('238A');
        expect(ref[0].id).toBe('exit:exit-238a');
        expect(ref[0].kind).toBe('exit');
        expect(ref[0].title).toBe('Exit 238A');
        expect(ref[0].exitId).toBe('exit-238a');
        expect(ref[0].subtitle).toContain('I-35');
        expect(ref[0].subtitle).toContain('MLK Blvd');
        expect(ref[0].subtitle).toContain('toward Downtown / UT Austin');
        expect(ref[0].world[0]).toBeCloseTo(0, 4);
        expect(ref[0].world[1]).toBeCloseTo(300, 4);
        expect(ref[0].lon).toBeCloseTo(toLonLat(0, 300)[0], 9);
        expect(ref[0].lat).toBeCloseTo(toLonLat(0, 300)[1], 9);
        expect(search.resolveDestination(ref[0].id)).toEqual({ exitId: 'exit-238a' });

        expect(search.search('Exit 238')[0].id).toBe('exit:exit-238a');
        expect(search.search('236')[0].id).toBe('exit:exit-236');
        expect(search.search('Exit 236')[0].title).toBe('Exit 236');
        expect(search.search('MLK')[0].id).toBe('exit:exit-238a');
        expect(search.search('exit 238')[0].exitId).toBe('exit-238a');
    });

    it('normalizes case, punctuation, diacritics and ampersands for POI names', () => {
        expect(search.search("Buc-ee's")[0].id).toBe('poi:1');
        expect(search.search("BUC-EE'S")[0].id).toBe('poi:1');
        expect(search.search('buc ees')[0].id).toBe('poi:1');
        expect(search.search('Shell')[0].id).toBe('poi:2');
        expect(search.search('shell')[0].poiId).toBe(2);
        expect(search.search('san jose')[0].id).toBe('place:place-san-jose');
        expect(search.search('San José')[0].id).toBe('place:place-san-jose');
        expect(search.search('salt and pepper')[0].id).toBe('poi:9');
        expect(search.search('salt & pepper')[0].id).toBe('poi:9');
        expect(search.search('Salt & Pepper Pizza')[0].id).toBe('poi:9');
    });

    it('resolves cities and biases results toward the near position', () => {
        const austin = search.search('austin', { near: { x: 0, z: 200 } });
        expect(austin[0].id).toBe('place:place-austin');
        expect(austin[0].kind).toBe('place');
        expect(austin[0].title).toBe('Austin');
        expect(austin[0].world[0]).toBeCloseTo(0, 4);
        expect(austin[0].world[1]).toBeCloseTo(150, 4);
        expect(search.resolveDestination(austin[0].id)).toEqual({ placeId: 'place-austin' });

        const noNear = search.search('round');
        expect(ids(noNear).slice(0, 2)).toEqual(['place:place-round-rock', 'place:place-round-top']);
        expect(noNear[0].score).toBeCloseTo(noNear[1].score, 9);

        const nearRock = search.search('round', { near: { x: 0, z: -4400 } });
        expect(ids(nearRock).slice(0, 2)).toEqual(['place:place-round-rock', 'place:place-round-top']);
        expect(nearRock[0].score).toBeGreaterThan(noNear[0].score);
        expect(nearRock[0].title).toBe('Round Rock');

        const nearTop = search.search('round', { near: { x: 2400, z: 2900 } });
        expect(ids(nearTop).slice(0, 2)).toEqual(['place:place-round-top', 'place:place-round-rock']);
        expect(nearTop[0].title).toBe('Round Top');

        const nearCapitol = search.search('capitol', { near: { x: 0, z: 0 } });
        expect(nearCapitol[0].id).toBe('place:place-capitol');
        const nearGarage = search.search('capitol', { near: { x: 170, z: -200 } });
        expect(nearGarage[0].id).toBe('poi:4');
        expect(nearGarage[0].title).toBe('Capitol Parking Garage');
    });
});

describe('CorridorSearch categories', () => {
    it('returns nearby fuel POIs sorted by distance to the near point', () => {
        const nearFrontage = { x: 150, z: 0 };
        const gas = search.search('gas', { near: nearFrontage });
        expect(gas).toHaveLength(2);
        expect(gas.every((result) => result.kind === 'poi')).toBe(true);
        expect(gas.map((result) => result.poiId)).toEqual([2, 1]);
        expect(gas[0].title).toBe('Shell');
        expect(gas[1].title).toBe("Buc-ee's");
        expect(gas[0].score).toBeGreaterThan(gas[1].score);
        expect(gas[0].world[0]).toBeCloseTo(165, 4);
        expect(gas[0].world[1]).toBeCloseTo(-40, 4);

        const nearBuc = search.search('gas', { near: { x: 180, z: 160 } });
        expect(nearBuc.map((result) => result.poiId)).toEqual([1, 2]);

        expect(search.search('fuel near me', { near: nearFrontage }).map((result) => result.poiId)).toEqual([2, 1]);
        expect(search.search('gas stations', { near: nearFrontage }).map((result) => result.poiId)).toEqual([2, 1]);
        const limited = search.search('gas', { near: nearFrontage, limit: 1 });
        expect(limited).toHaveLength(1);
        expect(limited[0].poiId).toBe(2);

        expect(search.search('gas', { kinds: ['exit'] })).toEqual([]);
        expect(search.search('gas', { kinds: ['place'] })).toEqual([]);
    });

    it('maps category synonyms and phrases to the right POIs', () => {
        const cases: [string, number, string][] = [
            ['restaurant', 9, 'Salt & Pepper Pizza'],
            ['restaurants', 9, 'Salt & Pepper Pizza'],
            ['hotels', 6, 'Austin Motel'],
            ['motel', 6, 'Austin Motel'],
            ['food', 9, 'Salt & Pepper Pizza'],
            ['supermarket', 7, 'Whole Foods Market'],
            ['grocery', 7, 'Whole Foods Market'],
            ['convenience store', 11, 'Congress Corner Store'],
            ['store', 11, 'Congress Corner Store'],
            ['repair', 8, 'Quick Fix Auto'],
            ['mechanic', 8, 'Quick Fix Auto'],
            ['dealership', 12, 'Lone Star Motors'],
            ['parking', 4, 'Capitol Parking Garage'],
            ['rest area', 3, 'Hill Country Rest Area'],
            ['truck stop', 5, 'Lone Star Truck Plaza']
        ];
        for (const [query, expectedPoiId, expectedTitle] of cases) {
            const results = search.search(query);
            expect(results.length, `query "${query}"`).toBeGreaterThan(0);
            expect(results[0].kind, `query "${query}"`).toBe('poi');
            expect(results[0].poiId, `query "${query}"`).toBe(expectedPoiId);
            expect(results[0].title, `query "${query}"`).toBe(expectedTitle);
        }

        // Restaurant near-bias ordering.
        const nearTaco = search.search('food', { near: { x: 325, z: -150 } });
        expect(nearTaco.map((result) => result.poiId)).toEqual([10, 9]);
        const nearPizza = search.search('food', { near: { x: 325, z: 100 } });
        expect(nearPizza.map((result) => result.poiId)).toEqual([9, 10]);
    });
});

describe('CorridorSearch determinism, options and resolution', () => {
    it('is deterministic, deduplicated, and respects kinds and limit', () => {
        const opts = { near: { x: 0, z: 200 }, limit: 8 };
        const first = search.search('austin', opts);
        const second = search.search('austin', opts);
        expect(first).toEqual(second);
        expect(first.length).toBeGreaterThan(1);
        expect(new Set(ids(first)).size).toBe(first.length);
        expect(first[0].id).toBe('place:place-austin');
        expect(first[0].score).toBeGreaterThan(first[1].score);

        const exitsOnly = search.search('238', { kinds: ['exit'] });
        expect(exitsOnly.length).toBeGreaterThan(0);
        expect(exitsOnly.every((result) => result.kind === 'exit')).toBe(true);
        expect(exitsOnly[0].id).toBe('exit:exit-238a');

        const placesOnly = search.search('austin', { kinds: ['place'] });
        expect(placesOnly.length).toBeGreaterThan(0);
        expect(placesOnly.every((result) => result.kind === 'place')).toBe(true);

        expect(search.search('austin', { limit: 1 })).toHaveLength(1);
        expect(search.search('')).toEqual([]);
        expect(search.search('   ')).toEqual([]);
        expect(search.search('near me')).toEqual([]);
        expect(search.suggest('238')).toEqual(search.search('238'));
    });

    it('resolves result ids (and raw ids) to planner targets usable by RoutePlanner', () => {
        expect(search.resolveDestination('poi:1')).toEqual({ poiId: 1 });
        expect(search.resolveDestination('exit:exit-238a')).toEqual({ exitId: 'exit-238a' });
        expect(search.resolveDestination('place:place-austin')).toEqual({ placeId: 'place-austin' });
        expect(search.resolveDestination('exit-238a')).toEqual({ exitId: 'exit-238a' });
        expect(search.resolveDestination('missing-id')).toBeNull();

        const planner = new RoutePlanner(pack);
        const poiTarget = search.resolveDestination(search.search("Buc-ee's")[0].id);
        expect(poiTarget).toEqual({ poiId: 1 });
        if (poiTarget) {
            const poiRoute = planner.plan({ x: 0, z: 1000 }, poiTarget);
            expect(poiRoute.ok).toBe(true);
            if (poiRoute.ok) {
                expect(poiRoute.edges[poiRoute.edges.length - 1].edgeId).toBe(160);
                expect(poiRoute.steps.some((step) => step.maneuver === 'exit' && step.exitRef === '238A')).toBe(true);
            }
        }

        const exitTarget = search.resolveDestination(search.search('238A')[0].id);
        expect(exitTarget).toEqual({ exitId: 'exit-238a' });
        if (exitTarget) {
            const exitRoute = planner.plan({ x: 0, z: 1000 }, exitTarget);
            expect(exitRoute.ok).toBe(true);
            if (exitRoute.ok) {
                expect(exitRoute.distanceM).toBeCloseTo(700, 6);
                expect(exitRoute.exits.map((exit) => exit.id)).toEqual(['exit-238a']);
            }
        }
    });

    it('synthesizes an interstate entry from motorway edges when no interstate place exists', () => {
        const syntheticPack: AustinCorridorPack = {
            ...pack,
            places: pack.places.filter((place) => place.id !== 'place-i35')
        };
        const syntheticSearch = new CorridorSearch(syntheticPack);
        const results = syntheticSearch.search('I-35');
        expect(results.length).toBeGreaterThan(0);
        expect(results[0].id).toBe('interstate:i-35');
        expect(results[0].kind).toBe('interstate');
        expect(results[0].title).toBe('I-35');
        expect(results[0].subtitle).toBe('Interstate');
        expect(results[0].world[0]).toBeCloseTo(0, 3);
        expect(results[0].world[1]).toBeCloseTo(1300, 3);

        const target = syntheticSearch.resolveDestination(results[0].id);
        expect(target).not.toBeNull();
        if (target && 'point' in target) {
            expect(target.point.x).toBeCloseTo(0, 3);
            expect(target.point.z).toBeCloseTo(1300, 3);
            const planner = new RoutePlanner(syntheticPack);
            const route = planner.plan({ x: 0, z: 1000 }, target);
            expect(route.ok).toBe(true);
        } else {
            throw new Error('Expected synthesized interstate to resolve to a point target');
        }
    });
});
