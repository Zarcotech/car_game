import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { DataContractError } from '../../src/data/contracts/errors.ts';
import {
    PoiAmenity,
    RoadFlag,
    SampleRoadClasses,
    decodeSampleGraph,
    encodeSampleGraph,
    summarizeSampleGraph,
    validateSampleGraph
} from '../../src/data/formats/sampleGraph.ts';
import type { SampleRoadGraph } from '../../src/data/formats/sampleGraph.ts';
import { resolveSameOriginUrl, sha256Hex, toArrayBuffer } from '../../src/data/sources/http.ts';
import type { FetchLike } from '../../src/data/sources/http.ts';
import { formatBytes, loadSampleDataset } from '../../src/data/sources/sampleDataset.ts';
import type { SampleDatasetProgress } from '../../src/data/sources/sampleDataset.ts';
import {
    SAMPLE_CHUNK_RELATIVE_PATH,
    SAMPLE_DATA_ROOT,
    buildAustinSample,
    buildAustinSampleFromSource,
    readAustinSampleSource
} from '../../tools/gis/austinSampleBuilder.ts';

function fsFetchFactory(tamper?: (path: string, bytes: Uint8Array) => Uint8Array): FetchLike {
    return async (url) => {
        const parsed = new URL(url);
        const prefix = '/data/v1/';
        if (!parsed.pathname.startsWith(prefix)) {
            return new Response('not found', { status: 404 });
        }
        const relative = parsed.pathname.slice(prefix.length);
        const absolute = resolve(SAMPLE_DATA_ROOT, relative);
        if (!existsSync(absolute)) {
            return new Response('not found', { status: 404 });
        }
        const original = new Uint8Array(readFileSync(absolute));
        const bytes = tamper ? tamper(relative, original) : original;
        const type = relative.endsWith('.json') ? 'application/json' : 'application/octet-stream';
        return new Response(toArrayBuffer(bytes), { status: 200, headers: { 'content-type': type } });
    };
}

describe('Austin sample offline preprocessing + runtime contract', () => {
    it('builds deterministic output from the pinned fixture', async () => {
        const first = buildAustinSample();
        const second = buildAustinSample();
        expect(first.manifestText).toBe(second.manifestText);
        expect(first.files[0].bytes.byteLength).toBe(second.files[0].bytes.byteLength);
        expect(Array.from(first.files[0].bytes)).toEqual(Array.from(second.files[0].bytes));
        expect(first.manifest.files[0].sha256).toBe(await sha256Hex(first.files[0].bytes));
        expect(first.graph.nodes).toHaveLength(7);
        expect(first.graph.edges).toHaveLength(12);
        expect(first.graph.pois).toHaveLength(1);
        expect(first.manifest.files[0].tile).toEqual({ z: 13, x: 1871, y: 3372 });
        expect(first.manifest.files[0].bytes).toBeLessThan(1024);
        expect(first.manifest.files[0].bytes).toBeGreaterThan(200);
    });

    it('matches the committed artifacts under public/data/v1 byte-for-byte', () => {
        const rebuilt = buildAustinSample();
        expect(readFileSync(resolve(SAMPLE_DATA_ROOT, 'manifest.json'), 'utf8')).toBe(rebuilt.manifestText);
        expect(readFileSync(resolve(SAMPLE_DATA_ROOT, 'ATTRIBUTION.txt'), 'utf8')).toBe(rebuilt.attributionText);
        const committedChunk = new Uint8Array(readFileSync(resolve(SAMPLE_DATA_ROOT, SAMPLE_CHUNK_RELATIVE_PATH)));
        expect(Array.from(committedChunk)).toEqual(Array.from(rebuilt.files[0].bytes));
    });

    it('round-trips the encoded graph through gzip and the ADR1 decoder', async () => {
        const output = buildAustinSample();
        const raw = new Uint8Array(gunzipSync(output.files[0].bytes));
        const graph = decodeSampleGraph(raw);
        expect(summarizeSampleGraph(graph)).toEqual({
            nodeCount: 7,
            edgeCount: 12,
            poiCount: 1,
            shapeCount: 24,
            motorwayEdgeCount: 8
        });
        const i35North = graph.edges.find((edge) => edge.id === 101);
        expect(i35North).toBeDefined();
        expect(i35North?.ref).toBe('I-35');
        expect(i35North?.reverseEdge).toBe(102);
        expect(i35North?.roadClass).toBe('motorway');
        expect(i35North?.flags).toBe(RoadFlag.Oneway | RoadFlag.Divided);
        expect(i35North?.lengthCm).toBeGreaterThan(10_000_00);
        const poi = graph.pois[0];
        expect(poi.kind).toBe('fuel');
        expect(poi.accessEdgeId).toBe(111);
        expect(poi.amenities & PoiAmenity.Fuel).toBeTruthy();
        expect(poi.amenities & PoiAmenity.Diesel).toBeTruthy();
        expect(poi.amenities & PoiAmenity.Restrooms).toBeTruthy();
    });

    it('rejects invalid graphs at validation and decode time', () => {
        const output = buildAustinSample();
        const decoded = decodeSampleGraph(new Uint8Array(gunzipSync(output.files[0].bytes)));

        const missingReverse: SampleRoadGraph = {
            ...decoded,
            edges: decoded.edges.map((edge) => (edge.id === 101 ? { ...edge, reverseEdge: 999 } : edge))
        };
        expect(() => validateSampleGraph(missingReverse)).toThrow(DataContractError);

        const badPoi: SampleRoadGraph = {
            ...decoded,
            pois: decoded.pois.map((poi) => ({ ...poi, edgeOffsetCm: 99_999_999 }))
        };
        expect(() => validateSampleGraph(badPoi)).toThrow(/offset/);

        const badClass = decoded.edges.map((edge) => ({ ...edge })) as unknown as Record<string, unknown>[];
        badClass[0].roadClass = 'hoverway';
        expect(() =>
            validateSampleGraph({ ...decoded, edges: badClass as unknown as SampleRoadGraph['edges'] })
        ).toThrow(/road class/);

        const encoded = encodeSampleGraph(decoded);
        expect(() => decodeSampleGraph(encoded.subarray(0, encoded.byteLength - 8))).toThrow(DataContractError);
        expect(SampleRoadClasses).toContain('motorway');
    });

    it('rejects malformed source fixture input', () => {
        const fixture = readAustinSampleSource() as Record<string, unknown>;
        const nodes = (fixture.nodes as Record<string, unknown>[]).map((node) => ({ ...node }));
        nodes[0].lon = 400;
        expect(() => buildAustinSampleFromSource({ ...fixture, nodes })).toThrow(DataContractError);
        expect(() => buildAustinSampleFromSource({ ...fixture, attribution: [] })).toThrow(DataContractError);
    });

    it('runs the complete offline-to-browser consumer with byte-weighted progress', async () => {
        const events: SampleDatasetProgress[] = [];
        const loaded = await loadSampleDataset({
            baseUri: 'http://localhost:4173/',
            fetchImpl: fsFetchFactory(),
            onProgress: (progress) => events.push(progress)
        });

        expect(loaded.manifest.datasetId).toBe('austin-sample');
        expect(loaded.file.id).toBe('austin-sample-graph');
        expect(loaded.stats).toEqual({
            nodeCount: 7,
            edgeCount: 12,
            poiCount: 1,
            shapeCount: 24,
            motorwayEdgeCount: 8
        });
        expect(loaded.compressedBytes).toBe(loaded.file.bytes);
        expect(loaded.uncompressedBytes).toBe(loaded.file.uncompressedBytes);
        expect(loaded.attributionText).toContain('Synthetic Austin sample');
        expect(loaded.attributionText).toContain('OpenStreetMap');

        const phases = new Set(events.map((event) => event.phase));
        expect(phases.has('manifest')).toBe(true);
        expect(phases.has('download')).toBe(true);
        expect(phases.has('verify')).toBe(true);
        expect(phases.has('decode')).toBe(true);
        expect(phases.has('complete')).toBe(true);
        const last = events[events.length - 1];
        expect(last.phase).toBe('complete');
        expect(last.fraction).toBe(1);
        expect(last.loadedBytes).toBe(last.totalBytes);
        expect(last.totalBytes).toBeGreaterThan(loaded.file.bytes);
        expect(events.length).toBeGreaterThan(5);
    });

    it('rejects tampered, truncated and cross-origin payloads', async () => {
        await expect(
            loadSampleDataset({
                baseUri: 'http://localhost:4173/',
                fetchImpl: fsFetchFactory((path, bytes) => {
                    if (path.endsWith('.gz')) {
                        const tampered = bytes.slice();
                        tampered[Math.floor(tampered.length / 2)] ^= 0xff;
                        return tampered;
                    }
                    return bytes;
                })
            })
        ).rejects.toThrow(/SHA-256 mismatch/);

        await expect(
            loadSampleDataset({
                baseUri: 'http://localhost:4173/',
                fetchImpl: fsFetchFactory((path, bytes) =>
                    path.endsWith('.gz') ? bytes.subarray(0, bytes.length - 10) : bytes
                )
            })
        ).rejects.toThrow(/Size mismatch/);

        await expect(
            loadSampleDataset({
                baseUri: 'http://localhost:4173/',
                manifestPath: 'https://evil.example/data/v1/manifest.json',
                fetchImpl: fsFetchFactory()
            })
        ).rejects.toThrow(/cross-origin/i);

        expect(() => resolveSameOriginUrl('https://evil.example/x', 'http://localhost:4173/')).toThrow(/cross-origin/i);
        expect(() => resolveSameOriginUrl('../x', 'http://localhost:4173/sub/')).not.toThrow();
    });

    it('formats byte counts for progress UI', () => {
        expect(formatBytes(0)).toBe('0 B');
        expect(formatBytes(516)).toBe('516 B');
        expect(formatBytes(2048)).toBe('2.0 KB');
        expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');
    });
});
