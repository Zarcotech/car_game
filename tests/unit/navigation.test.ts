import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import type {
    AustinCorridorPack,
    CorridorEdge,
    CorridorExit,
    CorridorPlace,
    CorridorPoi,
    CorridorRoadClass
} from '../../src/data/contracts/austinCorridor.ts';
import { lonLatToWorld, worldToLonLat } from '../../src/navigation/geo/worldProjection.ts';
import {
    RoutePlanner,
    distanceToRouteM,
    projectPointToRoute,
    remainingDistanceM
} from '../../src/navigation/routing/RoutePlanner.ts';
import type { RouteEdgeSpan, RouteResult, RouteSuccess } from '../../src/navigation/routing/RoutePlanner.ts';
import { CorridorSearch } from '../../src/search/CorridorSearch.ts';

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

function toLonLatWorld(world: [number, number]): { lon: number; lat: number } {
    return worldToLonLat({ x: world[0], z: world[1] });
}

const NODE_COORDS: Record<number, [number, number]> = {
    // I-35 mainline (NB northbound toward -Z).
    1: [0, 1400], // M0 south end
    2: [0, 1200], // M0b
    3: [0, 1000], // M1 (Ben White / local connector)
    4: [0, 300], // M2 (Exit 238A)
    5: [0, -300], // M3 (Exit 236)
    6: [0, -1000], // M4 (Research Blvd connector)
    7: [0, -1250], // M4b
    8: [0, -1500], // M5 north end
    // Frontage road.
    9: [150, 180], // F1
    10: [150, -320], // F2
    // Congress Ave local street.
    11: [300, 1000], // L1
    12: [300, 700], // L1b
    13: [300, 400], // L2
    14: [300, 0], // L2b
    15: [300, -300], // L3
    16: [300, -1000], // L4
    // Lamar Blvd west alternative.
    17: [-250, 1000], // W1
    18: [-250, 300], // W2
    19: [-250, -300], // W3
    20: [-250, -1000], // W4
    // Disconnected one-way service drive.
    21: [2000, 2000], // D1
    22: [2200, 2000] // D2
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

interface SyntheticFixture {
    pack: AustinCorridorPack;
    ramp150Length: number;
    ramp151Length: number;
}

function createSyntheticPack(): SyntheticFixture {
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
    // I-35 northbound (south -> north).
    addEdge(101, 1, 2, straight(1, 2), { ...motorway, reverseEdge: 207 });
    addEdge(102, 2, 3, straight(2, 3), { ...motorway, reverseEdge: 206 });
    addEdge(103, 3, 4, straight(3, 4), { ...motorway, reverseEdge: 205 });
    addEdge(104, 4, 5, straight(4, 5), { ...motorway, reverseEdge: 204 });
    addEdge(105, 5, 6, straight(5, 6), { ...motorway, reverseEdge: 203 });
    addEdge(106, 6, 7, straight(6, 7), { ...motorway, reverseEdge: 202 });
    addEdge(107, 7, 8, straight(7, 8), { ...motorway, reverseEdge: 201 });
    // I-35 southbound (north -> south).
    addEdge(201, 8, 7, straight(8, 7), { ...motorway, reverseEdge: 107 });
    addEdge(202, 7, 6, straight(7, 6), { ...motorway, reverseEdge: 106 });
    addEdge(203, 6, 5, straight(6, 5), { ...motorway, reverseEdge: 105 });
    addEdge(204, 5, 4, straight(5, 4), { ...motorway, reverseEdge: 104 });
    addEdge(205, 4, 3, straight(4, 3), { ...motorway, reverseEdge: 103 });
    addEdge(206, 3, 2, straight(3, 2), { ...motorway, reverseEdge: 102 });
    addEdge(207, 2, 1, straight(2, 1), { ...motorway, reverseEdge: 101 });

    // Exit ramps.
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

    // Frontage road (two-way).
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

    // Congress Ave local street (two-way, 80 kph).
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

    // Cross-street connectors.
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

    // Tolled express shortcut parallel to Ben White Blvd.
    addEdge(317, 3, 11, straight(3, 11), {
        roadClass: 'primary_link',
        name: 'Ben White Express Ln',
        speedKph: 100,
        lanes: 1,
        oneway: true,
        toll: true
    });

    // West side connectors to Lamar Blvd.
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

    // Lamar Blvd west alternative (45 kph).
    const lamar = { roadClass: 'secondary' as const, name: 'Lamar Blvd', speedKph: 45 };
    addEdge(324, 17, 18, straight(17, 18), { ...lamar, reverseEdge: 327 });
    addEdge(325, 18, 19, straight(18, 19), { ...lamar, reverseEdge: 328 });
    addEdge(326, 19, 20, straight(19, 20), { ...lamar, reverseEdge: 329 });
    addEdge(327, 18, 17, straight(18, 17), { ...lamar, reverseEdge: 324 });
    addEdge(328, 19, 18, straight(19, 18), { ...lamar, reverseEdge: 325 });
    addEdge(329, 20, 19, straight(20, 19), { ...lamar, reverseEdge: 326 });

    // Disconnected one-way service drive.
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

    const pack: AustinCorridorPack = {
        format: 'ameridrive-austin-corridor',
        schemaVersion: 1,
        datasetId: 'austin-corridor',
        source: {
            name: 'synthetic-navigation-test-fixture',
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

    return {
        pack,
        ramp150Length: polylineLength(RAMP_150_SHAPE),
        ramp151Length: polylineLength(RAMP_151_SHAPE)
    };
}

const fixture = createSyntheticPack();
const pack = fixture.pack;
const planner = new RoutePlanner(pack);
const edgeById = new Map(pack.edges.map((edge) => [edge.id, edge]));

function expectOk(result: RouteResult): RouteSuccess {
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(`Expected route ok, got ${result.reason}`);
    return result;
}

function expectPointClose(actual: [number, number], expected: [number, number], digits = 4): void {
    expect(actual[0]).toBeCloseTo(expected[0], digits);
    expect(actual[1]).toBeCloseTo(expected[1], digits);
}

function expectedDurationS(spans: RouteEdgeSpan[]): number {
    let total = 0;
    for (const span of spans) {
        const edge = edgeById.get(span.edgeId);
        if (!edge) throw new Error(`Unknown edge ${span.edgeId}`);
        total += (span.toM - span.fromM) / (edge.speedKph / 3.6);
    }
    return total;
}

describe('RoutePlanner routing', () => {
    it('plans the fastest motorway route with expected distance, duration and guidance', () => {
        const route = expectOk(planner.plan({ x: 0, z: 1000 }, { x: 0, z: -1000 }));

        expect(route.distanceM).toBeCloseTo(2000, 6);
        expect(route.durationS).toBeCloseTo(2000 / (100 / 3.6), 6);
        expect(route.durationS).toBeCloseTo(72, 6);
        expect(route.edges.map((span) => span.edgeId)).toEqual([103, 104, 105]);
        expect(route.alternatives).toEqual([]);
        expect(route.durationS).toBeCloseTo(expectedDurationS(route.edges), 6);

        for (const span of route.edges) {
            const edge = edgeById.get(span.edgeId);
            expect(span.fromM).toBeCloseTo(0, 6);
            expect(span.toM).toBeCloseTo(edge?.lengthM ?? -1, 6);
        }

        expectPointClose(route.geometry[0], [0, 1000]);
        expectPointClose(route.geometry[route.geometry.length - 1], [0, -1000]);

        expect(route.steps).toHaveLength(2);
        expect(route.steps[0].maneuver).toBe('depart');
        expect(route.steps[0].instruction).toBe('Continue on I-35 North');
        expect(route.steps[0].distanceM).toBeCloseTo(2000, 6);
        expect(route.steps[0].roadRef).toBe('I-35');
        expect(route.steps[0].roadName).toBe('Interstate 35');
        expectPointClose(route.steps[0].at, [0, 1000]);
        expect(route.steps[1].maneuver).toBe('arrive');
        expect(route.steps[1].instruction).toBe('Arrive at destination');
        expect(route.steps[1].distanceM).toBe(0);
        expectPointClose(route.steps[1].at, [0, -1000]);

        // Exits encountered along the route (taken or passed), ordered by distance.
        expect(route.exits.map((exit) => exit.id)).toEqual(['exit-238a', 'exit-236']);
        const exit238 = route.exits[0];
        expect(exit238.ref).toBe('238A');
        expect(exit238.name).toBe('MLK Blvd');
        expect(exit238.destinations).toBe('Downtown / UT Austin');
        expect(exit238.direction).toBe('N');
        expect(exit238.distanceM).toBeCloseTo(700, 6);
        expectPointClose(exit238.world, [0, 300]);
        expect(exit238.lon).toBeCloseTo(toLonLatWorld([0, 300]).lon, 9);
        expect(exit238.lat).toBeCloseTo(toLonLatWorld([0, 300]).lat, 9);
        const exit236 = route.exits[1];
        expect(exit236.ref).toBe('236');
        expect(exit236.distanceM).toBeCloseTo(1300, 6);
        expectPointClose(exit236.world, [0, -300]);
    });

    it('handles same-edge partial routes in both directions and reports SAME_POINT', () => {
        const north = expectOk(planner.plan({ x: 0, z: 800 }, { x: 0, z: 500 }));
        expect(north.distanceM).toBeCloseTo(300, 6);
        expect(north.durationS).toBeCloseTo(300 / (100 / 3.6), 6);
        expect(north.edges).toHaveLength(1);
        expect(north.edges[0].edgeId).toBe(103);
        expect(north.edges[0].fromM).toBeCloseTo(200, 6);
        expect(north.edges[0].toM).toBeCloseTo(500, 6);
        expectPointClose(north.geometry[0], [0, 800]);
        expectPointClose(north.geometry[north.geometry.length - 1], [0, 500]);
        expect(north.steps).toHaveLength(2);
        expect(north.steps[0].maneuver).toBe('depart');
        expect(north.steps[0].distanceM).toBeCloseTo(300, 6);
        expect(north.steps[1].maneuver).toBe('arrive');
        expect(north.exits).toEqual([]);

        // Travelling the other way snaps to the paired southbound edge.
        const south = expectOk(planner.plan({ x: 0, z: 500 }, { x: 0, z: 800 }));
        expect(south.distanceM).toBeCloseTo(300, 6);
        expect(south.durationS).toBeCloseTo(300 / (100 / 3.6), 6);
        expect(south.edges).toHaveLength(1);
        expect(south.edges[0].edgeId).toBe(205);
        expect(south.edges[0].fromM).toBeCloseTo(200, 6);
        expect(south.edges[0].toM).toBeCloseTo(500, 6);
        expectPointClose(south.geometry[0], [0, 500]);
        expectPointClose(south.geometry[south.geometry.length - 1], [0, 800]);

        const same = planner.plan({ x: 0, z: 500 }, { x: 0, z: 500 });
        expect(same).toEqual({ ok: false, reason: 'SAME_POINT' });

        const sameNode = planner.plan({ x: 0, z: 1000 }, { x: 0, z: 1000 });
        expect(sameNode).toEqual({ ok: false, reason: 'SAME_POINT' });
    });

    it('respects edge direction on one-way edges and returns NO_ROUTE for unreachable targets', () => {
        const forward = expectOk(planner.plan({ x: 2000, z: 2000 }, { x: 2200, z: 2000 }));
        expect(forward.distanceM).toBeCloseTo(200, 6);
        expect(forward.durationS).toBeCloseTo(200 / (30 / 3.6), 6);
        expect(forward.edges).toEqual([{ edgeId: 400, fromM: 0, toM: 200 }]);
        expect(forward.steps[0].instruction).toBe('Head east on Private Drive');
        expectPointClose(forward.geometry[0], [2000, 2000]);
        expectPointClose(forward.geometry[1], [2200, 2000]);

        const backward = planner.plan({ x: 2200, z: 2000 }, { x: 2000, z: 2000 });
        expect(backward).toEqual({ ok: false, reason: 'NO_ROUTE' });
    });

    it('snaps POI destinations to their access edge and offset and emits an exit step', () => {
        const route = expectOk(planner.plan({ x: 0, z: 1000 }, { poiId: 1 }));
        const ramp = fixture.ramp150Length;

        expect(route.distanceM).toBeCloseTo(700 + ramp + 60, 6);
        expect(route.durationS).toBeCloseTo(700 / (100 / 3.6) + ramp / (50 / 3.6) + 60 / (40 / 3.6), 6);
        expect(route.edges).toHaveLength(3);
        expect(route.edges[0]).toEqual({ edgeId: 103, fromM: 0, toM: 700 });
        expect(route.edges[1].edgeId).toBe(150);
        expect(route.edges[1].fromM).toBeCloseTo(0, 6);
        expect(route.edges[1].toM).toBeCloseTo(ramp, 6);
        expect(route.edges[2].edgeId).toBe(160);
        expect(route.edges[2].fromM).toBeCloseTo(0, 6);
        expect(route.edges[2].toM).toBeCloseTo(60, 6);

        expectPointClose(route.geometry[0], [0, 1000]);
        expectPointClose(route.geometry[route.geometry.length - 1], [150, 120]);

        expect(route.steps).toHaveLength(3);
        expect(route.steps[0].maneuver).toBe('depart');
        expect(route.steps[0].instruction).toBe('Continue on I-35 North');
        expect(route.steps[0].distanceM).toBeCloseTo(700, 6);

        const exitStep = route.steps[1];
        expect(exitStep.maneuver).toBe('exit');
        expect(exitStep.exitRef).toBe('238A');
        expect(exitStep.instruction).toBe('Take Exit 238A toward Downtown / UT Austin');
        expect(exitStep.roadName).toBe('Exit 238A Ramp');
        expect(exitStep.distanceM).toBeCloseTo(ramp + 60, 6);
        expectPointClose(exitStep.at, [0, 300]);

        expect(route.steps[2].maneuver).toBe('arrive');
        expect(route.steps[2].instruction).toBe('Arrive at destination');
        expectPointClose(route.steps[2].at, [150, 120]);

        expect(route.exits).toHaveLength(1);
        expect(route.exits[0].id).toBe('exit-238a');
        expect(route.exits[0].distanceM).toBeCloseTo(700, 6);

        // Explicit edge/offset target resolves to the same access point.
        const edgeTarget = expectOk(planner.plan({ x: 0, z: 1000 }, { edgeId: 160, offsetM: 60 }));
        expect(edgeTarget.distanceM).toBeCloseTo(route.distanceM, 6);
        expect(edgeTarget.durationS).toBeCloseTo(route.durationS, 6);
        expect(edgeTarget.edges[edgeTarget.edges.length - 1].edgeId).toBe(160);
    });

    it('supports exit, place and point targets', () => {
        const toExit = expectOk(planner.plan({ x: 0, z: 1000 }, { exitId: 'exit-238a' }));
        expect(toExit.distanceM).toBeCloseTo(700, 6);
        expect(toExit.durationS).toBeCloseTo(700 / (100 / 3.6), 6);
        expect(toExit.edges.map((span) => span.edgeId)).toEqual([103]);
        expect(toExit.steps.map((step) => step.maneuver)).toEqual(['depart', 'arrive']);
        expect(toExit.exits.map((exit) => exit.id)).toEqual(['exit-238a']);
        expect(toExit.exits[0].distanceM).toBeCloseTo(700, 6);

        const toPlace = expectOk(planner.plan({ x: 0, z: 1000 }, { placeId: 'place-austin' }));
        expect(toPlace.distanceM).toBeCloseTo(850, 6);
        expect(toPlace.durationS).toBeCloseTo(850 / (100 / 3.6), 6);
        expect(toPlace.edges).toHaveLength(2);
        expect(toPlace.edges[0]).toEqual({ edgeId: 103, fromM: 0, toM: 700 });
        expect(toPlace.edges[1].edgeId).toBe(104);
        expect(toPlace.edges[1].fromM).toBeCloseTo(0, 6);
        expect(toPlace.edges[1].toM).toBeCloseTo(150, 6);
        expectPointClose(toPlace.geometry[toPlace.geometry.length - 1], [0, 150]);

        const toPoint = expectOk(planner.plan({ x: 0, z: 1000 }, { point: { x: 0, z: -1000 } }));
        expect(toPoint.distanceM).toBeCloseTo(2000, 6);
    });

    it('produces distinct, physically valid alternative routes when available', () => {
        const single = expectOk(planner.plan({ x: 0, z: 1000 }, { x: 0, z: -1000 }, { alternatives: 1 }));
        expect(single.alternatives).toHaveLength(1);

        const route = expectOk(planner.plan({ x: 0, z: 1000 }, { x: 0, z: -1000 }, { alternatives: 2 }));
        expect(route.edges.map((span) => span.edgeId)).toEqual([103, 104, 105]);
        expect(route.alternatives).toHaveLength(2);

        const signature = (spans: RouteEdgeSpan[]): string =>
            spans.map((span) => `${span.edgeId}:${span.fromM.toFixed(2)}:${span.toM.toFixed(2)}`).join('|');
        const signatures = new Set<string>([signature(route.edges)]);
        for (const alternative of route.alternatives) {
            const altSignature = signature(alternative.edges);
            expect(signatures.has(altSignature)).toBe(false);
            signatures.add(altSignature);
            expect(alternative.distanceM).toBeGreaterThan(route.distanceM);
            expect(alternative.durationS).toBeGreaterThan(route.durationS);
            expect(alternative.durationS).toBeCloseTo(expectedDurationS(alternative.edges), 6);
            const spanDistance = alternative.edges.reduce((sum, span) => sum + (span.toM - span.fromM), 0);
            expect(alternative.distanceM).toBeCloseTo(spanDistance, 6);
            expect(alternative.steps.length).toBeGreaterThanOrEqual(2);
            expect(alternative.steps[0].maneuver).toBe('depart');
            expect(alternative.steps[alternative.steps.length - 1].maneuver).toBe('arrive');
            expectPointClose(alternative.geometry[0], [0, 1000]);
            expectPointClose(alternative.geometry[alternative.geometry.length - 1], [0, -1000]);
        }

        // Primary is I-35; alternatives are the tolled/local Congress route and Lamar route.
        expect(route.alternatives[0].edges.map((span) => span.edgeId)).toEqual([317, 301, 302, 303, 304, 305, 314]);
        expect(route.alternatives[0].distanceM).toBeCloseTo(2600, 6);
        // 317: 300 m @ 100 kph + Congress 2000 m @ 80 kph + Research 300 m @ 60 kph.
        expect(route.alternatives[0].durationS).toBeCloseTo(
            300 / (100 / 3.6) + 2000 / (80 / 3.6) + 300 / (60 / 3.6),
            6
        );
        expect(route.alternatives[0].durationS).toBeCloseTo(118.8, 6);
        expect(route.alternatives[1].edges.map((span) => span.edgeId)).toEqual([320, 324, 325, 326, 322]);
        expect(route.alternatives[1].distanceM).toBeCloseTo(2500, 6);
        expect(route.alternatives[1].durationS).toBeCloseTo(200, 6);
        expect(route.alternatives[1].geometry.length).toBeGreaterThanOrEqual(2);
    });

    it('excludes toll edges when avoidTolls is set', () => {
        const fastest = expectOk(planner.plan({ x: 0, z: 1000 }, { x: 300, z: 1000 }));
        expect(fastest.edges.map((span) => span.edgeId)).toEqual([317]);
        expect(fastest.distanceM).toBeCloseTo(300, 6);
        expect(fastest.durationS).toBeCloseTo(300 / (100 / 3.6), 6);
        expect(fastest.durationS).toBeCloseTo(10.8, 6);

        const noTolls = expectOk(planner.plan({ x: 0, z: 1000 }, { x: 300, z: 1000 }, { avoidTolls: true }));
        expect(noTolls.edges.map((span) => span.edgeId)).toEqual([311]);
        expect(noTolls.distanceM).toBeCloseTo(300, 6);
        expect(noTolls.durationS).toBeCloseTo(300 / (60 / 3.6), 6);
        expect(noTolls.steps[0].maneuver).toBe('depart');

        const motorwayNoTolls = expectOk(planner.plan({ x: 0, z: 1000 }, { x: 0, z: -1000 }, { avoidTolls: true }));
        expect(motorwayNoTolls.edges.map((span) => span.edgeId)).toEqual([103, 104, 105]);
        expect(motorwayNoTolls.durationS).toBeCloseTo(72, 6);
    });

    it('returns NO_ROUTE for unreachable components and invalid targets', () => {
        expect(planner.plan({ x: 0, z: 1000 }, { x: 2100, z: 2000 })).toEqual({
            ok: false,
            reason: 'NO_ROUTE'
        });
        expect(planner.plan({ x: 0, z: 1000 }, { poiId: 9999 })).toEqual({
            ok: false,
            reason: 'NO_ROUTE'
        });
        expect(planner.plan({ x: 0, z: 1000 }, { placeId: 'missing' })).toEqual({
            ok: false,
            reason: 'NO_ROUTE'
        });
        expect(planner.plan({ x: 0, z: 1000 }, { exitId: 'missing' })).toEqual({
            ok: false,
            reason: 'NO_ROUTE'
        });
        expect(planner.plan({ x: 0, z: 1000 }, { edgeId: 999999 })).toEqual({
            ok: false,
            reason: 'NO_ROUTE'
        });
        expect(planner.plan({ x: Number.NaN, z: 0 }, { x: 0, z: 0 })).toEqual({
            ok: false,
            reason: 'NO_ROUTE'
        });

        const emptyPlanner = new RoutePlanner({
            ...pack,
            nodes: [],
            edges: [],
            exits: [],
            pois: [],
            places: []
        });
        expect(emptyPlanner.plan({ x: 0, z: 0 }, { x: 10, z: 0 })).toEqual({
            ok: false,
            reason: 'NO_ROUTE'
        });
        expect(emptyPlanner.nearestRoadSnap({ x: 0, z: 0 })).toBeNull();
    });
});

describe('RoutePlanner helpers', () => {
    it('measures off-route distance, route projection and remaining distance', () => {
        const route = expectOk(planner.plan({ x: 0, z: 1000 }, { x: 0, z: -1000 }));
        const geometry = route.geometry;

        expect(distanceToRouteM({ x: 50, z: 0 }, geometry)).toBeCloseTo(50, 6);
        expect(distanceToRouteM({ x: -30, z: 400 }, geometry)).toBeCloseTo(30, 6);
        expect(distanceToRouteM({ x: 0, z: -1000 }, geometry)).toBeCloseTo(0, 6);
        expect(distanceToRouteM({ x: 0, z: 2000 }, geometry)).toBeCloseTo(1000, 6);
        expect(planner.distanceToRouteM({ x: 20, z: 0 }, geometry)).toBeCloseTo(20, 6);
        expect(distanceToRouteM({ x: 0, z: 0 }, [])).toBe(Infinity);

        const projection = projectPointToRoute({ x: 30, z: 500 }, geometry);
        expect(projection.distanceM).toBeCloseTo(30, 6);
        expect(projection.alongM).toBeCloseTo(500, 6);
        expectPointClose(projection.point, [0, 500]);

        expect(remainingDistanceM(route, { x: 0, z: 500 })).toBeCloseTo(1500, 6);
        expect(planner.remainingDistanceM(route, { x: 0, z: -900 })).toBeCloseTo(100, 6);
        expect(remainingDistanceM(route, { x: 0, z: -1200 })).toBeCloseTo(0, 6);
        expect(remainingDistanceM(route, { x: 0, z: 1200 })).toBeCloseTo(2000, 6);
    });

    it('snaps arbitrary points to the nearest road for map/HUD matching', () => {
        const snap = planner.nearestRoadSnap({ x: 12, z: 500 });
        expect(snap).not.toBeNull();
        if (!snap) return;
        expect(snap.edgeId).toBe(103);
        expect(snap.offsetM).toBeCloseTo(500, 6);
        expect(snap.distanceM).toBeCloseTo(12, 6);
        expect(snap.point.x).toBeCloseTo(0, 6);
        expect(snap.point.z).toBeCloseTo(500, 6);
        expect(snap.roadClass).toBe('motorway');
        expect(snap.ref).toBe('I-35');
        expect(snap.name).toBe('Interstate 35');
        const ll = toLonLatWorld([0, 500]);
        expect(snap.lon).toBeCloseTo(ll.lon, 9);
        expect(snap.lat).toBeCloseTo(ll.lat, 9);

        expect(planner.nearestRoadSnap({ x: Number.NaN, z: 0 })).toBeNull();
    });
});

describe('RoutePlanner performance', () => {
    it('plans across a ~2k-edge synthetic grid quickly', () => {
        const gridSize = 23;
        const spacing = 150;
        const speedKph = 50;
        const nodes = [];
        const ll = (x: number, z: number) => worldToLonLat({ x, z });
        for (let iz = 0; iz < gridSize; iz++) {
            for (let ix = 0; ix < gridSize; ix++) {
                const coord = ll(ix * spacing, iz * spacing);
                nodes.push({ id: iz * gridSize + ix, lon: coord.lon, lat: coord.lat });
            }
        }
        const edges: CorridorEdge[] = [];
        let nextEdgeId = 1;
        const addGridEdge = (fromIx: number, fromIz: number, toIx: number, toIz: number): void => {
            const from = fromIz * gridSize + fromIx;
            const to = toIz * gridSize + toIx;
            const a = ll(fromIx * spacing, fromIz * spacing);
            const b = ll(toIx * spacing, toIz * spacing);
            edges.push({
                id: nextEdgeId++,
                from,
                to,
                roadClass: 'primary',
                name: fromIz === toIz ? `${fromIz}th St` : `${fromIx}th Ave`,
                lanes: 2,
                speedKph,
                oneway: false,
                lengthM: spacing,
                shape: [
                    [a.lon, a.lat],
                    [b.lon, b.lat]
                ]
            });
        };
        for (let iz = 0; iz < gridSize; iz++) {
            for (let ix = 0; ix < gridSize; ix++) {
                if (ix + 1 < gridSize) {
                    addGridEdge(ix, iz, ix + 1, iz);
                    addGridEdge(ix + 1, iz, ix, iz);
                }
                if (iz + 1 < gridSize) {
                    addGridEdge(ix, iz, ix, iz + 1);
                    addGridEdge(ix, iz + 1, ix, iz);
                }
            }
        }
        expect(edges.length).toBeGreaterThan(2000);

        const gridPack: AustinCorridorPack = {
            ...pack,
            nodes,
            edges,
            exits: [],
            pois: [],
            places: []
        };
        const gridPlanner = new RoutePlanner(gridPack);
        const from = { x: 0, z: 0 };
        const to = { x: (gridSize - 1) * spacing, z: (gridSize - 1) * spacing };

        const warmup = expectOk(gridPlanner.plan(from, to));
        expect(warmup.distanceM).toBeCloseTo((gridSize - 1) * spacing * 2, 6);

        const started = performance.now();
        const result = gridPlanner.plan(from, to, { alternatives: 1 });
        const elapsedMs = performance.now() - started;

        const route = expectOk(result);
        expect(route.distanceM).toBeCloseTo((gridSize - 1) * spacing * 2, 6);
        expect(route.durationS).toBeCloseTo(route.distanceM / (speedKph / 3.6), 6);
        expect(route.steps[0].maneuver).toBe('depart');
        expect(route.steps[route.steps.length - 1].maneuver).toBe('arrive');
        expect(elapsedMs).toBeLessThan(100);
    });
});

const REAL_PACK_PATH = resolve(process.cwd(), 'public/data/v1/packs/tx/austin/corridor.json.gz');
const hasRealPack = existsSync(REAL_PACK_PATH);

describe.skipIf(!hasRealPack)('Austin corridor pack smoke (conditional)', () => {
    it('builds planner/search from the real pack and routes along a real edge', () => {
        const loaded = JSON.parse(gunzipSync(readFileSync(REAL_PACK_PATH)).toString('utf8')) as AustinCorridorPack;
        expect(loaded.format).toBe('ameridrive-austin-corridor');
        expect(loaded.nodes.length).toBeGreaterThan(0);
        expect(loaded.edges.length).toBeGreaterThan(0);

        const realPlanner = new RoutePlanner(loaded);
        const realSearch = new CorridorSearch(loaded);
        expect(realSearch.search('I-35').length).toBeGreaterThan(0);
        expect(Array.isArray(realSearch.search('gas'))).toBe(true);

        const edge = loaded.edges.find(
            (candidate) => candidate.from !== candidate.to && candidate.lengthM > 10 && candidate.shape.length >= 2
        );
        expect(edge).toBeDefined();
        if (!edge) return;
        const fromNode = loaded.nodes.find((node) => node.id === edge.from);
        const toNode = loaded.nodes.find((node) => node.id === edge.to);
        expect(fromNode).toBeDefined();
        expect(toNode).toBeDefined();
        if (!fromNode || !toNode) return;

        const from = lonLatToWorld(fromNode.lon, fromNode.lat);
        const to = lonLatToWorld(toNode.lon, toNode.lat);
        const route = realPlanner.plan(from, to);
        expect(route.ok).toBe(true);
        if (route.ok) {
            expect(route.distanceM).toBeGreaterThan(0);
            expect(route.geometry.length).toBeGreaterThanOrEqual(2);
            expect(route.steps[0].maneuver).toBe('depart');
            expect(route.steps[route.steps.length - 1].maneuver).toBe('arrive');
        }

        const firstPoint = lonLatToWorld(edge.shape[0][0], edge.shape[0][1]);
        expect(realPlanner.nearestRoadSnap(firstPoint)).not.toBeNull();
    });
});
