import { DataContractError, DataSourceError } from '../contracts/errors.ts';
import { parseDataManifest } from '../contracts/manifest.ts';
import type { DataFileEntry, DataManifest } from '../contracts/manifest.ts';
import { decodeSampleGraph, summarizeSampleGraph } from '../formats/sampleGraph.ts';
import type { SampleGraphStats, SampleRoadGraph } from '../formats/sampleGraph.ts';

import { decompressGzip, fetchWithProgress, resolveSameOriginUrl, sha256Hex } from './http.ts';
import type { FetchLike } from './http.ts';

export const SAMPLE_MANIFEST_PATH = 'data/v1/manifest.json';

export type SampleProgressPhase = 'manifest' | 'download' | 'verify' | 'decode' | 'complete';

export interface SampleDatasetProgress {
    phase: SampleProgressPhase;
    loadedBytes: number;
    totalBytes: number;
    fraction: number;
    detail: string;
}

export interface LoadedSampleDataset {
    manifest: DataManifest;
    file: DataFileEntry;
    graph: SampleRoadGraph;
    stats: SampleGraphStats;
    compressedBytes: number;
    uncompressedBytes: number;
    attributionText: string;
}

export interface LoadSampleDatasetOptions {
    /** App base URI (document.baseURI), used for same-origin relative resolution. */
    baseUri: string;
    manifestPath?: string;
    fetchImpl?: FetchLike;
    onProgress?: (progress: SampleDatasetProgress) => void;
    signal?: AbortSignal;
}

/**
 * M0 offline-to-browser pipeline consumer: fetches the manifest and the small
 * Austin sample chunk from our own origin, validates sizes and SHA-256,
 * decompresses, decodes and validates the graph. Progress is byte-weighted.
 */
export async function loadSampleDataset(options: LoadSampleDatasetOptions): Promise<LoadedSampleDataset> {
    const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
    const emit = (progress: SampleDatasetProgress): void => {
        options.onProgress?.(progress);
    };

    const manifestUrl = resolveSameOriginUrl(options.manifestPath ?? SAMPLE_MANIFEST_PATH, options.baseUri);
    emit({ phase: 'manifest', loadedBytes: 0, totalBytes: 0, fraction: 0, detail: 'Fetching dataset manifest' });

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
                detail: `Fetching dataset manifest (${formatBytes(loaded)})`
            });
        }
    });

    let rawManifest: unknown;
    try {
        rawManifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
    } catch (error) {
        throw new DataContractError(`Manifest at ${manifestUrl} is not valid UTF-8 JSON: ${String(error)}`);
    }
    const manifest = parseDataManifest(rawManifest);
    const file = manifest.files.find((candidate) => candidate.kind === 'sample-graph');
    if (!file) {
        throw new DataSourceError('Manifest contains no file with kind "sample-graph"');
    }
    if (file.schemaVersion !== manifest.payloadSchemaVersion) {
        throw new DataSourceError(
            `Schema mismatch: file "${file.id}" schema ${file.schemaVersion} != manifest payload schema ${manifest.payloadSchemaVersion}`
        );
    }

    const payloadTotal = manifest.files.reduce((sum, entry) => sum + entry.bytes, 0);
    const totalBytes = manifestBytes.byteLength + payloadTotal;
    const baseLoaded = manifestBytes.byteLength;
    emit({
        phase: 'download',
        loadedBytes: baseLoaded,
        totalBytes,
        fraction: totalBytes === 0 ? 0 : baseLoaded / totalBytes,
        detail: `Manifest validated (${manifest.datasetId} v${manifest.datasetVersion}); downloading ${file.id}`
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
                fraction: totalBytes === 0 ? 0 : loadedBytes / totalBytes,
                detail: `Downloading ${file.id} (${formatBytes(loaded)} / ${formatBytes(file.bytes)})`
            });
        }
    });
    emit({
        phase: 'verify',
        loadedBytes: totalBytes,
        totalBytes,
        fraction: 1,
        detail: `Verifying SHA-256 for ${file.id}`
    });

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

    emit({
        phase: 'decode',
        loadedBytes: totalBytes,
        totalBytes,
        fraction: 1,
        detail: `Decoding ${file.id} (${formatBytes(uncompressed.byteLength)} decoded)`
    });

    const graph = decodeSampleGraph(uncompressed);
    const stats = summarizeSampleGraph(graph);
    const attributionText = manifest.attribution
        .map((entry) => entry.text ?? `${entry.layer} — ${entry.source} (${entry.license})`)
        .join(' | ');

    emit({
        phase: 'complete',
        loadedBytes: totalBytes,
        totalBytes,
        fraction: 1,
        detail: `Ready: ${stats.nodeCount} nodes, ${stats.edgeCount} edges, ${stats.poiCount} POIs`
    });

    return {
        manifest,
        file,
        graph,
        stats,
        compressedBytes: compressed.byteLength,
        uncompressedBytes: uncompressed.byteLength,
        attributionText
    };
}

export function formatBytes(bytes: number): string {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
