import { ChunkSectionType, decodeChunk, encodeChunk, getChunkSection } from '../contracts/chunk.ts';
import { DataContractError } from '../contracts/errors.ts';

export const SAMPLE_GRAPH_SCHEMA_VERSION = 1;
export const NO_EDGE = 0xffffffff;

export const SampleRoadClasses = [
    'motorway',
    'trunk',
    'primary',
    'secondary',
    'tertiary',
    'unclassified',
    'residential',
    'service',
    'living_street',
    'track',
    'ramp',
    'ferry'
] as const;
export type SampleRoadClass = (typeof SampleRoadClasses)[number];

export const SampleSurfaces = ['unknown', 'paved', 'concrete', 'asphalt', 'gravel', 'dirt'] as const;
export type SampleSurface = (typeof SampleSurfaces)[number];

export const SampleAccess = ['unknown', 'public', 'private', 'destination', 'no', 'permit'] as const;
export type SampleAccess = (typeof SampleAccess)[number];

export const SamplePoiKinds = [
    'other',
    'fuel',
    'restaurant',
    'hotel',
    'grocery',
    'convenience',
    'repair',
    'dealership',
    'parking',
    'truck_stop',
    'rest_area',
    'ev_charging'
] as const;
export type SamplePoiKind = (typeof SamplePoiKinds)[number];

export const RoadFlag = {
    Oneway: 1 << 0,
    Toll: 1 << 1,
    Bridge: 1 << 2,
    Tunnel: 1 << 3,
    Ramp: 1 << 4,
    Roundabout: 1 << 5,
    Divided: 1 << 6,
    Private: 1 << 7,
    Unpaved: 1 << 8,
    Connector: 1 << 9,
    Restricted: 1 << 10,
    Hov: 1 << 11
} as const;

export const PoiAmenity = {
    Fuel: 1 << 0,
    Diesel: 1 << 1,
    Restrooms: 1 << 2,
    Shop: 1 << 3,
    Food: 1 << 4,
    TruckParking: 1 << 5,
    Air: 1 << 6,
    Atm: 1 << 7,
    EvCharging: 1 << 8,
    Showers: 1 << 9
} as const;

export interface SampleNode {
    id: number;
    lonE7: number;
    latE7: number;
    elevCm: number;
    flags: number;
    stateFips: number;
}

export interface SampleEdge {
    id: number;
    from: number;
    to: number;
    reverseEdge: number;
    lengthCm: number;
    roadClass: SampleRoadClass;
    lanes: number;
    speedKph: number;
    surface: SampleSurface;
    flags: number;
    access: SampleAccess;
    stateFips: number;
    ref: string;
    name: string;
    shapeStart: number;
    shapeCount: number;
}

export interface SamplePoi {
    id: number;
    name: string;
    kind: SamplePoiKind;
    stateFips: number;
    lonE7: number;
    latE7: number;
    accessEdgeId: number;
    edgeOffsetCm: number;
    amenities: number;
}

export interface SampleShapePoint {
    lonE7: number;
    latE7: number;
}

export interface SampleRoadGraph {
    nodes: SampleNode[];
    edges: SampleEdge[];
    pois: SamplePoi[];
    shape: SampleShapePoint[];
}

const NODE_BYTES = 20;
const EDGE_BYTES = 44;
const POI_BYTES = 32;
const SHAPE_BYTES = 8;
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const textEncoder = new TextEncoder();

function classToIndex(value: SampleRoadClass): number {
    return SampleRoadClasses.indexOf(value);
}

function surfaceToIndex(value: SampleSurface): number {
    return SampleSurfaces.indexOf(value);
}

function accessToIndex(value: SampleAccess): number {
    return SampleAccess.indexOf(value);
}

function poiKindToIndex(value: SamplePoiKind): number {
    return SamplePoiKinds.indexOf(value);
}

function assertUint(value: number, max: number, path: string): void {
    if (!Number.isInteger(value) || value < 0 || value > max) {
        throw new DataContractError(`must be an integer in [0, ${max}]`, path);
    }
}

function assertInt(value: number, min: number, max: number, path: string): void {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new DataContractError(`must be an integer in [${min}, ${max}]`, path);
    }
}

function validateE7(lonE7: number, latE7: number, path: string): void {
    assertInt(lonE7, -1800000000, 1800000000, `${path}.lonE7`);
    assertInt(latE7, -900000000, 900000000, `${path}.latE7`);
}

/** Semantic validation shared by the offline builder and the runtime decoder. */
export function validateSampleGraph(graph: SampleRoadGraph): void {
    if (
        !Array.isArray(graph.nodes) ||
        !Array.isArray(graph.edges) ||
        !Array.isArray(graph.pois) ||
        !Array.isArray(graph.shape)
    ) {
        throw new DataContractError('graph must contain nodes, edges, pois and shape arrays');
    }
    const nodeIds = new Set<number>();
    for (const [index, node] of graph.nodes.entries()) {
        const path = `nodes[${index}]`;
        assertUint(node.id, 0xffffffff, `${path}.id`);
        if (nodeIds.has(node.id)) {
            throw new DataContractError(`duplicate node id ${node.id}`, `${path}.id`);
        }
        nodeIds.add(node.id);
        validateE7(node.lonE7, node.latE7, path);
        assertInt(node.elevCm, -1000000, 100000000, `${path}.elevCm`);
        assertUint(node.flags, 0xffff, `${path}.flags`);
        assertUint(node.stateFips, 255, `${path}.stateFips`);
    }
    const edgeById = new Map<number, SampleEdge>();
    for (const [index, edge] of graph.edges.entries()) {
        assertUint(edge.id, 0xffffffff, `edges[${index}].id`);
        if (edgeById.has(edge.id)) {
            throw new DataContractError(`duplicate edge id ${edge.id}`, `edges[${index}].id`);
        }
        edgeById.set(edge.id, edge);
    }
    for (const [index, edge] of graph.edges.entries()) {
        const path = `edges[${index}]`;
        if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
            throw new DataContractError('edge endpoints must reference existing nodes', path);
        }
        if (edge.from === edge.to) {
            throw new DataContractError('self-loop edges are not allowed', path);
        }
        if (edge.lengthCm <= 0) {
            throw new DataContractError('edge length must be positive', `${path}.lengthCm`);
        }
        if (classToIndex(edge.roadClass) < 0) {
            throw new DataContractError(`unknown road class "${String(edge.roadClass)}"`, `${path}.roadClass`);
        }
        if (surfaceToIndex(edge.surface) < 0) {
            throw new DataContractError(`unknown surface "${String(edge.surface)}"`, `${path}.surface`);
        }
        if (accessToIndex(edge.access) < 0) {
            throw new DataContractError(`unknown access "${String(edge.access)}"`, `${path}.access`);
        }
        assertUint(edge.lanes, 255, `${path}.lanes`);
        if (edge.lanes < 1) {
            throw new DataContractError('lanes must be >= 1', `${path}.lanes`);
        }
        assertUint(edge.speedKph, 255, `${path}.speedKph`);
        if (edge.speedKph < 1) {
            throw new DataContractError('speedKph must be >= 1', `${path}.speedKph`);
        }
        assertUint(edge.flags, 0xffff, `${path}.flags`);
        assertUint(edge.stateFips, 255, `${path}.stateFips`);
        assertUint(edge.shapeStart, 0xffffffff, `${path}.shapeStart`);
        assertUint(edge.shapeCount, 0xffff, `${path}.shapeCount`);
        if (edge.shapeStart + edge.shapeCount > graph.shape.length) {
            throw new DataContractError('edge shape range is out of bounds', path);
        }
        if (edge.shapeCount < 2) {
            throw new DataContractError('edge shape must contain at least two points', `${path}.shapeCount`);
        }
        if (edge.reverseEdge !== NO_EDGE) {
            assertUint(edge.reverseEdge, 0xffffffff, `${path}.reverseEdge`);
            const reverse = edgeById.get(edge.reverseEdge);
            if (!reverse) {
                throw new DataContractError(`reverse edge ${edge.reverseEdge} does not exist`, `${path}.reverseEdge`);
            }
            if (reverse.reverseEdge !== edge.id || reverse.from !== edge.to || reverse.to !== edge.from) {
                throw new DataContractError('reverse edge pairing is not symmetric', `${path}.reverseEdge`);
            }
        }
    }
    for (const [index, point] of graph.shape.entries()) {
        validateE7(point.lonE7, point.latE7, `shape[${index}]`);
    }
    const poiIds = new Set<number>();
    for (const [index, poi] of graph.pois.entries()) {
        const path = `pois[${index}]`;
        assertUint(poi.id, 0xffffffff, `${path}.id`);
        if (poiIds.has(poi.id)) {
            throw new DataContractError(`duplicate poi id ${poi.id}`, `${path}.id`);
        }
        poiIds.add(poi.id);
        if (poi.name.trim().length === 0) {
            throw new DataContractError('poi name must not be empty', `${path}.name`);
        }
        if (poiKindToIndex(poi.kind) < 0) {
            throw new DataContractError(`unknown poi kind "${String(poi.kind)}"`, `${path}.kind`);
        }
        assertUint(poi.stateFips, 255, `${path}.stateFips`);
        validateE7(poi.lonE7, poi.latE7, path);
        const accessEdge = edgeById.get(poi.accessEdgeId);
        if (!accessEdge) {
            throw new DataContractError('poi access edge does not exist', `${path}.accessEdgeId`);
        }
        if (poi.edgeOffsetCm < 0 || poi.edgeOffsetCm > accessEdge.lengthCm) {
            throw new DataContractError('poi edge offset is outside its access edge', `${path}.edgeOffsetCm`);
        }
        assertUint(poi.amenities, 0xffffffff, `${path}.amenities`);
    }
}

function encodeStringTable(strings: string[]): Uint8Array {
    const encoded = strings.map((value) => textEncoder.encode(value));
    const total = 4 + encoded.reduce((sum, bytes) => sum + 4 + bytes.byteLength, 0);
    const bytes = new Uint8Array(total);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, encoded.length, true);
    let offset = 4;
    for (const entry of encoded) {
        view.setUint32(offset, entry.byteLength, true);
        offset += 4;
        bytes.set(entry, offset);
        offset += entry.byteLength;
    }
    return bytes;
}

function decodeStringTable(data: Uint8Array, count: number): string[] {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.byteLength < 4) {
        throw new DataContractError('string table is truncated');
    }
    const declared = view.getUint32(0, true);
    if (declared !== count) {
        throw new DataContractError(`string table count mismatch: section=${count}, payload=${declared}`);
    }
    const strings: string[] = [];
    let offset = 4;
    for (let i = 0; i < declared; i++) {
        if (offset + 4 > data.byteLength) {
            throw new DataContractError('string table entry length is truncated');
        }
        const length = view.getUint32(offset, true);
        offset += 4;
        if (offset + length > data.byteLength) {
            throw new DataContractError('string table entry is truncated');
        }
        try {
            strings.push(textDecoder.decode(data.subarray(offset, offset + length)));
        } catch {
            throw new DataContractError('string table contains invalid UTF-8');
        }
        offset += length;
    }
    if (offset !== data.byteLength) {
        throw new DataContractError('string table has trailing bytes');
    }
    return strings;
}

export function encodeSampleGraph(graph: SampleRoadGraph): Uint8Array {
    validateSampleGraph(graph);

    const strings: string[] = [];
    const stringIds = new Map<string, number>();
    const intern = (value: string): number => {
        const existing = stringIds.get(value);
        if (existing !== undefined) {
            return existing;
        }
        const id = strings.length;
        strings.push(value);
        stringIds.set(value, id);
        return id;
    };
    const edgeRefIds = graph.edges.map((edge) => intern(edge.ref));
    const edgeNameIds = graph.edges.map((edge) => intern(edge.name));
    const poiNameIds = graph.pois.map((poi) => intern(poi.name));

    const stringsData = encodeStringTable(strings);

    const nodesData = new Uint8Array(graph.nodes.length * NODE_BYTES);
    const nodesView = new DataView(nodesData.buffer);
    graph.nodes.forEach((node, index) => {
        const o = index * NODE_BYTES;
        nodesView.setUint32(o, node.id, true);
        nodesView.setInt32(o + 4, node.lonE7, true);
        nodesView.setInt32(o + 8, node.latE7, true);
        nodesView.setInt32(o + 12, node.elevCm, true);
        nodesView.setUint16(o + 16, node.flags, true);
        nodesView.setUint8(o + 18, node.stateFips);
        nodesView.setUint8(o + 19, 0);
    });

    const edgesData = new Uint8Array(graph.edges.length * EDGE_BYTES);
    const edgesView = new DataView(edgesData.buffer);
    graph.edges.forEach((edge, index) => {
        const o = index * EDGE_BYTES;
        edgesView.setUint32(o, edge.id, true);
        edgesView.setUint32(o + 4, edge.from, true);
        edgesView.setUint32(o + 8, edge.to, true);
        edgesView.setUint32(o + 12, edge.reverseEdge, true);
        edgesView.setUint32(o + 16, edge.lengthCm, true);
        edgesView.setUint8(o + 20, classToIndex(edge.roadClass));
        edgesView.setUint8(o + 21, edge.lanes);
        edgesView.setUint8(o + 22, edge.speedKph);
        edgesView.setUint8(o + 23, surfaceToIndex(edge.surface));
        edgesView.setUint16(o + 24, edge.flags, true);
        edgesView.setUint8(o + 26, accessToIndex(edge.access));
        edgesView.setUint8(o + 27, edge.stateFips);
        edgesView.setUint32(o + 28, edgeRefIds[index], true);
        edgesView.setUint32(o + 32, edgeNameIds[index], true);
        edgesView.setUint32(o + 36, edge.shapeStart, true);
        edgesView.setUint16(o + 40, edge.shapeCount, true);
        edgesView.setUint16(o + 42, 0, true);
    });

    const poisData = new Uint8Array(graph.pois.length * POI_BYTES);
    const poisView = new DataView(poisData.buffer);
    graph.pois.forEach((poi, index) => {
        const o = index * POI_BYTES;
        poisView.setUint32(o, poi.id, true);
        poisView.setUint32(o + 4, poiNameIds[index], true);
        poisView.setUint8(o + 8, poiKindToIndex(poi.kind));
        poisView.setUint8(o + 9, poi.stateFips);
        poisView.setUint16(o + 10, 0, true);
        poisView.setInt32(o + 12, poi.lonE7, true);
        poisView.setInt32(o + 16, poi.latE7, true);
        poisView.setUint32(o + 20, poi.accessEdgeId, true);
        poisView.setUint32(o + 24, poi.edgeOffsetCm, true);
        poisView.setUint32(o + 28, poi.amenities, true);
    });

    const shapeData = new Uint8Array(graph.shape.length * SHAPE_BYTES);
    const shapeView = new DataView(shapeData.buffer);
    graph.shape.forEach((point, index) => {
        const o = index * SHAPE_BYTES;
        shapeView.setInt32(o, point.lonE7, true);
        shapeView.setInt32(o + 4, point.latE7, true);
    });

    return encodeChunk({
        payloadSchemaVersion: SAMPLE_GRAPH_SCHEMA_VERSION,
        sections: [
            { type: ChunkSectionType.Strings, count: strings.length, data: stringsData },
            { type: ChunkSectionType.Nodes, count: graph.nodes.length, data: nodesData },
            { type: ChunkSectionType.Edges, count: graph.edges.length, data: edgesData },
            { type: ChunkSectionType.Pois, count: graph.pois.length, data: poisData },
            { type: ChunkSectionType.Shape, count: graph.shape.length, data: shapeData }
        ]
    });
}

export function decodeSampleGraph(bytes: Uint8Array): SampleRoadGraph {
    const chunk = decodeChunk(bytes);
    if (chunk.payloadSchemaVersion !== SAMPLE_GRAPH_SCHEMA_VERSION) {
        throw new DataContractError(
            `unsupported sample graph schema version ${chunk.payloadSchemaVersion} (expected ${SAMPLE_GRAPH_SCHEMA_VERSION})`
        );
    }
    const stringsSection = getChunkSection(chunk, ChunkSectionType.Strings);
    const nodesSection = getChunkSection(chunk, ChunkSectionType.Nodes);
    const edgesSection = getChunkSection(chunk, ChunkSectionType.Edges);
    const poisSection = getChunkSection(chunk, ChunkSectionType.Pois);
    const shapeSection = getChunkSection(chunk, ChunkSectionType.Shape);

    if (nodesSection.length !== nodesSection.count * NODE_BYTES) {
        throw new DataContractError('nodes section length does not match its count');
    }
    if (edgesSection.length !== edgesSection.count * EDGE_BYTES) {
        throw new DataContractError('edges section length does not match its count');
    }
    if (poisSection.length !== poisSection.count * POI_BYTES) {
        throw new DataContractError('pois section length does not match its count');
    }
    if (shapeSection.length !== shapeSection.count * SHAPE_BYTES) {
        throw new DataContractError('shape section length does not match its count');
    }

    const strings = decodeStringTable(stringsSection.data, stringsSection.count);
    const stringAt = (id: number, path: string): string => {
        if (id >= strings.length) {
            throw new DataContractError(`string id ${id} is out of range`, path);
        }
        return strings[id];
    };

    const nodesView = new DataView(
        nodesSection.data.buffer,
        nodesSection.data.byteOffset,
        nodesSection.data.byteLength
    );
    const nodes: SampleNode[] = Array.from({ length: nodesSection.count }, (_, index) => {
        const o = index * NODE_BYTES;
        return {
            id: nodesView.getUint32(o, true),
            lonE7: nodesView.getInt32(o + 4, true),
            latE7: nodesView.getInt32(o + 8, true),
            elevCm: nodesView.getInt32(o + 12, true),
            flags: nodesView.getUint16(o + 16, true),
            stateFips: nodesView.getUint8(o + 18)
        };
    });

    const edgesView = new DataView(
        edgesSection.data.buffer,
        edgesSection.data.byteOffset,
        edgesSection.data.byteLength
    );
    const edges: SampleEdge[] = Array.from({ length: edgesSection.count }, (_, index) => {
        const o = index * EDGE_BYTES;
        const classIndex = edgesView.getUint8(o + 20);
        const surfaceIndex = edgesView.getUint8(o + 23);
        const accessIndex = edgesView.getUint8(o + 26);
        if (classIndex >= SampleRoadClasses.length) {
            throw new DataContractError(`invalid road class index ${classIndex}`, `edges[${index}].roadClass`);
        }
        if (surfaceIndex >= SampleSurfaces.length) {
            throw new DataContractError(`invalid surface index ${surfaceIndex}`, `edges[${index}].surface`);
        }
        if (accessIndex >= SampleAccess.length) {
            throw new DataContractError(`invalid access index ${accessIndex}`, `edges[${index}].access`);
        }
        return {
            id: edgesView.getUint32(o, true),
            from: edgesView.getUint32(o + 4, true),
            to: edgesView.getUint32(o + 8, true),
            reverseEdge: edgesView.getUint32(o + 12, true),
            lengthCm: edgesView.getUint32(o + 16, true),
            roadClass: SampleRoadClasses[classIndex],
            lanes: edgesView.getUint8(o + 21),
            speedKph: edgesView.getUint8(o + 22),
            surface: SampleSurfaces[surfaceIndex],
            flags: edgesView.getUint16(o + 24, true),
            access: SampleAccess[accessIndex],
            stateFips: edgesView.getUint8(o + 27),
            ref: stringAt(edgesView.getUint32(o + 28, true), `edges[${index}].ref`),
            name: stringAt(edgesView.getUint32(o + 32, true), `edges[${index}].name`),
            shapeStart: edgesView.getUint32(o + 36, true),
            shapeCount: edgesView.getUint16(o + 40, true)
        };
    });

    const poisView = new DataView(poisSection.data.buffer, poisSection.data.byteOffset, poisSection.data.byteLength);
    const pois: SamplePoi[] = Array.from({ length: poisSection.count }, (_, index) => {
        const o = index * POI_BYTES;
        const kindIndex = poisView.getUint8(o + 8);
        if (kindIndex >= SamplePoiKinds.length) {
            throw new DataContractError(`invalid poi kind index ${kindIndex}`, `pois[${index}].kind`);
        }
        return {
            id: poisView.getUint32(o, true),
            name: stringAt(poisView.getUint32(o + 4, true), `pois[${index}].name`),
            kind: SamplePoiKinds[kindIndex],
            stateFips: poisView.getUint8(o + 9),
            lonE7: poisView.getInt32(o + 12, true),
            latE7: poisView.getInt32(o + 16, true),
            accessEdgeId: poisView.getUint32(o + 20, true),
            edgeOffsetCm: poisView.getUint32(o + 24, true),
            amenities: poisView.getUint32(o + 28, true)
        };
    });

    const shapeView = new DataView(
        shapeSection.data.buffer,
        shapeSection.data.byteOffset,
        shapeSection.data.byteLength
    );
    const shape: SampleShapePoint[] = Array.from({ length: shapeSection.count }, (_, index) => {
        const o = index * SHAPE_BYTES;
        return {
            lonE7: shapeView.getInt32(o, true),
            latE7: shapeView.getInt32(o + 4, true)
        };
    });

    const graph: SampleRoadGraph = { nodes, edges, pois, shape };
    validateSampleGraph(graph);
    return graph;
}

/** Decoded route-graph statistics used by the boot HUD and diagnostics. */
export interface SampleGraphStats {
    nodeCount: number;
    edgeCount: number;
    poiCount: number;
    shapeCount: number;
    motorwayEdgeCount: number;
}

export function summarizeSampleGraph(graph: SampleRoadGraph): SampleGraphStats {
    return {
        nodeCount: graph.nodes.length,
        edgeCount: graph.edges.length,
        poiCount: graph.pois.length,
        shapeCount: graph.shape.length,
        motorwayEdgeCount: graph.edges.filter((edge) => edge.roadClass === 'motorway').length
    };
}
