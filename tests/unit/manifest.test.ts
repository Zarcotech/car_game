import { describe, expect, it } from 'vitest';

import { DataContractError } from '../../src/data/contracts/errors.ts';
import { parseDataManifest } from '../../src/data/contracts/manifest.ts';

function validManifest(): Record<string, unknown> {
    return {
        format: 'ameridrive-data-manifest',
        manifestVersion: 1,
        datasetId: 'austin-sample',
        datasetVersion: '1.0.0',
        payloadSchemaVersion: 1,
        sourceSnapshot: '2026-12-17',
        generatedBy: 'tools/gis/build-sample.ts',
        coordinateSystem: {
            horizontal: 'WGS84',
            storageEncoding: 'int32 1e-7 deg',
            engineFrame: 'local ENU, right-handed, +X east, +Y up, +Z south',
            tileAddressing: 'Web Mercator XYZ'
        },
        verticalDatum: 'orthometric',
        attribution: [{ layer: 'test', source: 'fixture', license: 'project-owned' }],
        files: [
            {
                id: 'sample',
                path: 'packs/tx/austin-sample/sample-graph.adrg.gz',
                kind: 'sample-graph',
                bytes: 516,
                uncompressedBytes: 1136,
                encoding: 'gzip',
                sha256: 'a'.repeat(64),
                schemaVersion: 1,
                tile: { z: 13, x: 1871, y: 3372 }
            }
        ]
    };
}

describe('data manifest contract', () => {
    it('accepts a valid manifest and preserves fields', () => {
        const parsed = parseDataManifest(validManifest());
        expect(parsed.datasetId).toBe('austin-sample');
        expect(parsed.files[0].tile).toEqual({ z: 13, x: 1871, y: 3372 });
        expect(parsed.attribution[0].license).toBe('project-owned');
    });

    it.each([
        ['format', (m: Record<string, unknown>) => (m.format = 'wrong')],
        ['manifestVersion', (m: Record<string, unknown>) => (m.manifestVersion = 2)],
        ['empty files', (m: Record<string, unknown>) => (m.files = [])],
        ['empty attribution', (m: Record<string, unknown>) => (m.attribution = [])],
        ['absolute path', (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].path = '/data/x')],
        [
            'parent traversal',
            (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].path = 'packs/../x')
        ],
        [
            'url scheme',
            (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].path = 'https://evil.example/x')
        ],
        [
            'uppercase sha',
            (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].sha256 = 'A'.repeat(64))
        ],
        ['short sha', (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].sha256 = 'abc')],
        ['bad encoding', (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].encoding = 'br')],
        ['zero bytes', (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].bytes = 0)],
        [
            'bad tile',
            (m: Record<string, unknown>) => ((m.files as Record<string, unknown>[])[0].tile = { z: 13, x: 9000, y: 0 })
        ]
    ])('rejects invalid manifest: %s', (_label, mutate) => {
        const manifest = validManifest();
        mutate(manifest);
        expect(() => parseDataManifest(manifest)).toThrow(DataContractError);
    });

    it('rejects duplicate file ids and non-object input', () => {
        const manifest = validManifest();
        const files = manifest.files as Record<string, unknown>[];
        files.push({ ...files[0] });
        expect(() => parseDataManifest(manifest)).toThrow(/duplicate file id/);
        expect(() => parseDataManifest(null)).toThrow(DataContractError);
        expect(() => parseDataManifest([])).toThrow(DataContractError);
    });
});
