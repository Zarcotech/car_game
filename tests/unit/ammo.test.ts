import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

import { AMMO_PAYLOAD_VERSION, probeAmmoApi, resolveAmmoUrls } from '../../src/physics/ammo/ammoLoader.ts';
import type { AmmoModuleLike } from '../../src/physics/ammo/ammoLoader.ts';

const AMMO_DIR = fileURLToPath(new URL('../../public/ammo/', import.meta.url));
const EXPECTED_GLUE_SHA256 = '8481c5250507d3f2c0cecff7cc55a34727f52f96590a2304556a43ca4cf4e0b3';
const EXPECTED_WASM_SHA256 = 'de36b300b25d244a79ae56ef0e7fee5efe2a3281f346a134945eef0b2fbaa5d8';

function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

describe('self-hosted Ammo payload (ammojs-typed 1.1.0 / ammo.js wasm build)', () => {
    it('matches pinned hashes and resolves same-origin URLs', () => {
        const glue = new Uint8Array(readFileSync(resolve(AMMO_DIR, 'ammo.wasm.js')));
        const wasm = new Uint8Array(readFileSync(resolve(AMMO_DIR, 'ammo.wasm.wasm')));
        expect(sha256(glue)).toBe(EXPECTED_GLUE_SHA256);
        expect(sha256(wasm)).toBe(EXPECTED_WASM_SHA256);
        expect(glue.byteLength).toBe(453_324);
        expect(wasm.byteLength).toBe(750_028);
        expect(Array.from(wasm.subarray(0, 4))).toEqual([0x00, 0x61, 0x73, 0x6d]);
        const glueText = new TextDecoder().decode(glue);
        expect(glueText).toContain('btRaycastVehicle');
        expect(glueText).toContain('btDefaultVehicleRaycaster');
        expect(glueText).toContain('btScaledBvhTriangleMeshShape');
        expect(glueText).toContain('btVehicleTuning');
        expect(glueText).toMatch(/zlib licensed/);

        const urls = resolveAmmoUrls('http://localhost:4173/');
        expect(urls.glueUrl).toBe('http://localhost:4173/ammo/ammo.wasm.js');
        expect(urls.wasmUrl).toBe('http://localhost:4173/ammo/ammo.wasm.wasm');
        expect(AMMO_PAYLOAD_VERSION).toContain('ammojs-typed@1.1.0');
    });

    it('instantiates in Node and exposes the Bullet vehicle APIs required for M1', async () => {
        const glueText = readFileSync(resolve(AMMO_DIR, 'ammo.wasm.js'), 'utf8');
        const wasmBinary = readFileSync(resolve(AMMO_DIR, 'ammo.wasm.wasm'));
        const sandbox: Record<string, unknown> = {
            require: createRequire(import.meta.url),
            console,
            WebAssembly,
            process,
            Buffer,
            setTimeout,
            clearTimeout,
            __dirname: AMMO_DIR,
            __filename: resolve(AMMO_DIR, 'ammo.wasm.js')
        };
        sandbox.window = sandbox;
        sandbox.self = sandbox;
        sandbox.globalThis = sandbox;
        vm.createContext(sandbox);
        vm.runInContext(glueText, sandbox, { filename: 'ammo.wasm.js' });
        const factory = sandbox.Ammo as ((options: { wasmBinary: Uint8Array }) => Promise<unknown>) & AmmoModuleLike;
        expect(typeof factory).toBe('function');
        await factory({ wasmBinary });
        const ammo = sandbox.Ammo as AmmoModuleLike;
        const probe = probeAmmoApi(ammo, 'http://localhost/ammo/ammo.wasm.js', 'http://localhost/ammo/ammo.wasm.wasm');
        expect(probe.available).toBe(true);
        expect(probe.hasRaycastVehicle).toBe(true);
        expect(probe.hasVehicleRaycaster).toBe(true);
        expect(probe.hasVehicleTuning).toBe(true);
        expect(probe.hasScaledTriangleMesh).toBe(true);
        expect(probe.hasDynamicsWorld).toBe(true);

        const btVector3 = ammo.btVector3 as new (
            x: number,
            y: number,
            z: number
        ) => {
            x(): number;
            y(): number;
            z(): number;
        };
        const destroy = ammo.destroy as (object: unknown) => void;
        const vector = new btVector3(1, 2, 3);
        expect([vector.x(), vector.y(), vector.z()]).toEqual([1, 2, 3]);
        destroy(vector);
    });

    it('fails the probe when required APIs are missing', () => {
        expect(() => probeAmmoApi({}, 'g', 'w')).toThrow(/missing required Bullet/);
    });
});
