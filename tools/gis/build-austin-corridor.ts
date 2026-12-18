import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { AUSTIN_CORRIDOR_FORMAT, AUSTIN_CORRIDOR_SCHEMA_VERSION } from '../../src/data/contracts/austinCorridor.ts';
import type {
    AustinCorridorPack,
    CorridorAttribution,
    CorridorEdge,
    CorridorExit,
    CorridorNode,
    CorridorPlace,
    CorridorPlaceKind,
    CorridorPoi,
    CorridorPoiCategory,
    CorridorRoadClass
} from '../../src/data/contracts/austinCorridor.ts';
import { DataContractError } from '../../src/data/contracts/errors.ts';
import { DATA_MANIFEST_FORMAT, DATA_MANIFEST_VERSION, parseDataManifest } from '../../src/data/contracts/manifest.ts';
import type { DataAttribution, DataManifest } from '../../src/data/contracts/manifest.ts';
import { assertLonLat, haversineMeters } from '../../src/geo/geodesy.ts';

export const AUSTIN_CORRIDOR_DATA_ROOT = fileURLToPath(
    new URL('../../public/data/v1/packs/tx/austin/', import.meta.url)
);
export const AUSTIN_CORRIDOR_FIXTURE_PATH = fileURLToPath(
    new URL('./fixtures/austin-corridor.source.json', import.meta.url)
);
export const AUSTIN_CORRIDOR_PACK_FILE = 'corridor.json.gz';
export const AUSTIN_CORRIDOR_DATASET_ID = 'austin-corridor';
export const AUSTIN_CORRIDOR_GENERATED_BY = 'tools/gis/build-austin-corridor.ts';
export const AUSTIN_CORRIDOR_REGIONAL_ENVELOPE = Object.freeze({
    minLon: -98.0,
    maxLon: -97.0,
    minLat: 30.0,
    maxLat: 30.6
});

const ROAD_CLASSES: readonly CorridorRoadClass[] = [
    'motorway',
    'motorway_link',
    'trunk',
    'trunk_link',
    'primary',
    'primary_link',
    'secondary',
    'tertiary',
    'residential',
    'service',
    'frontage',
    'ramp'
];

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

const PLACE_KINDS: readonly CorridorPlaceKind[] = ['city', 'town', 'state', 'interstate', 'exit', 'landmark'];

const SITE_HINTS: readonly NonNullable<CorridorPoi['siteHint']>[] = [
    'fuel_canopy',
    'restaurant_pad',
    'hotel_lot',
    'retail_lot',
    'repair_shop',
    'parking_lot',
    'rest_area'
];

const DIRECTIONS: readonly NonNullable<CorridorExit['direction']>[] = ['N', 'S', 'E', 'W'];

const SPEED_RANGES: Record<CorridorRoadClass, readonly [number, number]> = {
    motorway: [100, 120],
    motorway_link: [40, 60],
    trunk: [70, 110],
    trunk_link: [40, 60],
    primary: [40, 70],
    primary_link: [30, 55],
    secondary: [40, 65],
    tertiary: [35, 60],
    residential: [25, 50],
    service: [20, 45],
    frontage: [45, 60],
    ramp: [40, 55]
};

const NON_ACCESS_ROAD_CLASSES: readonly CorridorRoadClass[] = [
    'motorway',
    'motorway_link',
    'trunk_link',
    'primary_link',
    'ramp'
];

export interface AustinCorridorSourceAttribution extends CorridorAttribution {
    licenseUrl?: string;
}

export interface AustinCorridorSource {
    source: AustinCorridorPack['source'];
    datasetVersion: string;
    anchor: { lon: number; lat: number };
    bounds: { minLon: number; minLat: number; maxLon: number; maxLat: number };
    coordinateSystem: {
        horizontal: string;
        storageEncoding: string;
        engineFrame: string;
        tileAddressing: string;
    };
    verticalDatum: string;
    attribution: AustinCorridorSourceAttribution[];
    nodes: CorridorNode[];
    edges: Omit<CorridorEdge, 'lengthM'>[];
    exits: CorridorExit[];
    pois: CorridorPoi[];
    places: CorridorPlace[];
}

export interface AustinCorridorSummary {
    nodeCount: number;
    edgeCount: number;
    exitCount: number;
    poiCount: number;
    placeCount: number;
    poiByCategory: Record<string, number>;
    motorwayKm: number;
    frontageKm: number;
    rampCount: number;
    motorwayEdgeCount: number;
    motorwayComponentCount: number;
    mainlineStronglyConnected: boolean;
    reachableExitCount: number;
    reachablePoiCount: number;
    reachableNodeCount: number;
}

export interface AustinCorridorOutput {
    pack: AustinCorridorPack;
    summary: AustinCorridorSummary;
    manifest: DataManifest;
    manifestText: string;
    packText: string;
    files: { path: string; bytes: Uint8Array }[];
    source: AustinCorridorSource;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
    if (!isRecord(value)) {
        throw new DataContractError('must be an object', path);
    }
    return value;
}

function asArray(value: unknown, path: string): unknown[] {
    if (!Array.isArray(value)) {
        throw new DataContractError('must be an array', path);
    }
    return value;
}

function asString(value: unknown, path: string, allowEmpty = false): string {
    if (typeof value !== 'string' || (!allowEmpty && value.trim().length === 0)) {
        throw new DataContractError(allowEmpty ? 'must be a string' : 'must be a non-empty string', path);
    }
    return value;
}

function optionalString(record: Record<string, unknown>, key: string, path: string): string | undefined {
    const value = record[key];
    if (value === undefined || value === null) {
        return undefined;
    }
    return asString(value, `${path}.${key}`, true);
}

function asNumber(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new DataContractError('must be a finite number', path);
    }
    return value;
}

function asInt(value: unknown, path: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new DataContractError(`must be an integer in [${min}, ${max}]`, path);
    }
    return value;
}

function optionalBoolean(record: Record<string, unknown>, key: string, path: string): boolean | undefined {
    const value = record[key];
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value !== 'boolean') {
        throw new DataContractError('must be a boolean', `${path}.${key}`);
    }
    return value;
}

function asLonLat(lonValue: unknown, latValue: unknown, path: string): [number, number] {
    const lon = asNumber(lonValue, `${path}.lon`);
    const lat = asNumber(latValue, `${path}.lat`);
    try {
        assertLonLat({ lon, lat });
    } catch (error) {
        throw new DataContractError(error instanceof Error ? error.message : 'invalid coordinates', path);
    }
    return [lon, lat];
}

function parseDirection(record: Record<string, unknown>, path: string): CorridorExit['direction'] {
    const value = record.direction;
    if (value === undefined || value === null) {
        return undefined;
    }
    const direction = asString(value, `${path}.direction`);
    if (!(DIRECTIONS as readonly string[]).includes(direction)) {
        throw new DataContractError(`unknown direction "${direction}"`, `${path}.direction`);
    }
    return direction as NonNullable<CorridorExit['direction']>;
}

function parseSourceAttribution(value: unknown): AustinCorridorSourceAttribution[] {
    return asArray(value, 'attribution').map((entry, index) => {
        const path = `attribution[${index}]`;
        const record = asRecord(entry, path);
        const parsed: AustinCorridorSourceAttribution = {
            layer: asString(record.layer, `${path}.layer`),
            source: asString(record.source, `${path}.source`),
            license: asString(record.license, `${path}.license`)
        };
        if (record.licenseUrl !== undefined) {
            parsed.licenseUrl = asString(record.licenseUrl, `${path}.licenseUrl`);
        }
        if (record.text !== undefined) {
            parsed.text = asString(record.text, `${path}.text`, true);
        }
        return parsed;
    });
}

function parseSourceNode(entry: unknown, index: number): CorridorNode {
    const path = `nodes[${index}]`;
    const record = asRecord(entry, path);
    const [lon, lat] = asLonLat(record.lon, record.lat, path);
    const node: CorridorNode = {
        id: asInt(record.id, `${path}.id`, 1),
        lon,
        lat
    };
    if (record.elevM !== undefined) {
        node.elevM = asNumber(record.elevM, `${path}.elevM`);
    }
    return node;
}

function parseShape(value: unknown, path: string): [number, number][] {
    return asArray(value, path).map((point, pointIndex) => {
        const pair = asArray(point, `${path}[${pointIndex}]`);
        if (pair.length !== 2) {
            throw new DataContractError('shape point must be [lon, lat]', `${path}[${pointIndex}]`);
        }
        const lon = asNumber(pair[0], `${path}[${pointIndex}][0]`);
        const lat = asNumber(pair[1], `${path}[${pointIndex}][1]`);
        try {
            assertLonLat({ lon, lat });
        } catch (error) {
            throw new DataContractError(
                error instanceof Error ? error.message : 'invalid coordinates',
                `${path}[${pointIndex}]`
            );
        }
        return [lon, lat];
    });
}

function parseSourceEdge(entry: unknown, index: number): Omit<CorridorEdge, 'lengthM'> {
    const path = `edges[${index}]`;
    const record = asRecord(entry, path);
    const roadClass = asString(record.roadClass, `${path}.roadClass`);
    if (!(ROAD_CLASSES as readonly string[]).includes(roadClass)) {
        throw new DataContractError(`unknown road class "${roadClass}"`, `${path}.roadClass`);
    }
    if (typeof record.oneway !== 'boolean') {
        throw new DataContractError('must be a boolean', `${path}.oneway`);
    }
    const oneway = record.oneway;
    const parsed: Omit<CorridorEdge, 'lengthM'> = {
        id: asInt(record.id, `${path}.id`, 1),
        from: asInt(record.from, `${path}.from`, 1),
        to: asInt(record.to, `${path}.to`, 1),
        roadClass: roadClass as CorridorRoadClass,
        lanes: asInt(record.lanes, `${path}.lanes`, 1, 4),
        speedKph: asNumber(record.speedKph, `${path}.speedKph`),
        oneway,
        shape: parseShape(record.shape, `${path}.shape`)
    };
    if (record.reverseEdge !== undefined && record.reverseEdge !== null) {
        parsed.reverseEdge = asInt(record.reverseEdge, `${path}.reverseEdge`, 1);
    }
    const ref = optionalString(record, 'ref', path);
    if (ref !== undefined) {
        parsed.ref = ref;
    }
    const name = optionalString(record, 'name', path);
    if (name !== undefined) {
        parsed.name = name;
    }
    const bridge = optionalBoolean(record, 'bridge', path);
    if (bridge !== undefined) {
        parsed.bridge = bridge;
    }
    const tunnel = optionalBoolean(record, 'tunnel', path);
    if (tunnel !== undefined) {
        parsed.tunnel = tunnel;
    }
    const toll = optionalBoolean(record, 'toll', path);
    if (toll !== undefined) {
        parsed.toll = toll;
    }
    return parsed;
}

function parseSourceExit(entry: unknown, index: number): CorridorExit {
    const path = `exits[${index}]`;
    const record = asRecord(entry, path);
    const parsed: CorridorExit = {
        id: asString(record.id, `${path}.id`),
        nodeId: asInt(record.nodeId, `${path}.nodeId`, 1),
        edgeId: asInt(record.edgeId, `${path}.edgeId`, 1),
        ref: asString(record.ref, `${path}.ref`)
    };
    const name = optionalString(record, 'name', path);
    if (name !== undefined) {
        parsed.name = name;
    }
    const destinations = optionalString(record, 'destinations', path);
    if (destinations !== undefined) {
        parsed.destinations = destinations;
    }
    const direction = parseDirection(record, path);
    if (direction !== undefined) {
        parsed.direction = direction;
    }
    return parsed;
}

function parseSourcePoi(entry: unknown, index: number): CorridorPoi {
    const path = `pois[${index}]`;
    const record = asRecord(entry, path);
    const category = asString(record.category, `${path}.category`);
    if (!(POI_CATEGORIES as readonly string[]).includes(category)) {
        throw new DataContractError(`unknown POI category "${category}"`, `${path}.category`);
    }
    const [lon, lat] = asLonLat(record.lon, record.lat, path);
    const parsed: CorridorPoi = {
        id: asInt(record.id, `${path}.id`, 1),
        name: asString(record.name, `${path}.name`),
        category: category as CorridorPoiCategory,
        lon,
        lat,
        accessEdgeId: asInt(record.accessEdgeId, `${path}.accessEdgeId`, 1),
        accessOffsetM: asNumber(record.accessOffsetM, `${path}.accessOffsetM`)
    };
    const brand = optionalString(record, 'brand', path);
    if (brand !== undefined) {
        parsed.brand = brand;
    }
    const address = optionalString(record, 'address', path);
    if (address !== undefined) {
        parsed.address = address;
    }
    if (record.amenities !== undefined) {
        parsed.amenities = asArray(record.amenities, `${path}.amenities`).map((amenity, amenityIndex) =>
            asString(amenity, `${path}.amenities[${amenityIndex}]`)
        );
    }
    if (record.siteHint !== undefined) {
        const siteHint = asString(record.siteHint, `${path}.siteHint`);
        if (!(SITE_HINTS as readonly string[]).includes(siteHint)) {
            throw new DataContractError(`unknown siteHint "${siteHint}"`, `${path}.siteHint`);
        }
        parsed.siteHint = siteHint as NonNullable<CorridorPoi['siteHint']>;
    }
    return parsed;
}

function parseSourcePlace(entry: unknown, index: number): CorridorPlace {
    const path = `places[${index}]`;
    const record = asRecord(entry, path);
    const kind = asString(record.kind, `${path}.kind`);
    if (!(PLACE_KINDS as readonly string[]).includes(kind)) {
        throw new DataContractError(`unknown place kind "${kind}"`, `${path}.kind`);
    }
    const [lon, lat] = asLonLat(record.lon, record.lat, path);
    const parsed: CorridorPlace = {
        id: asString(record.id, `${path}.id`),
        name: asString(record.name, `${path}.name`),
        kind: kind as CorridorPlaceKind,
        lon,
        lat
    };
    const ref = optionalString(record, 'ref', path);
    if (ref !== undefined) {
        parsed.ref = ref;
    }
    return parsed;
}

/** Parses and type-checks the pinned corridor source fixture. */
export function parseAustinCorridorSource(input: unknown): AustinCorridorSource {
    const root = asRecord(input, '$');
    const sourceRecord = asRecord(root.source, 'source');
    if (typeof sourceRecord.curated !== 'boolean') {
        throw new DataContractError('must be a boolean', 'source.curated');
    }
    const source: AustinCorridorPack['source'] = {
        name: asString(sourceRecord.name, 'source.name'),
        snapshot: asString(sourceRecord.snapshot, 'source.snapshot'),
        license: asString(sourceRecord.license, 'source.license'),
        provenance: asString(sourceRecord.provenance, 'source.provenance'),
        curated: sourceRecord.curated
    };
    const anchorRecord = asRecord(root.anchor, 'anchor');
    const anchor = {
        lon: asNumber(anchorRecord.lon, 'anchor.lon'),
        lat: asNumber(anchorRecord.lat, 'anchor.lat')
    };
    assertLonLat(anchor);
    const boundsRecord = asRecord(root.bounds, 'bounds');
    const bounds = {
        minLon: asNumber(boundsRecord.minLon, 'bounds.minLon'),
        minLat: asNumber(boundsRecord.minLat, 'bounds.minLat'),
        maxLon: asNumber(boundsRecord.maxLon, 'bounds.maxLon'),
        maxLat: asNumber(boundsRecord.maxLat, 'bounds.maxLat')
    };
    const coordRecord = asRecord(root.coordinateSystem, 'coordinateSystem');
    const coordinateSystem = {
        horizontal: asString(coordRecord.horizontal, 'coordinateSystem.horizontal'),
        storageEncoding: asString(coordRecord.storageEncoding, 'coordinateSystem.storageEncoding'),
        engineFrame: asString(coordRecord.engineFrame, 'coordinateSystem.engineFrame'),
        tileAddressing: asString(coordRecord.tileAddressing, 'coordinateSystem.tileAddressing')
    };
    return {
        source,
        datasetVersion: asString(root.datasetVersion, 'datasetVersion'),
        anchor,
        bounds,
        coordinateSystem,
        verticalDatum: asString(root.verticalDatum, 'verticalDatum'),
        attribution: parseSourceAttribution(root.attribution),
        nodes: asArray(root.nodes, 'nodes').map(parseSourceNode),
        edges: asArray(root.edges, 'edges').map(parseSourceEdge),
        exits: asArray(root.exits, 'exits').map(parseSourceExit),
        pois: asArray(root.pois, 'pois').map(parseSourcePoi),
        places: asArray(root.places, 'places').map(parseSourcePlace)
    };
}

function sha256Hex(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

/** Great-circle length of a [lon, lat] polyline in metres. */
export function computeEdgeLengthM(shape: readonly [number, number][]): number {
    let total = 0;
    for (let i = 1; i < shape.length; i++) {
        total += haversineMeters(
            { lon: shape[i - 1][0], lat: shape[i - 1][1] },
            { lon: shape[i][0], lat: shape[i][1] }
        );
    }
    return total;
}

function assertWithinBounds(lon: number, lat: number, bounds: AustinCorridorPack['bounds'], path: string): void {
    try {
        assertLonLat({ lon, lat });
    } catch (error) {
        throw new DataContractError(error instanceof Error ? error.message : 'invalid coordinates', path);
    }
    if (lon < bounds.minLon || lon > bounds.maxLon || lat < bounds.minLat || lat > bounds.maxLat) {
        throw new DataContractError(
            `coordinate [${lon}, ${lat}] is outside pack bounds ${JSON.stringify(bounds)}`,
            path
        );
    }
    const env = AUSTIN_CORRIDOR_REGIONAL_ENVELOPE;
    if (lon < env.minLon || lon > env.maxLon || lat < env.minLat || lat > env.maxLat) {
        throw new DataContractError(`coordinate [${lon}, ${lat}] is outside the Austin corridor envelope`, path);
    }
}

function buildAdjacency(
    nodeIds: readonly number[],
    edges: readonly CorridorEdge[]
): { forward: Map<number, number[]>; reverse: Map<number, number[]> } {
    const forward = new Map<number, number[]>();
    const reverse = new Map<number, number[]>();
    for (const id of nodeIds) {
        forward.set(id, []);
        reverse.set(id, []);
    }
    for (const edge of edges) {
        forward.get(edge.from)?.push(edge.to);
        reverse.get(edge.to)?.push(edge.from);
    }
    return { forward, reverse };
}

function reachableFrom(starts: Iterable<number>, adjacency: Map<number, number[]>): Set<number> {
    const seen = new Set<number>();
    const stack: number[] = [];
    for (const start of starts) {
        if (!seen.has(start)) {
            seen.add(start);
            stack.push(start);
        }
    }
    while (stack.length > 0) {
        const current = stack.pop() as number;
        const next = adjacency.get(current) ?? [];
        for (const id of next) {
            if (!seen.has(id)) {
                seen.add(id);
                stack.push(id);
            }
        }
    }
    return seen;
}

/** Number of SCCs that contain at least one motorway mainline endpoint. */
function countMotorwayComponents(
    nodeIds: readonly number[],
    edges: readonly CorridorEdge[],
    motorwayEndpoints: ReadonlySet<number>
): number {
    const { forward, reverse } = buildAdjacency(nodeIds, edges);
    const order: number[] = [];
    const visited = new Set<number>();
    for (const id of nodeIds) {
        if (visited.has(id)) {
            continue;
        }
        const stack: { id: number; index: number }[] = [{ id, index: 0 }];
        visited.add(id);
        while (stack.length > 0) {
            const frame = stack[stack.length - 1];
            const neighbours = forward.get(frame.id) ?? [];
            if (frame.index < neighbours.length) {
                const next = neighbours[frame.index++];
                if (!visited.has(next)) {
                    visited.add(next);
                    stack.push({ id: next, index: 0 });
                }
            } else {
                order.push(frame.id);
                stack.pop();
            }
        }
    }
    const componentByNode = new Map<number, number>();
    const componentCounts = new Map<number, number>();
    let component = 0;
    for (let i = order.length - 1; i >= 0; i--) {
        const seed = order[i];
        if (componentByNode.has(seed)) {
            continue;
        }
        const stack = [seed];
        componentByNode.set(seed, component);
        let count = 0;
        while (stack.length > 0) {
            const current = stack.pop() as number;
            count++;
            for (const next of reverse.get(current) ?? []) {
                if (!componentByNode.has(next)) {
                    componentByNode.set(next, component);
                    stack.push(next);
                }
            }
        }
        componentCounts.set(component, count);
        component++;
    }
    const motorwayComponents = new Set<number>();
    for (const id of motorwayEndpoints) {
        const comp = componentByNode.get(id);
        if (comp !== undefined) {
            motorwayComponents.add(comp);
        }
    }
    return motorwayComponents.size;
}

function distanceToPolylineM(lon: number, lat: number, shape: readonly [number, number][]): number {
    const refLon = lon;
    const refLat = lat;
    // Local equirectangular approximation is adequate for a proximity guard (<1 km).
    let best = Infinity;
    const px = 0;
    const py = 0;
    const project = (p: readonly [number, number]): [number, number] => [
        (p[0] - refLon) * 111320 * Math.cos((refLat * Math.PI) / 180),
        (p[1] - refLat) * 110540
    ];
    let prev = project(shape[0]);
    for (let i = 1; i < shape.length; i++) {
        const cur = project(shape[i]);
        const dx = cur[0] - prev[0];
        const dy = cur[1] - prev[1];
        const lenSq = dx * dx + dy * dy;
        const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - prev[0]) * dx + (py - prev[1]) * dy) / lenSq)) : 0;
        const cx = prev[0] + dx * t;
        const cy = prev[1] + dy * t;
        best = Math.min(best, Math.hypot(px - cx, py - cy));
        prev = cur;
    }
    return best;
}

/**
 * Validates the Austin corridor pack (schema, graph topology, exits, POIs, places,
 * reachability) and returns a deterministic summary. Throws {@link DataContractError}.
 */
export function validateAustinCorridorPack(pack: AustinCorridorPack): AustinCorridorSummary {
    if (pack.format !== AUSTIN_CORRIDOR_FORMAT) {
        throw new DataContractError(`format must be "${AUSTIN_CORRIDOR_FORMAT}"`, '$.format');
    }
    if (pack.schemaVersion !== AUSTIN_CORRIDOR_SCHEMA_VERSION) {
        throw new DataContractError(`schemaVersion must be ${AUSTIN_CORRIDOR_SCHEMA_VERSION}`, '$.schemaVersion');
    }
    if (pack.datasetId !== AUSTIN_CORRIDOR_DATASET_ID) {
        throw new DataContractError(`datasetId must be "${AUSTIN_CORRIDOR_DATASET_ID}"`, '$.datasetId');
    }
    if (!pack.source || typeof pack.source.curated !== 'boolean') {
        throw new DataContractError('source.curated must be a boolean', '$.source');
    }
    if (!pack.attribution || pack.attribution.length === 0) {
        throw new DataContractError('must be non-empty', '$.attribution');
    }
    const bounds = pack.bounds;
    if (!(bounds.minLon < bounds.maxLon && bounds.minLat < bounds.maxLat)) {
        throw new DataContractError('bounds must be a valid min/max rectangle', '$.bounds');
    }
    assertWithinBounds(bounds.minLon, bounds.minLat, bounds, '$.bounds');
    assertWithinBounds(bounds.maxLon, bounds.maxLat, bounds, '$.bounds');

    // Nodes.
    const nodeById = new Map<number, CorridorNode>();
    for (let i = 0; i < pack.nodes.length; i++) {
        const node = pack.nodes[i];
        const path = `$.nodes[${i}]`;
        if (!Number.isInteger(node.id) || node.id < 1) {
            throw new DataContractError('id must be a positive integer', `${path}.id`);
        }
        if (nodeById.has(node.id)) {
            throw new DataContractError(`duplicate node id ${node.id}`, `${path}.id`);
        }
        assertWithinBounds(node.lon, node.lat, bounds, path);
        if (node.elevM !== undefined && !Number.isFinite(node.elevM)) {
            throw new DataContractError('elevM must be finite', `${path}.elevM`);
        }
        nodeById.set(node.id, node);
    }

    // Edges.
    const edgeById = new Map<number, CorridorEdge>();
    const outgoing = new Map<number, CorridorEdge[]>();
    let motorwayLengthM = 0;
    let frontageLengthM = 0;
    let rampCount = 0;
    const motorwayEdges: CorridorEdge[] = [];
    for (let i = 0; i < pack.edges.length; i++) {
        const edge = pack.edges[i];
        const path = `$.edges[${i}]`;
        if (!Number.isInteger(edge.id) || edge.id < 1) {
            throw new DataContractError('id must be a positive integer', `${path}.id`);
        }
        if (edgeById.has(edge.id)) {
            throw new DataContractError(`duplicate edge id ${edge.id}`, `${path}.id`);
        }
        const from = nodeById.get(edge.from);
        const to = nodeById.get(edge.to);
        if (!from) {
            throw new DataContractError(`edge ${edge.id} references unknown from node ${edge.from}`, `${path}.from`);
        }
        if (!to) {
            throw new DataContractError(`edge ${edge.id} references unknown to node ${edge.to}`, `${path}.to`);
        }
        if (edge.from === edge.to) {
            throw new DataContractError(`edge ${edge.id} is a self-loop`, `${path}`);
        }
        if (!(ROAD_CLASSES as readonly string[]).includes(edge.roadClass)) {
            throw new DataContractError(`unknown road class "${edge.roadClass}"`, `${path}.roadClass`);
        }
        if (!Number.isInteger(edge.lanes) || edge.lanes < 1 || edge.lanes > 4) {
            throw new DataContractError('lanes must be an integer in [1, 4]', `${path}.lanes`);
        }
        const [minSpeed, maxSpeed] = SPEED_RANGES[edge.roadClass];
        if (edge.speedKph < minSpeed || edge.speedKph > maxSpeed) {
            throw new DataContractError(
                `speedKph ${edge.speedKph} outside realistic range [${minSpeed}, ${maxSpeed}] for ${edge.roadClass}`,
                `${path}.speedKph`
            );
        }
        if (typeof edge.oneway !== 'boolean') {
            throw new DataContractError('oneway must be a boolean', `${path}.oneway`);
        }
        if (!Array.isArray(edge.shape) || edge.shape.length < 2) {
            throw new DataContractError(`edge ${edge.id} shape must contain at least two points`, `${path}.shape`);
        }
        for (let p = 0; p < edge.shape.length; p++) {
            const point = edge.shape[p];
            if (!Array.isArray(point) || point.length !== 2) {
                throw new DataContractError('shape point must be [lon, lat]', `${path}.shape[${p}]`);
            }
            assertWithinBounds(point[0], point[1], bounds, `${path}.shape[${p}]`);
        }
        const first = edge.shape[0];
        const last = edge.shape[edge.shape.length - 1];
        if (Math.abs(first[0] - from.lon) > 1e-6 || Math.abs(first[1] - from.lat) > 1e-6) {
            throw new DataContractError(`edge ${edge.id} shape must start at its from node`, `${path}.shape`);
        }
        if (Math.abs(last[0] - to.lon) > 1e-6 || Math.abs(last[1] - to.lat) > 1e-6) {
            throw new DataContractError(`edge ${edge.id} shape must end at its to node`, `${path}.shape`);
        }
        const recomputed = computeEdgeLengthM(edge.shape);
        if (!(recomputed > 0) || !(edge.lengthM > 0)) {
            throw new DataContractError(`edge ${edge.id} must not have zero length`, `${path}.lengthM`);
        }
        if (Math.abs(recomputed - edge.lengthM) > Math.max(0.05, recomputed * 0.001)) {
            throw new DataContractError(
                `edge ${edge.id} lengthM ${edge.lengthM} does not match haversine shape length ${recomputed.toFixed(2)}`,
                `${path}.lengthM`
            );
        }
        if (edge.roadClass === 'motorway') {
            if (!edge.oneway) {
                throw new DataContractError(`motorway edge ${edge.id} carriageway must be oneway`, `${path}.oneway`);
            }
            if (edge.reverseEdge !== undefined) {
                throw new DataContractError(
                    `oneway edge ${edge.id} must not declare reverseEdge`,
                    `${path}.reverseEdge`
                );
            }
            motorwayEdges.push(edge);
            motorwayLengthM += edge.lengthM;
        } else if (edge.oneway) {
            if (edge.reverseEdge !== undefined) {
                throw new DataContractError(
                    `oneway edge ${edge.id} must not declare reverseEdge`,
                    `${path}.reverseEdge`
                );
            }
        } else {
            if (edge.reverseEdge === undefined) {
                throw new DataContractError(`two-way edge ${edge.id} must declare reverseEdge`, `${path}.reverseEdge`);
            }
        }
        if (edge.roadClass === 'frontage') {
            frontageLengthM += edge.lengthM;
        }
        if (edge.roadClass === 'ramp') {
            rampCount++;
        }
        edgeById.set(edge.id, edge);
    }
    // reverseEdge pairing check needs all edges registered.
    for (const edge of pack.edges) {
        if (edge.reverseEdge === undefined) {
            continue;
        }
        const reverse = edgeById.get(edge.reverseEdge);
        if (!reverse) {
            throw new DataContractError(`edge ${edge.id} reverseEdge ${edge.reverseEdge} does not exist`, '$.edges');
        }
        if (reverse.id === edge.id) {
            throw new DataContractError(`edge ${edge.id} reverseEdge points to itself`, '$.edges');
        }
        if (reverse.from !== edge.to || reverse.to !== edge.from) {
            throw new DataContractError(
                `edge ${edge.id} reverseEdge must run from its to node to its from node`,
                '$.edges'
            );
        }
        if (reverse.reverseEdge !== edge.id) {
            throw new DataContractError(`edge ${edge.id} reverseEdge is not symmetric`, '$.edges');
        }
        if (reverse.oneway !== edge.oneway) {
            throw new DataContractError(`edge ${edge.id} reverseEdge oneway flag must match`, '$.edges');
        }
    }
    for (const edge of pack.edges) {
        const list = outgoing.get(edge.from);
        if (list) {
            list.push(edge);
        } else {
            outgoing.set(edge.from, [edge]);
        }
    }
    if (motorwayEdges.length === 0) {
        throw new DataContractError('pack must contain motorway mainline edges', '$.edges');
    }

    // Exits.
    const exitIds = new Set<string>();
    for (let i = 0; i < pack.exits.length; i++) {
        const exit = pack.exits[i];
        const path = `$.exits[${i}]`;
        if (exitIds.has(exit.id)) {
            throw new DataContractError(`duplicate exit id "${exit.id}"`, `${path}.id`);
        }
        exitIds.add(exit.id);
        if (exit.ref.trim().length === 0) {
            throw new DataContractError('exit ref must be non-empty', `${path}.ref`);
        }
        const node = nodeById.get(exit.nodeId);
        if (!node) {
            throw new DataContractError(`exit ${exit.id} references unknown node ${exit.nodeId}`, `${path}.nodeId`);
        }
        const edge = edgeById.get(exit.edgeId);
        if (!edge) {
            throw new DataContractError(`exit ${exit.id} references unknown edge ${exit.edgeId}`, `${path}.edgeId`);
        }
        if (edge.roadClass !== 'motorway') {
            throw new DataContractError(`exit ${exit.id} edge must be a motorway carriageway`, `${path}.edgeId`);
        }
        if (edge.to !== exit.nodeId) {
            throw new DataContractError(`exit ${exit.id} edge must arrive at its junction node`, `${path}.edgeId`);
        }
        const ramps = (outgoing.get(exit.nodeId) ?? []).filter(
            (candidate) => candidate.roadClass === 'ramp' || candidate.roadClass === 'motorway_link'
        );
        if (ramps.length === 0) {
            throw new DataContractError(`exit ${exit.id} junction has no outgoing ramp`, `${path}.nodeId`);
        }
        if (exit.direction !== undefined && !(DIRECTIONS as readonly string[]).includes(exit.direction)) {
            throw new DataContractError(`unknown exit direction "${exit.direction}"`, `${path}.direction`);
        }
    }

    // Graph reachability.
    const nodeIds = pack.nodes.map((node) => node.id);
    const { forward, reverse } = buildAdjacency(nodeIds, pack.edges);
    const motorwayEndpoints = new Set<number>();
    for (const edge of motorwayEdges) {
        motorwayEndpoints.add(edge.from);
        motorwayEndpoints.add(edge.to);
    }
    const reachableFromMainline = reachableFrom(motorwayEndpoints, forward);
    const canReachMainline = reachableFrom(motorwayEndpoints, reverse);
    for (const node of pack.nodes) {
        if (!reachableFromMainline.has(node.id)) {
            throw new DataContractError(`node ${node.id} is unreachable from the I-35 motorway mainline`, '$.nodes');
        }
        if (!canReachMainline.has(node.id)) {
            throw new DataContractError(`node ${node.id} cannot reach the I-35 motorway mainline`, '$.nodes');
        }
    }
    const motorwayComponentCount = countMotorwayComponents(nodeIds, pack.edges, motorwayEndpoints);
    if (motorwayComponentCount !== 1) {
        throw new DataContractError(
            `motorway mainline must form one strongly connected corridor (found ${motorwayComponentCount} components)`,
            '$.edges'
        );
    }
    let reachableExitCount = 0;
    for (const exit of pack.exits) {
        const edge = edgeById.get(exit.edgeId) as CorridorEdge;
        if (reachableFromMainline.has(edge.from) && reachableFromMainline.has(exit.nodeId)) {
            reachableExitCount++;
        } else {
            throw new DataContractError(`exit ${exit.id} is not reachable from the mainline`, '$.exits');
        }
    }

    // POIs.
    const poiIds = new Set<number>();
    const poiByCategory: Record<string, number> = {};
    let reachablePoiCount = 0;
    for (let i = 0; i < pack.pois.length; i++) {
        const poi = pack.pois[i];
        const path = `$.pois[${i}]`;
        if (!Number.isInteger(poi.id) || poi.id < 1) {
            throw new DataContractError('id must be a positive integer', `${path}.id`);
        }
        if (poiIds.has(poi.id)) {
            throw new DataContractError(`duplicate POI id ${poi.id}`, `${path}.id`);
        }
        poiIds.add(poi.id);
        if (poi.name.trim().length === 0) {
            throw new DataContractError('POI name must be non-empty', `${path}.name`);
        }
        if (!(POI_CATEGORIES as readonly string[]).includes(poi.category)) {
            throw new DataContractError(`unknown POI category "${poi.category}"`, `${path}.category`);
        }
        assertWithinBounds(poi.lon, poi.lat, bounds, path);
        const accessEdge = edgeById.get(poi.accessEdgeId);
        if (!accessEdge) {
            throw new DataContractError(
                `POI ${poi.id} references unknown access edge ${poi.accessEdgeId}`,
                `${path}.accessEdgeId`
            );
        }
        if (NON_ACCESS_ROAD_CLASSES.includes(accessEdge.roadClass)) {
            throw new DataContractError(
                `POI ${poi.id} access edge ${poi.accessEdgeId} must be a public/frontage edge, not ${accessEdge.roadClass}`,
                `${path}.accessEdgeId`
            );
        }
        if (poi.accessOffsetM < 0 || poi.accessOffsetM > accessEdge.lengthM) {
            throw new DataContractError(
                `POI ${poi.id} accessOffsetM ${poi.accessOffsetM} outside edge length ${accessEdge.lengthM}`,
                `${path}.accessOffsetM`
            );
        }
        const distanceM = distanceToPolylineM(poi.lon, poi.lat, accessEdge.shape);
        if (distanceM > 150) {
            throw new DataContractError(
                `POI ${poi.id} is ${distanceM.toFixed(1)} m from its access edge (max 150 m)`,
                `${path}.accessEdgeId`
            );
        }
        if (poi.siteHint !== undefined && !(SITE_HINTS as readonly string[]).includes(poi.siteHint)) {
            throw new DataContractError(`unknown siteHint "${poi.siteHint}"`, `${path}.siteHint`);
        }
        if (!reachableFromMainline.has(accessEdge.from)) {
            throw new DataContractError(
                `POI ${poi.id} access edge is not reachable from the mainline`,
                `${path}.accessEdgeId`
            );
        }
        reachablePoiCount++;
        poiByCategory[poi.category] = (poiByCategory[poi.category] ?? 0) + 1;
    }

    // Places.
    const placeIds = new Set<string>();
    for (let i = 0; i < pack.places.length; i++) {
        const place = pack.places[i];
        const path = `$.places[${i}]`;
        if (placeIds.has(place.id)) {
            throw new DataContractError(`duplicate place id "${place.id}"`, `${path}.id`);
        }
        placeIds.add(place.id);
        if (place.name.trim().length === 0) {
            throw new DataContractError('place name must be non-empty', `${path}.name`);
        }
        if (!(PLACE_KINDS as readonly string[]).includes(place.kind)) {
            throw new DataContractError(`unknown place kind "${place.kind}"`, `${path}.kind`);
        }
        assertWithinBounds(place.lon, place.lat, bounds, path);
    }

    return {
        nodeCount: pack.nodes.length,
        edgeCount: pack.edges.length,
        exitCount: pack.exits.length,
        poiCount: pack.pois.length,
        placeCount: pack.places.length,
        poiByCategory,
        motorwayKm: round2(motorwayLengthM / 1000),
        frontageKm: round2(frontageLengthM / 1000),
        rampCount,
        motorwayEdgeCount: motorwayEdges.length,
        motorwayComponentCount,
        mainlineStronglyConnected: motorwayComponentCount === 1,
        reachableExitCount,
        reachablePoiCount,
        reachableNodeCount: reachableFromMainline.size
    };
}

/** Deterministically transforms the pinned fixture into pack + gzip artifact + manifest. */
export function buildAustinCorridorFromSource(input: unknown): AustinCorridorOutput {
    const source = parseAustinCorridorSource(input);
    const edges: CorridorEdge[] = source.edges.map((edge) => {
        const lengthM = round2(computeEdgeLengthM(edge.shape));
        return {
            id: edge.id,
            from: edge.from,
            to: edge.to,
            ...(edge.reverseEdge !== undefined ? { reverseEdge: edge.reverseEdge } : {}),
            roadClass: edge.roadClass,
            ...(edge.ref !== undefined ? { ref: edge.ref } : {}),
            ...(edge.name !== undefined ? { name: edge.name } : {}),
            lanes: edge.lanes,
            speedKph: edge.speedKph,
            oneway: edge.oneway,
            ...(edge.bridge !== undefined ? { bridge: edge.bridge } : {}),
            ...(edge.tunnel !== undefined ? { tunnel: edge.tunnel } : {}),
            ...(edge.toll !== undefined ? { toll: edge.toll } : {}),
            lengthM,
            shape: edge.shape
        };
    });

    const packAttribution: CorridorAttribution[] = source.attribution.map((entry) => {
        const mapped: CorridorAttribution = {
            layer: entry.layer,
            source: entry.source,
            license: entry.license
        };
        if (entry.text !== undefined) {
            mapped.text = entry.text;
        }
        return mapped;
    });

    const pack: AustinCorridorPack = {
        format: AUSTIN_CORRIDOR_FORMAT,
        schemaVersion: AUSTIN_CORRIDOR_SCHEMA_VERSION,
        datasetId: AUSTIN_CORRIDOR_DATASET_ID,
        source: source.source,
        anchor: source.anchor,
        bounds: source.bounds,
        attribution: packAttribution,
        nodes: source.nodes,
        edges,
        exits: source.exits,
        pois: source.pois,
        places: source.places
    };
    const summary = validateAustinCorridorPack(pack);

    const packText = JSON.stringify(pack);
    const rawBytes = Buffer.from(packText, 'utf8');
    const compressed = gzipSync(rawBytes, { level: 9 });
    const chunkBytes = new Uint8Array(compressed.buffer, compressed.byteOffset, compressed.byteLength);

    const manifestAttribution: DataAttribution[] = source.attribution.map((entry) => {
        const mapped: DataAttribution = {
            layer: entry.layer,
            source: entry.source,
            license: entry.license
        };
        if (entry.licenseUrl !== undefined) {
            mapped.licenseUrl = entry.licenseUrl;
        }
        if (entry.text !== undefined) {
            mapped.text = entry.text;
        }
        return mapped;
    });

    const manifestCandidate: DataManifest = {
        format: DATA_MANIFEST_FORMAT,
        manifestVersion: DATA_MANIFEST_VERSION,
        datasetId: AUSTIN_CORRIDOR_DATASET_ID,
        datasetVersion: source.datasetVersion,
        payloadSchemaVersion: AUSTIN_CORRIDOR_SCHEMA_VERSION,
        sourceSnapshot: source.source.snapshot,
        generatedBy: AUSTIN_CORRIDOR_GENERATED_BY,
        coordinateSystem: source.coordinateSystem,
        verticalDatum: source.verticalDatum,
        attribution: manifestAttribution,
        files: [
            {
                id: 'austin-corridor-pack',
                path: AUSTIN_CORRIDOR_PACK_FILE,
                kind: AUSTIN_CORRIDOR_DATASET_ID,
                bytes: chunkBytes.byteLength,
                uncompressedBytes: rawBytes.byteLength,
                encoding: 'gzip',
                sha256: sha256Hex(chunkBytes),
                schemaVersion: AUSTIN_CORRIDOR_SCHEMA_VERSION
            }
        ]
    };
    const manifest = parseDataManifest(manifestCandidate);
    const manifestText = `${JSON.stringify(manifest, null, 4)}\n`;

    return {
        pack,
        summary,
        manifest,
        manifestText,
        packText,
        files: [{ path: AUSTIN_CORRIDOR_PACK_FILE, bytes: chunkBytes }],
        source
    };
}

export function readAustinCorridorSource(): unknown {
    return JSON.parse(readFileSync(AUSTIN_CORRIDOR_FIXTURE_PATH, 'utf8'));
}

export function buildAustinCorridor(): AustinCorridorOutput {
    return buildAustinCorridorFromSource(readAustinCorridorSource());
}

export function writeAustinCorridorOutput(output: AustinCorridorOutput, dataRoot = AUSTIN_CORRIDOR_DATA_ROOT): void {
    mkdirSync(dataRoot, { recursive: true });
    writeFileSync(resolve(dataRoot, 'manifest.json'), output.manifestText, 'utf8');
    for (const file of output.files) {
        writeFileSync(resolve(dataRoot, file.path), file.bytes);
    }
}

const isDirectRun = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
    const output = buildAustinCorridor();
    writeAustinCorridorOutput(output);
    const file = output.files[0];
    const s = output.summary;
    console.log(
        `Built ${output.manifest.datasetId} v${output.manifest.datasetVersion}: ` +
            `${s.nodeCount} nodes, ${s.edgeCount} edges, ${s.exitCount} exits, ${s.poiCount} POIs, ${s.placeCount} places; ` +
            `motorway ${s.motorwayKm} km (${s.motorwayEdgeCount} edges, ${s.motorwayComponentCount} component), ` +
            `frontage ${s.frontageKm} km, ramps ${s.rampCount}; ` +
            `${file.path} ${file.bytes.byteLength} bytes compressed / ${output.manifest.files[0].uncompressedBytes} bytes raw`
    );
}
