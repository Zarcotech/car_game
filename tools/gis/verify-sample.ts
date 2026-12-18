import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { SAMPLE_DATA_ROOT, buildAustinSample } from './austinSampleBuilder.ts';

const output = buildAustinSample();

function readBytes(relativePath: string): Uint8Array {
    return new Uint8Array(readFileSync(resolve(SAMPLE_DATA_ROOT, relativePath)));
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

const committedManifest = new TextDecoder().decode(readBytes('manifest.json'));
if (committedManifest !== output.manifestText) {
    console.error('Committed manifest.json does not match deterministic rebuild. Run: npm run data:build');
    process.exit(1);
}
for (const file of output.files) {
    if (!equalBytes(readBytes(file.path), file.bytes)) {
        console.error(`Committed ${file.path} does not match deterministic rebuild. Run: npm run data:build`);
        process.exit(1);
    }
}
console.log(
    `Verified ${output.manifest.datasetId}: manifest + ${output.files.length} artifact(s) match deterministic rebuild`
);
