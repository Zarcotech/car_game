import { describe, expect, it } from 'vitest';

import {
    ADR1_HEADER_BYTES,
    ADR1_SECTION_ENTRY_BYTES,
    ChunkSectionType,
    decodeChunk,
    encodeChunk,
    getChunkSection
} from '../../src/data/contracts/chunk.ts';
import { DataContractError } from '../../src/data/contracts/errors.ts';

function sampleSections(): Parameters<typeof encodeChunk>[0] {
    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    return {
        payloadSchemaVersion: 1,
        sections: [
            { type: ChunkSectionType.Strings, count: 1, data: new TextEncoder().encode('hello') },
            { type: ChunkSectionType.Nodes, count: 1, data: payload }
        ]
    };
}

describe('ADR1 binary chunk container', () => {
    it('encodes deterministically and decodes sections with bounds validation', () => {
        const first = encodeChunk(sampleSections());
        const second = encodeChunk(sampleSections());
        expect(Array.from(second)).toEqual(Array.from(first));
        expect(first.byteLength % 4).toBe(0);
        expect(new TextDecoder().decode(first.subarray(0, 4))).toBe('ADR1');

        const decoded = decodeChunk(first);
        expect(decoded.version).toBe(1);
        expect(decoded.payloadSchemaVersion).toBe(1);
        expect(decoded.sections).toHaveLength(2);
        expect(decoded.sections[0].offset).toBeGreaterThanOrEqual(ADR1_HEADER_BYTES + 2 * ADR1_SECTION_ENTRY_BYTES);
        expect(decoded.sections[0].offset % 4).toBe(0);
        expect(new TextDecoder().decode(getChunkSection(decoded, ChunkSectionType.Strings).data)).toBe('hello');
        expect(Array.from(getChunkSection(decoded, ChunkSectionType.Nodes).data)).toEqual([1, 2, 3, 4, 5]);
        expect(() => getChunkSection(decoded, ChunkSectionType.Pois)).toThrow(DataContractError);
    });

    it('rejects truncated, mistyped, misaligned and length-mismatched chunks', () => {
        const bytes = encodeChunk(sampleSections());
        expect(() => decodeChunk(bytes.subarray(0, 10))).toThrow(DataContractError);

        const badMagic = bytes.slice();
        badMagic[0] = 0;
        expect(() => decodeChunk(badMagic)).toThrow(/magic/);

        const badVersion = bytes.slice();
        new DataView(badVersion.buffer).setUint16(4, 99, true);
        expect(() => decodeChunk(badVersion)).toThrow(/version/);

        const badLength = bytes.slice();
        new DataView(badLength.buffer).setUint32(12, bytes.byteLength + 4, true);
        expect(() => decodeChunk(badLength)).toThrow(/totalLength/);

        const badOffset = bytes.slice().subarray(0, bytes.byteLength);
        new DataView(badOffset.buffer).setUint32(ADR1_HEADER_BYTES + 4, 3, true);
        expect(() => decodeChunk(badOffset)).toThrow(/aligned/);

        const truncated = bytes.slice(0, bytes.byteLength - 2);
        expect(() => decodeChunk(truncated)).toThrow(DataContractError);
    });

    it('rejects empty chunks and invalid section metadata', () => {
        expect(() => encodeChunk({ payloadSchemaVersion: 1, sections: [] })).toThrow(DataContractError);
        expect(() =>
            encodeChunk({
                payloadSchemaVersion: 0,
                sections: [{ type: 1, count: 1, data: new Uint8Array(4) }]
            })
        ).toThrow(DataContractError);
        expect(() =>
            encodeChunk({
                payloadSchemaVersion: 1,
                sections: [{ type: 0, count: 1, data: new Uint8Array(4) }]
            })
        ).toThrow(DataContractError);
    });
});
