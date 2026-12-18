import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { DataContractError } from '../../src/data/contracts/errors.ts';
import { DATA_MANIFEST_FORMAT, DATA_MANIFEST_VERSION, parseDataManifest } from '../../src/data/contracts/manifest.ts';
import type { DataAttribution, DataManifest } from '../../src/data/contracts/manifest.ts';
import {
    NO_EDGE,
    PoiAmenity,
    RoadFlag,
    SAMPLE_GRAPH_SCHEMA_VERSION,
    SampleAccess,
    SamplePoiKinds,
    SampleRoadClasses,
    SampleSurfaces,
    encodeSampleGraph,
    validateSampleGraph
} from '../../src/data/formats/sampleGraph.ts';
import type {
    SampleAccess as SampleAccessValue,
    SampleEdge,
    SampleNode,
    SamplePoi,
    SamplePoiKind,
    SampleRoadClass,
    SampleRoadGraph,
    SampleShapePoint,
    SampleSurface
} from '../../src/data/formats/sampleGraph.ts';
import { assertLonLat, haversineMeters } from '../../src/geo/geodesy.ts';
import { pointToTile } from '../../src/geo/tiles.ts';

export const SAMPLE_DATA_ROOT = fileURLToPath(new URL('../../public/data/v1/', import.meta.url));
export const SAMPLE_FIXTURE_PATH = fileURLToPath(new URL('./fixtures/austin-sample.source.json', import.meta.url));
export const SAMPLE_CHUNK_RELATIVE_PATH = 'packs/tx/austin-sample/sample-graph.adrg.gz';

interface SourceNode {
    id: number;
    lon: number;
    lat: number;
    elevM: number;
    stateFips: number;
}

interface SourceEdge {
    id: number;
    from: number;
    to: number;
    reverseEdge: number | null;
    roadClass: SampleRoadClass;
    lanes: number;
    speedKph: number;
    surface: SampleSurface;
    flags: string[];
    access: SampleAccessValue;
    ref: string;
    name: string;
    shape?: [number, number][];
}

interface SourcePoi {
    id: number;
    name: string;
    kind: SamplePoiKind;
    lon: number;
    lat: number;
    accessEdgeId: number;
    edgeOffsetM: number;
    amenities: string[];
}

export interface AustinSampleSource {
    source: {
        id: string;
        title: string;
        version: string;
        snapshotDate: string;
        license: string;
        provenance: string;
    };
    coordinateSystem: {
        horizontal: string;
        storageEncoding: string;
        engineFrame: string;
        tileAddressing: string;
    };
    verticalDatum: string;
    attribution: DataAttribution[];
    nodes: SourceNode[];
    edges: SourceEdge[];
    pois: SourcePoi[];
}

export interface AustinSampleOutput {
    manifest: DataManifest;
    manifestText: string;
    attributionText: string;
    files: { path: string; bytes: Uint8Array }[];
    graph: SampleRoadGraph;
}

const ROAD_FLAG_BITS: Record<string, number> = {
    oneway: RoadFlag.Oneway,
    toll: RoadFlag.Toll,
    bridge: RoadFlag.Bridge,
    tunnel: RoadFlag.Tunnel,
    ramp: RoadFlag.Ramp,
    roundabout: RoadFlag.Roundabout,
    divided: RoadFlag.Divided,
    private: RoadFlag.Private,
    unpaved: RoadFlag.Unpaved,
    connector: RoadFlag.Connector,
    restricted: RoadFlag.Restricted,
    hov: RoadFlag.Hov
};

const POI_AMENITY_BITS: Record<string, number> = {
    fuel: PoiAmenity.Fuel,
    diesel: PoiAmenity.Diesel,
    restrooms: PoiAmenity.Restrooms,
    shop: PoiAmenity.Shop,
    food: PoiAmenity.Food,
    truck_parking: PoiAmenity.TruckParking,
    air: PoiAmenity.Air,
    atm: PoiAmenity.Atm,
    ev_charging: PoiAmenity.EvCharging,
    showers: PoiAmenity.Showers
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
    if (!isRecord(value)) {
        throw new DataContractError('must be an object', path);
    }
    return value;
}

function asString(value: unknown, path: string): string {
    if (typeof value !== 'string') {
        throw new DataContractError('must be a string', path);
    }
    return value;
}

function asNumber(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new DataContractError('must be a finite number', path);
    }
    return value;
}

function asArray(value: unknown, path: string): unknown[] {
    if (!Array.isArray(value)) {
        throw new DataContractError('must be an array', path);
    }
    return value;
}

function assertPlainId(value: unknown, path: string): number {
    const id = asNumber(value, path);
    if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) {
        throw new DataContractError('must be a uint32 id', path);
    }
    return id;
}

function assertSourceLonLat(lon: number, lat: number, path: string): void {
    try {
        assertLonLat({ lon, lat });
    } catch (error) {
        throw new DataContractError(error instanceof Error ? error.message : 'invalid coordinates', path);
    }
}

function parseCoordinateSystem(value: unknown): AustinSampleSource['coordinateSystem'] {
    const record = asRecord(value, 'coordinateSystem');
    return {
        horizontal: asString(record.horizontal, 'coordinateSystem.horizontal'),
        storageEncoding: asString(record.storageEncoding, 'coordinateSystem.storageEncoding'),
        engineFrame: asString(record.engineFrame, 'coordinateSystem.engineFrame'),
        tileAddressing: asString(record.tileAddressing, 'coordinateSystem.tileAddressing')
    };
}

function parseAttribution(value: unknown): DataAttribution[] {
    return asArray(value, 'attribution').map((entry, index) => {
        const record = asRecord(entry, `attribution[${index}]`);
        const parsed: DataAttribution = {
            layer: asString(record.layer, `attribution[${index}].layer`),
            source: asString(record.source, `attribution[${index}].source`),
            license: asString(record.license, `attribution[${index}].license`)
        };
        if (record.licenseUrl !== undefined) {
            parsed.licenseUrl = asString(record.licenseUrl, `attribution[${index}].licenseUrl`);
        }
        if (record.text !== undefined) {
            parsed.text = asString(record.text, `attribution[${index}].text`);
        }
        return parsed;
    });
}

function parseFlags(value: unknown, path: string, table: Record<string, number>): string[] {
    return asArray(value, path).map((entry, index) => {
        const flag = asString(entry, `${path}[${index}]`);
        if (!(flag in table)) {
            throw new DataContractError(`unknown flag "${flag}"`, `${path}[${index}]`);
        }
        return flag;
    });
}

function parseSourceNodes(value: unknown): SourceNode[] {
    return asArray(value, 'nodes').map((entry, index) => {
        const path = `nodes[${index}]`;
        const record = asRecord(entry, path);
        const lon = asNumber(record.lon, `${path}.lon`);
        const lat = asNumber(record.lat, `${path}.lat`);
        assertSourceLonLat(lon, lat, path);
        return {
            id: assertPlainId(record.id, `${path}.id`),
            lon,
            lat,
            elevM: asNumber(record.elevM, `${path}.elevM`),
            stateFips: assertPlainId(record.stateFips ?? 48, `${path}.stateFips`)
        };
    });
}

function parseSourceEdges(value: unknown): SourceEdge[] {
    return asArray(value, 'edges').map((entry, index) => {
        const path = `edges[${index}]`;
        const record = asRecord(entry, path);
        const roadClass = asString(record.roadClass, `${path}.roadClass`);
        if (!(SampleRoadClasses as readonly string[]).includes(roadClass)) {
            throw new DataContractError(`unknown road class "${roadClass}"`, `${path}.roadClass`);
        }
        const surface = asString(record.surface, `${path}.surface`);
        if (!(SampleSurfaces as readonly string[]).includes(surface)) {
            throw new DataContractError(`unknown surface "${surface}"`, `${path}.surface`);
        }
        const access = asString(record.access, `${path}.access`);
        if (!(SampleAccess as readonly string[]).includes(access)) {
            throw new DataContractError(`unknown access "${access}"`, `${path}.access`);
        }
        const parsed: SourceEdge = {
            id: assertPlainId(record.id, `${path}.id`),
            from: assertPlainId(record.from, `${path}.from`),
            to: assertPlainId(record.to, `${path}.to`),
            reverseEdge:
                record.reverseEdge === null || record.reverseEdge === undefined
                    ? null
                    : assertPlainId(record.reverseEdge, `${path}.reverseEdge`),
            roadClass: roadClass as SampleRoadClass,
            lanes: asNumber(record.lanes, `${path}.lanes`),
            speedKph: asNumber(record.speedKph, `${path}.speedKph`),
            surface: surface as SampleSurface,
            flags: parseFlags(record.flags ?? [], `${path}.flags`, ROAD_FLAG_BITS),
            access: access as SampleAccessValue,
            ref: asString(record.ref ?? '', `${path}.ref`),
            name: asString(record.name, `${path}.name`)
        };
        if (record.shape !== undefined) {
            parsed.shape = asArray(record.shape, `${path}.shape`).map((point, pointIndex) => {
                const pair = asArray(point, `${path}.shape[${pointIndex}]`);
                if (pair.length !== 2) {
                    throw new DataContractError('shape point must be [lon, lat]', `${path}.shape[${pointIndex}]`);
                }
                const lon = asNumber(pair[0], `${path}.shape[${pointIndex}][0]`);
                const lat = asNumber(pair[1], `${path}.shape[${pointIndex}][1]`);
                assertSourceLonLat(lon, lat, `${path}.shape[${pointIndex}]`);
                return [lon, lat];
            });
        }
        return parsed;
    });
}

function parseSourcePois(value: unknown): SourcePoi[] {
    return asArray(value, 'pois').map((entry, index) => {
        const path = `pois[${index}]`;
        const record = asRecord(entry, path);
        const kind = asString(record.kind, `${path}.kind`);
        if (!(SamplePoiKinds as readonly string[]).includes(kind)) {
            throw new DataContractError(`unknown poi kind "${kind}"`, `${path}.kind`);
        }
        const lon = asNumber(record.lon, `${path}.lon`);
        const lat = asNumber(record.lat, `${path}.lat`);
        assertSourceLonLat(lon, lat, path);
        return {
            id: assertPlainId(record.id, `${path}.id`),
            name: asString(record.name, `${path}.name`),
            kind: kind as SamplePoiKind,
            lon,
            lat,
            accessEdgeId: assertPlainId(record.accessEdgeId, `${path}.accessEdgeId`),
            edgeOffsetM: asNumber(record.edgeOffsetM, `${path}.edgeOffsetM`),
            amenities: parseFlags(record.amenities ?? [], `${path}.amenities`, POI_AMENITY_BITS)
        };
    });
}

export function parseAustinSampleSource(input: unknown): AustinSampleSource {
    const root = asRecord(input, '$');
    const sourceRecord = asRecord(root.source, 'source');
    const source = {
        id: asString(sourceRecord.id, 'source.id'),
        title: asString(sourceRecord.title, 'source.title'),
        version: asString(sourceRecord.version, 'source.version'),
        snapshotDate: asString(sourceRecord.snapshotDate, 'source.snapshotDate'),
        license: asString(sourceRecord.license, 'source.license'),
        provenance: asString(sourceRecord.provenance, 'source.provenance')
    };
    return {
        source,
        coordinateSystem: parseCoordinateSystem(root.coordinateSystem),
        verticalDatum: asString(root.verticalDatum, 'verticalDatum'),
        attribution: parseAttribution(root.attribution),
        nodes: parseSourceNodes(root.nodes),
        edges: parseSourceEdges(root.edges),
        pois: parseSourcePois(root.pois)
    };
}

export function readAustinSampleSource(): unknown {
    return JSON.parse(readFileSync(SAMPLE_FIXTURE_PATH, 'utf8'));
}

function toE7(degrees: number): number {
    return Math.round(degrees * 1e7);
}

function sumFlags(flags: string[], table: Record<string, number>): number {
    return flags.reduce((mask, flag) => mask | (table[flag] ?? 0), 0);
}

function sha256Hex(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** Deterministically transforms the pinned fixture into graph + binary chunk + manifest. */
export function buildAustinSampleFromSource(input: unknown): AustinSampleOutput {
    const source = parseAustinSampleSource(input);

    const sourceNodeById = new Map(source.nodes.map((node) => [node.id, node]));
    const shape: SampleShapePoint[] = [];
    const nodes: SampleNode[] = source.nodes.map((node) => ({
        id: node.id,
        lonE7: toE7(node.lon),
        latE7: toE7(node.lat),
        elevCm: Math.round(node.elevM * 100),
        flags: 0,
        stateFips: node.stateFips
    }));

    const edges: SampleEdge[] = source.edges.map((edge) => {
        const from = sourceNodeById.get(edge.from);
        const to = sourceNodeById.get(edge.to);
        if (!from || !to) {
            throw new DataContractError(`edge ${edge.id} references an unknown node`, 'edges');
        }
        const waypoints = edge.shape ?? [
            [from.lon, from.lat],
            [to.lon, to.lat]
        ];
        if (waypoints.length < 2) {
            throw new DataContractError(`edge ${edge.id} requires at least two shape points`, 'edges');
        }
        if (waypoints[0][0] !== from.lon || waypoints[0][1] !== from.lat) {
            throw new DataContractError(`edge ${edge.id} shape must start at its from node`, 'edges');
        }
        const last = waypoints[waypoints.length - 1];
        if (last[0] !== to.lon || last[1] !== to.lat) {
            throw new DataContractError(`edge ${edge.id} shape must end at its to node`, 'edges');
        }
        let lengthM = 0;
        for (let i = 1; i < waypoints.length; i++) {
            lengthM += haversineMeters(
                { lon: waypoints[i - 1][0], lat: waypoints[i - 1][1] },
                { lon: waypoints[i][0], lat: waypoints[i][1] }
            );
        }
        const shapeStart = shape.length;
        for (const [lon, lat] of waypoints) {
            shape.push({ lonE7: toE7(lon), latE7: toE7(lat) });
        }
        return {
            id: edge.id,
            from: edge.from,
            to: edge.to,
            reverseEdge: edge.reverseEdge ?? NO_EDGE,
            lengthCm: Math.max(1, Math.round(lengthM * 100)),
            roadClass: edge.roadClass,
            lanes: edge.lanes,
            speedKph: edge.speedKph,
            surface: edge.surface,
            flags: sumFlags(edge.flags, ROAD_FLAG_BITS),
            access: edge.access,
            stateFips: sourceNodeById.get(edge.from)?.stateFips ?? 48,
            ref: edge.ref,
            name: edge.name,
            shapeStart,
            shapeCount: waypoints.length
        };
    });

    const pois: SamplePoi[] = source.pois.map((poi) => ({
        id: poi.id,
        name: poi.name,
        kind: poi.kind,
        stateFips: 48,
        lonE7: toE7(poi.lon),
        latE7: toE7(poi.lat),
        accessEdgeId: poi.accessEdgeId,
        edgeOffsetCm: Math.round(poi.edgeOffsetM * 100),
        amenities: sumFlags(poi.amenities, POI_AMENITY_BITS)
    }));

    const graph: SampleRoadGraph = { nodes, edges, pois, shape };
    validateSampleGraph(graph);

    const raw = encodeSampleGraph(graph);
    const compressed = gzipSync(raw, { level: 9 });
    const chunkBytes = new Uint8Array(compressed.buffer, compressed.byteOffset, compressed.byteLength);
    const manifestCandidate: DataManifest = {
        format: DATA_MANIFEST_FORMAT,
        manifestVersion: DATA_MANIFEST_VERSION,
        datasetId: source.source.id,
        datasetVersion: source.source.version,
        payloadSchemaVersion: SAMPLE_GRAPH_SCHEMA_VERSION,
        sourceSnapshot: source.source.snapshotDate,
        generatedBy: 'tools/gis/build-sample.ts',
        coordinateSystem: source.coordinateSystem,
        verticalDatum: source.verticalDatum,
        attribution: source.attribution,
        files: [
            {
                id: 'austin-sample-graph',
                path: SAMPLE_CHUNK_RELATIVE_PATH,
                kind: 'sample-graph',
                bytes: chunkBytes.byteLength,
                uncompressedBytes: raw.byteLength,
                encoding: 'gzip',
                sha256: sha256Hex(chunkBytes),
                schemaVersion: SAMPLE_GRAPH_SCHEMA_VERSION,
                tile: pointToTile({ lon: -97.7431, lat: 30.2672 }, 13)
            }
        ]
    };
    const manifest = parseDataManifest(manifestCandidate);
    const manifestText = `${JSON.stringify(manifest, null, 4)}\n`;
    const attributionText = `${source.attribution.map((entry) => entry.text ?? `${entry.layer} — ${entry.source} (${entry.license})`).join('\n')}\n`;

    return {
        manifest,
        manifestText,
        attributionText,
        files: [{ path: SAMPLE_CHUNK_RELATIVE_PATH, bytes: chunkBytes }],
        graph
    };
}

export function buildAustinSample(): AustinSampleOutput {
    return buildAustinSampleFromSource(readAustinSampleSource());
}

export function writeAustinSampleOutput(output: AustinSampleOutput, dataRoot = SAMPLE_DATA_ROOT): void {
    mkdirSync(dataRoot, { recursive: true });
    writeFileSync(resolve(dataRoot, 'manifest.json'), output.manifestText, 'utf8');
    writeFileSync(resolve(dataRoot, 'ATTRIBUTION.txt'), output.attributionText, 'utf8');
    for (const file of output.files) {
        const absolute = resolve(dataRoot, file.path);
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, file.bytes);
    }
}
