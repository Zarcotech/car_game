import type {
    AustinCorridorPack,
    CorridorEdge,
    CorridorExit,
    CorridorNode,
    CorridorPlace,
    CorridorPoi
} from '../contracts/austinCorridor.ts';
import { AUSTIN_CORRIDOR_FORMAT, AUSTIN_CORRIDOR_SCHEMA_VERSION } from '../contracts/austinCorridor.ts';
import { DataContractError, DataSourceError } from '../contracts/errors.ts';
import { parseDataManifest } from '../contracts/manifest.ts';
import type { DataFileEntry, DataManifest } from '../contracts/manifest.ts';

import { decompressGzip, fetchWithProgress, resolveSameOriginUrl, sha256Hex } from './http.ts';
import type { FetchLike } from './http.ts';
import type { SampleDatasetProgress } from './sampleDataset.ts';

export const AUSTIN_PACK_MANIFEST_PATH = 'data/v1/packs/tx/austin/manifest.json';

export interface LoadedAustinCorridorPack {
    manifest: DataManifest;
    file: DataFileEntry;
    pack: AustinCorridorPack;
    compressedBytes: number;
    uncompressedBytes: number;
    attributionText: string;
}

export interface LoadAustinCorridorOptions {
    baseUri: string;
    manifestPath?: string;
    fetchImpl?: FetchLike;
    onProgress?: (progress: SampleDatasetProgress) => void;
    signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateCorridorPack(value: unknown): AustinCorridorPack {
    if (!isRecord(value)) {
        throw new DataContractError('Austin corridor pack must be a JSON object');
    }
    if (value.format !== AUSTIN_CORRIDOR_FORMAT) {
        throw new DataContractError(`format must be "${AUSTIN_CORRIDOR_FORMAT}"`, '$.format');
    }
    if (value.schemaVersion !== AUSTIN_CORRIDOR_SCHEMA_VERSION) {
        throw new DataContractError(`schemaVersion must be ${AUSTIN_CORRIDOR_SCHEMA_VERSION}`, '$.schemaVersion');
    }
    if (!Array.isArray(value.nodes) || !Array.isArray(value.edges) || !Array.isArray(value.exits)) {
        throw new DataContractError('pack must contain nodes, edges and exits arrays');
    }
    if (!Array.isArray(value.pois) || !Array.isArray(value.places) || !Array.isArray(value.attribution)) {
        throw new DataContractError('pack must contain pois, places and attribution arrays');
    }
    if (!isRecord(value.anchor) || !isRecord(value.bounds) || !isRecord(value.source)) {
        throw new DataContractError('pack must contain anchor, bounds and source objects');
    }
    for (const [index, node] of (value.nodes as unknown[]).entries()) {
        if (
            !isRecord(node) ||
            typeof node.id !== 'number' ||
            typeof node.lon !== 'number' ||
            typeof node.lat !== 'number'
        ) {
            throw new DataContractError('invalid node', `$.nodes[${index}]`);
        }
    }
    for (const [index, edge] of (value.edges as unknown[]).entries()) {
        if (
            !isRecord(edge) ||
            typeof edge.id !== 'number' ||
            typeof edge.from !== 'number' ||
            typeof edge.to !== 'number' ||
            !Array.isArray(edge.shape) ||
            edge.shape.length < 2
        ) {
            throw new DataContractError('invalid edge', `$.edges[${index}]`);
        }
    }
    for (const [index, poi] of (value.pois as unknown[]).entries()) {
        if (
            !isRecord(poi) ||
            typeof poi.id !== 'number' ||
            typeof poi.name !== 'string' ||
            typeof poi.accessEdgeId !== 'number' ||
            typeof poi.lon !== 'number' ||
            typeof poi.lat !== 'number'
        ) {
            throw new DataContractError('invalid poi', `$.pois[${index}]`);
        }
    }
    for (const [index, exit] of (value.exits as unknown[]).entries()) {
        if (!isRecord(exit) || typeof exit.id !== 'string' || typeof exit.ref !== 'string') {
            throw new DataContractError('invalid exit', `$.exits[${index}]`);
        }
    }
    return value as unknown as AustinCorridorPack;
}

/** Loads the Austin corridor pack from the studio-controlled static host. */
export async function loadAustinCorridorPack(options: LoadAustinCorridorOptions): Promise<LoadedAustinCorridorPack> {
    const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
    const emit = (progress: SampleDatasetProgress): void => {
        options.onProgress?.(progress);
    };

    const manifestUrl = resolveSameOriginUrl(options.manifestPath ?? AUSTIN_PACK_MANIFEST_PATH, options.baseUri);
    emit({ phase: 'manifest', loadedBytes: 0, totalBytes: 0, fraction: 0, detail: 'Fetching Austin pack manifest' });

    const manifestBytes = await fetchWithProgress({
        url: manifestUrl,
        fetchImpl,
        signal: options.signal,
        onProgress: (loaded) => {
            emit({
                phase: 'manifest',
                loadedBytes: loaded,
                totalBytes: 0,
                fraction: 0,
                detail: `Fetching Austin pack manifest (${loaded} B)`
            });
        }
    });

    let rawManifest: unknown;
    try {
        rawManifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
    } catch (error) {
        throw new DataContractError(`Austin pack manifest is not valid JSON: ${String(error)}`);
    }
    const manifest = parseDataManifest(rawManifest);
    const file = manifest.files.find((candidate) => candidate.kind === 'austin-corridor');
    if (!file) {
        throw new DataSourceError('Austin pack manifest contains no file with kind "austin-corridor"');
    }
    if (file.schemaVersion !== manifest.payloadSchemaVersion) {
        throw new DataSourceError(
            `Schema mismatch: file "${file.id}" schema ${file.schemaVersion} != manifest payload schema ${manifest.payloadSchemaVersion}`
        );
    }

    const totalBytes = manifestBytes.byteLength + file.bytes;
    const baseLoaded = manifestBytes.byteLength;
    emit({
        phase: 'download',
        loadedBytes: baseLoaded,
        totalBytes,
        fraction: baseLoaded / totalBytes,
        detail: `Downloading ${file.id}`
    });

    const fileUrl = resolveSameOriginUrl(file.path, manifestUrl);
    const compressed = await fetchWithProgress({
        url: fileUrl,
        expectedBytes: file.bytes,
        fetchImpl,
        signal: options.signal,
        onProgress: (loaded) => {
            const loadedBytes = baseLoaded + loaded;
            emit({
                phase: 'download',
                loadedBytes,
                totalBytes,
                fraction: loadedBytes / totalBytes,
                detail: `Downloading ${file.id} (${(loaded / 1024).toFixed(1)} KB)`
            });
        }
    });

    emit({ phase: 'verify', loadedBytes: totalBytes, totalBytes, fraction: 1, detail: `Verifying ${file.id}` });
    const actualHash = await sha256Hex(compressed);
    if (actualHash !== file.sha256) {
        throw new DataSourceError(`SHA-256 mismatch for ${file.id}: expected ${file.sha256}, received ${actualHash}`);
    }
    const uncompressed = file.encoding === 'gzip' ? await decompressGzip(compressed) : compressed;
    if (uncompressed.byteLength !== file.uncompressedBytes) {
        throw new DataSourceError(
            `Uncompressed size mismatch for ${file.id}: expected ${file.uncompressedBytes}, received ${uncompressed.byteLength}`
        );
    }
    emit({ phase: 'decode', loadedBytes: totalBytes, totalBytes, fraction: 1, detail: `Decoding ${file.id}` });

    let parsed: unknown;
    try {
        parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(uncompressed));
    } catch (error) {
        throw new DataContractError(`Austin corridor pack is not valid JSON: ${String(error)}`);
    }
    const pack = validateCorridorPack(parsed);
    const attributionText = pack.attribution
        .map((entry) => entry.text ?? `${entry.layer} — ${entry.source} (${entry.license})`)
        .join(' | ');
    emit({
        phase: 'complete',
        loadedBytes: totalBytes,
        totalBytes,
        fraction: 1,
        detail: `Austin pack ready: ${pack.nodes.length} nodes, ${pack.edges.length} edges, ${pack.exits.length} exits, ${pack.pois.length} POIs`
    });

    return {
        manifest,
        file,
        pack,
        compressedBytes: compressed.byteLength,
        uncompressedBytes: uncompressed.byteLength,
        attributionText
    };
}

export type { CorridorEdge, CorridorExit, CorridorNode, CorridorPlace, CorridorPoi };
