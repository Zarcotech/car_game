import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import type {
    AustinCorridorPack,
    CorridorEdge,
    CorridorExit,
    CorridorPoi,
    CorridorPoiCategory
} from '../../src/data/contracts/austinCorridor.ts';
import { AUSTIN_CORRIDOR_FORMAT, AUSTIN_CORRIDOR_SCHEMA_VERSION } from '../../src/data/contracts/austinCorridor.ts';
import { DataContractError } from '../../src/data/contracts/errors.ts';
import { parseDataManifest } from '../../src/data/contracts/manifest.ts';
import { sha256Hex } from '../../src/data/sources/http.ts';
import { AUSTIN_ANCHOR } from '../../src/geo/austinAnchor.ts';
import { haversineMeters, metersPerDegLat, metersPerDegLon } from '../../src/geo/geodesy.ts';
import {
    AUSTIN_CORRIDOR_DATA_ROOT,
    AUSTIN_CORRIDOR_DATASET_ID,
    AUSTIN_CORRIDOR_FIXTURE_PATH,
    AUSTIN_CORRIDOR_PACK_FILE,
    buildAustinCorridor,
    computeEdgeLengthM,
    parseAustinCorridorSource,
    readAustinCorridorSource,
    validateAustinCorridorPack
} from '../../tools/gis/build-austin-corridor.ts';

const POI_CATEGORIES: readonly CorridorPoiCategory[] = [
    'fuel',
    'restaurant',
    'hotel',
    'grocery',
    'convenience',
    'repair',
    'dealership',
    'parking',
    'rest_area',
    'truck_stop',
    'other'
];

function clonePack(pack: AustinCorridorPack): AustinCorridorPack {
    return JSON.parse(JSON.stringify(pack)) as AustinCorridorPack;
}

function readDataFile(relativePath: string): Uint8Array {
    return new Uint8Array(readFileSync(resolve(AUSTIN_CORRIDOR_DATA_ROOT, relativePath)));
}

function buildReachability(pack: AustinCorridorPack): Map<number, number[]> {
    const adjacency = new Map<number, number[]>();
    for (const node of pack.nodes) {
        adjacency.set(node.id, []);
    }
    for (const edge of pack.edges) {
        adjacency.get(edge.from)?.push(edge.to);
    }
    return adjacency;
}

function bfs(starts: Iterable<number>, adjacency: Map<number, number[]>): Set<number> {
    const seen = new Set<number>();
    const queue: number[] = [];
    for (const start of starts) {
        if (!seen.has(start)) {
            seen.add(start);
            queue.push(start);
        }
    }
    for (let head = 0; head < queue.length; head++) {
        const current = queue[head];
        for (const next of adjacency.get(current) ?? []) {
            if (!seen.has(next)) {
                seen.add(next);
                queue.push(next);
            }
        }
    }
    return seen;
}

describe('Austin I-35 corridor dataset pack (M2)', () => {
    it('builds deterministic pack, gzip artifact and manifest from the pinned fixture', async () => {
        const first = buildAustinCorridor();
        const second = buildAustinCorridor();

        expect(first.packText).toBe(second.packText);
        expect(first.manifestText).toBe(second.manifestText);
        expect(Array.from(first.files[0].bytes)).toEqual(Array.from(second.files[0].bytes));
        expect(first.files[0].bytes.byteLength).toBeLessThanOrEqual(2 * 1024 * 1024);
        expect(Buffer.byteLength(first.packText, 'utf8')).toBeLessThanOrEqual(6 * 1024 * 1024);

        const entry = first.manifest.files[0];
        expect(entry.id).toBe('austin-corridor-pack');
        expect(entry.kind).toBe('austin-corridor');
        expect(entry.path).toBe('corridor.json.gz');
        expect(entry.encoding).toBe('gzip');
        expect(entry.schemaVersion).toBe(1);
        expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(entry.sha256).toBe(await sha256Hex(first.files[0].bytes));
        expect(entry.bytes).toBe(first.files[0].bytes.byteLength);
        expect(entry.uncompressedBytes).toBe(Buffer.byteLength(first.packText, 'utf8'));

        const raw = gunzipSync(first.files[0].bytes);
        expect(raw.toString('utf8')).toBe(first.packText);
        const roundTripped = JSON.parse(raw.toString('utf8')) as AustinCorridorPack;
        expect(roundTripped).toEqual(first.pack);
        expect(roundTripped.format).toBe(AUSTIN_CORRIDOR_FORMAT);
        expect(roundTripped.schemaVersion).toBe(AUSTIN_CORRIDOR_SCHEMA_VERSION);
        expect(roundTripped.datasetId).toBe(AUSTIN_CORRIDOR_DATASET_ID);
    });

    it('produces a valid manifest v1 with expected metadata and honest attribution', () => {
        const output = buildAustinCorridor();
        const manifest = parseDataManifest(JSON.parse(output.manifestText));
        expect(output.manifestText.endsWith('\n')).toBe(true);
        expect(manifest.datasetId).toBe('austin-corridor');
        expect(manifest.datasetVersion).toBe('2.0.0');
        expect(manifest.payloadSchemaVersion).toBe(1);
        expect(manifest.generatedBy).toBe('tools/gis/build-austin-corridor.ts');
        expect(manifest.sourceSnapshot).toBe(output.pack.source.snapshot);
        expect(manifest.files).toHaveLength(1);
        expect(manifest.files[0].path).toBe('corridor.json.gz');
        expect(manifest.coordinateSystem.engineFrame).toContain('+X east');
        expect(manifest.coordinateSystem.engineFrame).toContain('+Z south');
        expect(manifest.attribution.length).toBeGreaterThanOrEqual(2);
        const joined = manifest.attribution.map((entry) => `${entry.layer} ${entry.source} ${entry.license}`).join(' ');
        expect(joined).toMatch(/OpenStreetMap/);
        expect(joined).toMatch(/ODbL 1\.0/);
        expect(joined).toMatch(/TIGER\/Line/);
        expect(joined).toMatch(/3DEP/);

        // Curated fixture must be labelled honestly, never claiming to be an OSM extract.
        expect(output.pack.source.curated).toBe(true);
        expect(output.pack.source.provenance).toMatch(/not an OSM extract/i);
        expect(output.pack.source.license).toMatch(/no OSM or third-party data/i);
        expect(output.pack.anchor).toEqual({ lon: AUSTIN_ANCHOR.lon, lat: AUSTIN_ANCHOR.lat });
    });

    it('matches the committed artifacts under public/data/v1/packs/tx/austin byte-for-byte', () => {
        const rebuilt = buildAustinCorridor();
        expect(readFileSync(resolve(AUSTIN_CORRIDOR_DATA_ROOT, 'manifest.json'), 'utf8')).toBe(rebuilt.manifestText);
        const committed = readDataFile(AUSTIN_CORRIDOR_PACK_FILE);
        expect(Array.from(committed)).toEqual(Array.from(rebuilt.files[0].bytes));
        const pack = JSON.parse(gunzipSync(committed).toString('utf8')) as AustinCorridorPack;
        expect(pack).toEqual(rebuilt.pack);
    });

    it('parses the pinned source fixture and rejects malformed source fields', () => {
        const source = parseAustinCorridorSource(readAustinCorridorSource());
        expect(source.source.curated).toBe(true);
        expect(source.nodes.length).toBeGreaterThan(80);
        expect(source.edges.length).toBeGreaterThan(200);
        expect(readFileSync(AUSTIN_CORRIDOR_FIXTURE_PATH, 'utf8').length).toBeGreaterThan(10000);

        const bad = JSON.parse(readFileSync(AUSTIN_CORRIDOR_FIXTURE_PATH, 'utf8')) as Record<string, unknown>;
        bad.source = { ...(bad.source as Record<string, unknown>), curated: 'yes' };
        expect(() => parseAustinCorridorSource(bad)).toThrow(DataContractError);
    });

    it('passes full graph, exit, POI and place validation with expected counts', () => {
        const output = buildAustinCorridor();
        const summary = validateAustinCorridorPack(output.pack);
        expect(summary).toEqual(output.summary);
        expect(summary.nodeCount).toBeGreaterThanOrEqual(100);
        expect(summary.edgeCount).toBeGreaterThanOrEqual(250);
        expect(summary.exitCount).toBeGreaterThanOrEqual(40);
        expect(summary.poiCount).toBeGreaterThanOrEqual(50);
        expect(summary.placeCount).toBeGreaterThanOrEqual(15);
        expect(summary.rampCount).toBeGreaterThanOrEqual(80);
        expect(summary.motorwayEdgeCount).toBe(52);
        expect(summary.motorwayKm).toBeGreaterThan(90);
        expect(summary.motorwayKm).toBeLessThan(110);
        expect(summary.frontageKm).toBeGreaterThan(80);
        expect(summary.motorwayComponentCount).toBe(1);
        expect(summary.mainlineStronglyConnected).toBe(true);
        expect(summary.reachableExitCount).toBe(summary.exitCount);
        expect(summary.reachablePoiCount).toBe(summary.poiCount);
        expect(summary.reachableNodeCount).toBe(summary.nodeCount);

        // Every edge length equals its haversine shape length and shapes are real polylines.
        for (const edge of output.pack.edges) {
            expect(edge.shape.length).toBeGreaterThanOrEqual(2);
            expect(edge.lengthM).toBeGreaterThan(0);
            expect(Math.abs(computeEdgeLengthM(edge.shape) - edge.lengthM)).toBeLessThan(0.1);
            expect(edge.lanes).toBeGreaterThanOrEqual(1);
            expect(edge.lanes).toBeLessThanOrEqual(4);
        }

        // IDs are unique.
        expect(new Set(output.pack.nodes.map((node) => node.id)).size).toBe(output.pack.nodes.length);
        expect(new Set(output.pack.edges.map((edge) => edge.id)).size).toBe(output.pack.edges.length);
        expect(new Set(output.pack.exits.map((exit) => exit.id)).size).toBe(output.pack.exits.length);
        expect(new Set(output.pack.pois.map((poi) => poi.id)).size).toBe(output.pack.pois.length);
        expect(new Set(output.pack.places.map((place) => place.id)).size).toBe(output.pack.places.length);
    });

    it('keeps I-35 continuous from Round Rock through downtown Austin to Buda in both directions', () => {
        const { pack } = buildAustinCorridor();
        const motorway = pack.edges.filter((edge) => edge.roadClass === 'motorway');
        const nb = motorway.filter((edge) => edge.name === 'Interstate 35 North');
        const sb = motorway.filter((edge) => edge.name === 'Interstate 35 South');
        expect(nb.length).toBe(26);
        expect(sb.length).toBe(26);
        expect(nb.every((edge) => edge.oneway && edge.ref === 'I-35')).toBe(true);
        expect(sb.every((edge) => edge.oneway && edge.ref === 'I-35')).toBe(true);
        expect(nb.every((edge) => edge.reverseEdge === undefined)).toBe(true);
        expect(sb.every((edge) => edge.reverseEdge === undefined)).toBe(true);

        // Long mainline edges carry densified shape polylines (not just endpoints).
        const longEdges = motorway.filter((edge) => edge.lengthM > 1200);
        expect(longEdges.length).toBeGreaterThan(20);
        expect(longEdges.every((edge) => edge.shape.length >= 4)).toBe(true);

        const nodeById = new Map(pack.nodes.map((node) => [node.id, node]));
        const endpoints = motorway.flatMap((edge) => [nodeById.get(edge.from)!, nodeById.get(edge.to)!]);
        const nearestTo = (lon: number, lat: number): number =>
            Math.min(...endpoints.map((node) => haversineMeters({ lon, lat }, { lon: node.lon, lat: node.lat })));

        expect(nearestTo(-97.6789, 30.5083)).toBeLessThan(200); // Round Rock
        expect(nearestTo(-97.8267, 30.0832)).toBeLessThan(200); // Buda
        expect(nearestTo(AUSTIN_ANCHOR.lon, AUSTIN_ANCHOR.lat)).toBeLessThan(1000); // downtown Austin
        expect(Math.min(...endpoints.map((node) => node.lat))).toBeLessThanOrEqual(30.0832);
        expect(Math.max(...endpoints.map((node) => node.lat))).toBeGreaterThanOrEqual(30.5083);

        // Motorway mainline edges are contiguous chains with no gaps.
        for (let i = 0; i < nb.length; i++) {
            const edge = pack.edges.find((candidate) => candidate.id === 1 + i) as CorridorEdge;
            expect(edge.roadClass).toBe('motorway');
            expect(edge.to).toBe(100 + i);
            expect(edge.from).toBe(101 + i);
        }
        for (let i = 0; i < sb.length; i++) {
            const edge = pack.edges.find((candidate) => candidate.id === 101 + i) as CorridorEdge;
            expect(edge.roadClass).toBe('motorway');
            expect(edge.from).toBe(200 + i);
            expect(edge.to).toBe(201 + i);
        }
    });

    it('includes frontage roads on both sides and major central connectors', () => {
        const { pack } = buildAustinCorridor();
        const frontage = pack.edges.filter((edge) => edge.roadClass === 'frontage');
        const north = frontage.filter((edge) => edge.name === 'IH 35 North Frontage Rd');
        const south = frontage.filter((edge) => edge.name === 'IH 35 South Frontage Rd');
        expect(north.length).toBeGreaterThanOrEqual(26);
        expect(south.length).toBeGreaterThanOrEqual(26);
        expect(frontage.every((edge) => edge.oneway)).toBe(true);

        const named = (namePart: string): CorridorEdge[] =>
            pack.edges.filter((edge) => (edge.name ?? '').includes(namePart) || (edge.ref ?? '').includes(namePart));
        expect(named('US 183').length).toBeGreaterThanOrEqual(6);
        expect(named('US 290').length).toBeGreaterThanOrEqual(6);
        expect(named('SH 71').length).toBeGreaterThanOrEqual(6);
        expect(named('MoPac').length).toBeGreaterThanOrEqual(8);
        expect(named('Loop 1').length).toBeGreaterThanOrEqual(8);
        expect(named('Cesar Chavez St').length).toBeGreaterThanOrEqual(2);

        // Two-way connectors are paired with reverseEdge links.
        const twoWay = pack.edges.filter((edge) => !edge.oneway);
        expect(twoWay.length).toBeGreaterThanOrEqual(60);
        for (const edge of twoWay) {
            expect(edge.reverseEdge).toBeDefined();
            const reverse = pack.edges.find((candidate) => candidate.id === edge.reverseEdge)!;
            expect(reverse.from).toBe(edge.to);
            expect(reverse.to).toBe(edge.from);
            expect(reverse.reverseEdge).toBe(edge.id);
        }

        // Ramps connect mainline junctions to frontage roads.
        const ramps = pack.edges.filter((edge) => edge.roadClass === 'ramp');
        expect(ramps.length).toBe(108);
        expect(ramps.every((edge) => edge.oneway && edge.speedKph >= 40 && edge.speedKph <= 55)).toBe(true);
    });

    it('defines realistic exits reachable from the mainline with junctions and ramps', () => {
        const { pack } = buildAustinCorridor();
        const edgeById = new Map(pack.edges.map((edge) => [edge.id, edge]));
        const nodeById = new Map(pack.nodes.map((node) => [node.id, node]));
        const exits: CorridorExit[] = pack.exits;

        for (const exit of exits) {
            expect(nodeById.has(exit.nodeId)).toBe(true);
            const edge = edgeById.get(exit.edgeId);
            expect(edge).toBeDefined();
            expect(edge!.roadClass).toBe('motorway');
            expect(edge!.to).toBe(exit.nodeId);
            expect(exit.direction === 'N' || exit.direction === 'S').toBe(true);
            expect(exit.ref).toMatch(/^\d{3}[A-Z]?$/);
            expect(exit.name && exit.name.length > 0).toBe(true);
            expect(exit.destinations && exit.destinations.length > 0).toBe(true);
            // Junction has an outgoing off-ramp and an incoming on-ramp connecting the frontage road.
            const outgoingRamps = pack.edges.filter(
                (candidate) => candidate.from === exit.nodeId && candidate.roadClass === 'ramp'
            );
            const incomingRamps = pack.edges.filter(
                (candidate) => candidate.to === exit.nodeId && candidate.roadClass === 'ramp'
            );
            expect(outgoingRamps.length).toBe(1);
            expect(incomingRamps.length).toBe(1);
            for (const ramp of [...outgoingRamps, ...incomingRamps]) {
                const otherId = ramp.from === exit.nodeId ? ramp.to : ramp.from;
                const otherNode = nodeById.get(otherId)!;
                expect(Math.abs(otherNode.lon - nodeById.get(exit.nodeId)!.lon)).toBeGreaterThan(0.0004);
            }
            // Direction matches the carriageway naming.
            if (exit.direction === 'N') {
                expect(edge!.name).toContain('North');
            } else {
                expect(edge!.name).toContain('South');
            }
        }

        const names = exits.map((exit) => exit.name ?? '');
        for (const expected of [
            'Hesters Crossing',
            'US 79 / Main St',
            'US 183',
            'US 290 / Koenig Ln',
            'Airport Blvd',
            'MLK Blvd',
            'Cesar Chavez St',
            'Riverside Dr',
            'Oltorf St',
            'SH 71 / Ben White Blvd',
            'Woodland Ave',
            'Slaughter Ln',
            'FM 1626',
            'Main St / Buda'
        ]) {
            expect(names).toContain(expected);
        }
        const refs = new Set(exits.map((exit) => exit.ref));
        for (const ref of [
            '247',
            '246',
            '245',
            '244',
            '241',
            '240',
            '238',
            '234B',
            '234A',
            '233',
            '232',
            '231',
            '230',
            '229',
            '225',
            '223',
            '221'
        ]) {
            expect(refs.has(ref)).toBe(true);
        }

        // Both NB and SB exits exist for the central corridor; exits are reachable from all mainline nodes.
        const adjacency = buildReachability(pack);
        const mainlineNodes = new Set<number>();
        for (const edge of pack.edges) {
            if (edge.roadClass === 'motorway') {
                mainlineNodes.add(edge.from);
                mainlineNodes.add(edge.to);
            }
        }
        const reachable = bfs(mainlineNodes, adjacency);
        expect(reachable.size).toBe(pack.nodes.length);
        for (const exit of exits) {
            expect(reachable.has(exit.nodeId)).toBe(true);
            expect(reachable.has(edgeById.get(exit.edgeId)!.from)).toBe(true);
        }
        const directionsAtCentral = new Set(
            exits
                .filter((exit) => ['234B', '233', '232', '231', '230', '229'].includes(exit.ref))
                .map((exit) => exit.direction)
        );
        expect(directionsAtCentral).toEqual(new Set(['N', 'S']));
    });

    it('provides 50+ POIs across categories with valid drivable access and fuel/travel-center routes', () => {
        const { pack } = buildAustinCorridor();
        const edgeById = new Map(pack.edges.map((edge) => [edge.id, edge]));
        const nodeById = new Map(pack.nodes.map((node) => [node.id, node]));

        expect(pack.pois.length).toBeGreaterThanOrEqual(50);
        const byCategory = new Map<string, CorridorPoi[]>();
        for (const poi of pack.pois) {
            expect(POI_CATEGORIES).toContain(poi.category);
            byCategory.set(poi.category, [...(byCategory.get(poi.category) ?? []), poi]);
            const edge = edgeById.get(poi.accessEdgeId);
            expect(edge).toBeDefined();
            expect(edge!.roadClass).not.toBe('motorway');
            expect(edge!.roadClass).not.toBe('ramp');
            expect(poi.accessOffsetM).toBeGreaterThan(0);
            expect(poi.accessOffsetM).toBeLessThan(edge!.lengthM);
            expect(nodeById.has(edge!.from)).toBe(true);
            const bounds = pack.bounds;
            expect(poi.lon).toBeGreaterThanOrEqual(bounds.minLon);
            expect(poi.lon).toBeLessThanOrEqual(bounds.maxLon);
            expect(poi.lat).toBeGreaterThanOrEqual(bounds.minLat);
            expect(poi.lat).toBeLessThanOrEqual(bounds.maxLat);
        }
        for (const category of [
            'fuel',
            'restaurant',
            'hotel',
            'grocery',
            'convenience',
            'repair',
            'dealership',
            'parking',
            'rest_area',
            'truck_stop'
        ] as const) {
            expect(byCategory.get(category)?.length ?? 0).toBeGreaterThanOrEqual(1);
        }
        expect(byCategory.get('fuel')!.length).toBeGreaterThanOrEqual(6);

        // Large travel-center lots with fuel canopy hints exist, including one on the Buda/south side.
        const travelCenters = pack.pois.filter(
            (poi) =>
                (poi.category === 'fuel' || poi.category === 'truck_stop') &&
                poi.siteHint === 'fuel_canopy' &&
                (poi.amenities ?? []).includes('truck_parking') &&
                (poi.amenities ?? []).includes('diesel')
        );
        expect(travelCenters.length).toBeGreaterThanOrEqual(2);
        expect(travelCenters.some((poi) => poi.lat < 30.2)).toBe(true);
        expect(travelCenters.some((poi) => poi.name.includes('Buc-ee'))).toBe(true);

        // Drivable mainline -> off-ramp -> frontage path to fuel POIs (both NB and SB sides).
        const adjacency = buildReachability(pack);
        const motorwayNodes = pack.edges
            .filter((edge) => edge.roadClass === 'motorway')
            .flatMap((edge) => [edge.from, edge.to]);
        const reachable = bfs(motorwayNodes, adjacency);
        const fuelPois = pack.pois.filter((poi) => poi.category === 'fuel');
        for (const poi of fuelPois) {
            const access = edgeById.get(poi.accessEdgeId)!;
            expect(reachable.has(access.from)).toBe(true);
            // There is an off-ramp from a motorway carriageway into the frontage network feeding this POI.
            const feedingRamp = pack.edges.find(
                (edge) =>
                    edge.roadClass === 'ramp' &&
                    reachable.has(edge.from) &&
                    edge.to === access.from &&
                    reachable.has(edge.to)
            );
            expect(feedingRamp).toBeDefined();
        }

        // Downtown/lower corridor POIs exist as well.
        expect(pack.pois.filter((poi) => poi.lat < 30.3 && poi.lat > 30.22).length).toBeGreaterThanOrEqual(5);
        expect(pack.pois.filter((poi) => poi.lat < 30.2).length).toBeGreaterThanOrEqual(8);
    });

    it('includes searchable places for cities, I-35, exits and landmarks', () => {
        const { pack } = buildAustinCorridor();
        const byName = new Map(pack.places.map((place) => [place.name, place]));
        expect(byName.get('Round Rock')?.kind).toBe('city');
        expect(byName.get('Austin')?.kind).toBe('city');
        expect(byName.get('Buda')?.kind).toBe('city');
        expect(pack.places.some((place) => place.kind === 'interstate' && place.ref === 'I-35')).toBe(true);
        expect(pack.places.filter((place) => place.kind === 'exit').length).toBeGreaterThanOrEqual(6);
        expect(pack.places.filter((place) => place.kind === 'landmark').length).toBeGreaterThanOrEqual(4);
        expect(byName.get('Texas State Capitol')?.kind).toBe('landmark');
        expect(byName.get('University of Texas at Austin — UT Tower')?.kind).toBe('landmark');
        for (const place of pack.places) {
            expect(place.id.length).toBeGreaterThan(0);
            expect(place.lon).toBeGreaterThanOrEqual(pack.bounds.minLon);
            expect(place.lon).toBeLessThanOrEqual(pack.bounds.maxLon);
            expect(place.lat).toBeGreaterThanOrEqual(pack.bounds.minLat);
            expect(place.lat).toBeLessThanOrEqual(pack.bounds.maxLat);
        }
        const anchorOffsets = pack.places.map((place) =>
            haversineMeters({ lon: pack.anchor.lon, lat: pack.anchor.lat }, { lon: place.lon, lat: place.lat })
        );
        expect(Math.min(...anchorOffsets)).toBeLessThan(1000);
        // Ensure lat/lon scale matches WGS84 degrees around Austin.
        expect(metersPerDegLat(30.3)).toBeGreaterThan(110000);
        expect(metersPerDegLon(30.3)).toBeGreaterThan(96000);
    });

    it('rejects corrupted packs in validation', () => {
        const base = buildAustinCorridor().pack;

        const duplicateNode = clonePack(base);
        duplicateNode.nodes.push({ ...duplicateNode.nodes[0] });
        expect(() => validateAustinCorridorPack(duplicateNode)).toThrow(DataContractError);

        const unknownEndpoint = clonePack(base);
        unknownEndpoint.edges[0].to = 999999;
        expect(() => validateAustinCorridorPack(unknownEndpoint)).toThrow(DataContractError);

        const zeroLength = clonePack(base);
        const fromNode = zeroLength.nodes.find((node) => node.id === zeroLength.edges[0].from)!;
        zeroLength.edges[0].shape = [
            [fromNode.lon, fromNode.lat],
            [fromNode.lon, fromNode.lat]
        ];
        zeroLength.edges[0].lengthM = 0.01;
        expect(() => validateAustinCorridorPack(zeroLength)).toThrow(DataContractError);

        const badExitEdge = clonePack(base);
        badExitEdge.exits[0].edgeId = badExitEdge.edges.find((edge) => edge.roadClass !== 'motorway')!.id;
        expect(() => validateAustinCorridorPack(badExitEdge)).toThrow(DataContractError);

        const badExitNode = clonePack(base);
        badExitNode.exits[0].nodeId = badExitNode.nodes[0].id;
        expect(() => validateAustinCorridorPack(badExitNode)).toThrow(DataContractError);

        const badPoiOffset = clonePack(base);
        const accessEdge = badPoiOffset.edges.find((edge) => edge.id === badPoiOffset.pois[0].accessEdgeId)!;
        badPoiOffset.pois[0].accessOffsetM = accessEdge.lengthM + 10;
        expect(() => validateAustinCorridorPack(badPoiOffset)).toThrow(DataContractError);

        const unknownPoiEdge = clonePack(base);
        unknownPoiEdge.pois[0].accessEdgeId = 424242;
        expect(() => validateAustinCorridorPack(unknownPoiEdge)).toThrow(DataContractError);

        const outOfBounds = clonePack(base);
        outOfBounds.pois[0].lon = outOfBounds.bounds.maxLon + 0.1;
        expect(() => validateAustinCorridorPack(outOfBounds)).toThrow(DataContractError);

        const brokenPairing = clonePack(base);
        const twoWay = brokenPairing.edges.find((edge) => !edge.oneway)!;
        delete twoWay.reverseEdge;
        expect(() => validateAustinCorridorPack(brokenPairing)).toThrow(DataContractError);

        const badFormat = clonePack(base);
        badFormat.format = 'wrong-format' as typeof badFormat.format;
        expect(() => validateAustinCorridorPack(badFormat)).toThrow(DataContractError);
    });
});
