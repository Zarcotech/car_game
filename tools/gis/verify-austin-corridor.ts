import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import type { AustinCorridorPack } from '../../src/data/contracts/austinCorridor.ts';
import { parseDataManifest } from '../../src/data/contracts/manifest.ts';

import { AUSTIN_CORRIDOR_DATA_ROOT, buildAustinCorridor, validateAustinCorridorPack } from './build-austin-corridor.ts';

const output = buildAustinCorridor();

function readBytes(relativePath: string): Uint8Array {
    return new Uint8Array(readFileSync(resolve(AUSTIN_CORRIDOR_DATA_ROOT, relativePath)));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.byteLength !== b.byteLength) {
        return false;
    }
    for (let i = 0; i < a.byteLength; i++) {
        if (a[i] !== b[i]) {
            return false;
        }
    }
    return true;
}

const committedManifestText = new TextDecoder().decode(readBytes('manifest.json'));
if (committedManifestText !== output.manifestText) {
    console.error(
        'Committed manifest.json does not match deterministic rebuild. Run: node tools/gis/build-austin-corridor.ts'
    );
    process.exit(1);
}
const committedManifest = parseDataManifest(JSON.parse(committedManifestText));
if (committedManifest.datasetId !== output.manifest.datasetId) {
    console.error('Committed manifest datasetId mismatch');
    process.exit(1);
}
for (const file of output.files) {
    const committed = readBytes(file.path);
    if (!equalBytes(committed, file.bytes)) {
        console.error(
            `Committed ${file.path} does not match deterministic rebuild. Run: node tools/gis/build-austin-corridor.ts`
        );
        process.exit(1);
    }
    const entry = output.manifest.files.find((candidate) => candidate.path === file.path);
    if (!entry) {
        console.error(`Manifest is missing file entry for ${file.path}`);
        process.exit(1);
    }
    const raw = new Uint8Array(gunzipSync(committed));
    if (raw.byteLength !== entry.uncompressedBytes) {
        console.error(`Uncompressed size mismatch for ${file.path}`);
        process.exit(1);
    }
    const pack = JSON.parse(new TextDecoder().decode(raw)) as AustinCorridorPack;
    validateAustinCorridorPack(pack);
}
const s = output.summary;
console.log(
    `Verified ${output.manifest.datasetId} v${output.manifest.datasetVersion}: manifest + ${output.files.length} artifact(s) match deterministic rebuild; ` +
        `${s.nodeCount} nodes, ${s.edgeCount} edges, ${s.exitCount} exits (${s.reachableExitCount} reachable), ` +
        `${s.poiCount} POIs (${s.reachablePoiCount} reachable), ${s.placeCount} places; ` +
        `motorway ${s.motorwayKm} km, ${s.motorwayComponentCount} component`
);
