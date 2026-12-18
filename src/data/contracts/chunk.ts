import { DataContractError } from './errors.ts';

/** Sectioned binary container used by GIS artifacts (magic "ADR1"). */
export const ADR1_MAGIC = 'ADR1';
export const ADR1_VERSION = 1;
export const ADR1_HEADER_BYTES = 16;
export const ADR1_SECTION_ENTRY_BYTES = 16;

export const ChunkSectionType = {
    Strings: 1,
    Nodes: 2,
    Edges: 3,
    Pois: 4,
    Shape: 5
} as const;

export type ChunkSectionTypeValue = (typeof ChunkSectionType)[keyof typeof ChunkSectionType];

export interface ChunkSectionInput {
    type: number;
    flags?: number;
    count: number;
    data: Uint8Array;
}

export interface ChunkSection {
    type: number;
    flags: number;
    offset: number;
    length: number;
    count: number;
    data: Uint8Array;
}

export interface DecodedChunk {
    version: number;
    flags: number;
    payloadSchemaVersion: number;
    totalLength: number;
    sections: ChunkSection[];
}

export interface EncodeChunkInput {
    payloadSchemaVersion: number;
    flags?: number;
    sections: ChunkSectionInput[];
}

function align4(value: number): number {
    return (value + 3) & ~3;
}

function writeU16(view: DataView, offset: number, value: number): void {
    view.setUint16(offset, value, true);
}

function writeU32(view: DataView, offset: number, value: number): void {
    view.setUint32(offset, value, true);
}

/** Encodes sections into the canonical ADR1 container. Output is deterministic for identical input. */
export function encodeChunk(input: EncodeChunkInput): Uint8Array {
    if (input.sections.length === 0) {
        throw new DataContractError('chunk must contain at least one section', 'sections');
    }
    if (input.sections.length > 0xffff) {
        throw new DataContractError('too many sections', 'sections');
    }
    const flags = input.flags ?? 0;
    if (
        !Number.isInteger(input.payloadSchemaVersion) ||
        input.payloadSchemaVersion < 1 ||
        input.payloadSchemaVersion > 0xffff
    ) {
        throw new DataContractError('payloadSchemaVersion must be an integer in [1, 65535]', 'payloadSchemaVersion');
    }
    if (!Number.isInteger(flags) || flags < 0 || flags > 0xffff) {
        throw new DataContractError('flags must be an integer in [0, 65535]', 'flags');
    }
    const tableEnd = ADR1_HEADER_BYTES + input.sections.length * ADR1_SECTION_ENTRY_BYTES;
    let offset = align4(tableEnd);
    const offsets: number[] = [];
    for (const [index, section] of input.sections.entries()) {
        if (!Number.isInteger(section.type) || section.type < 1 || section.type > 0xffff) {
            throw new DataContractError('section type must be an integer in [1, 65535]', `sections[${index}].type`);
        }
        if (!Number.isInteger(section.count) || section.count < 0 || section.count > 0xffffffff) {
            throw new DataContractError('section count must be a uint32', `sections[${index}].count`);
        }
        offsets.push(offset);
        offset = align4(offset + section.data.byteLength);
    }
    const totalLength = offset;
    if (totalLength > 0xffffffff) {
        throw new DataContractError('chunk exceeds uint32 length', 'sections');
    }
    const bytes = new Uint8Array(totalLength);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < 4; i++) {
        bytes[i] = ADR1_MAGIC.charCodeAt(i);
    }
    writeU16(view, 4, ADR1_VERSION);
    writeU16(view, 6, flags);
    writeU16(view, 8, input.sections.length);
    writeU16(view, 10, input.payloadSchemaVersion);
    writeU32(view, 12, totalLength);
    for (const [index, section] of input.sections.entries()) {
        const entryOffset = ADR1_HEADER_BYTES + index * ADR1_SECTION_ENTRY_BYTES;
        writeU16(view, entryOffset, section.type);
        writeU16(view, entryOffset + 2, section.flags ?? 0);
        writeU32(view, entryOffset + 4, offsets[index]);
        writeU32(view, entryOffset + 8, section.data.byteLength);
        writeU32(view, entryOffset + 12, section.count);
        bytes.set(section.data, offsets[index]);
    }
    return bytes;
}

/** Decodes and validates an ADR1 container without copying section payloads. */
export function decodeChunk(bytes: Uint8Array): DecodedChunk {
    if (bytes.byteLength < ADR1_HEADER_BYTES) {
        throw new DataContractError(`chunk is shorter than the ${ADR1_HEADER_BYTES}-byte header`);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < 4; i++) {
        if (bytes[i] !== ADR1_MAGIC.charCodeAt(i)) {
            throw new DataContractError('invalid ADR1 magic (expected "ADR1")');
        }
    }
    const version = view.getUint16(4, true);
    if (version !== ADR1_VERSION) {
        throw new DataContractError(`unsupported chunk container version ${version}`);
    }
    const flags = view.getUint16(6, true);
    const sectionCount = view.getUint16(8, true);
    const payloadSchemaVersion = view.getUint16(10, true);
    const totalLength = view.getUint32(12, true);
    if (totalLength !== bytes.byteLength) {
        throw new DataContractError(
            `chunk length ${bytes.byteLength} does not match header totalLength ${totalLength}`
        );
    }
    const sectionsEnd = ADR1_HEADER_BYTES + sectionCount * ADR1_SECTION_ENTRY_BYTES;
    if (sectionsEnd > bytes.byteLength) {
        throw new DataContractError('section table extends past end of chunk');
    }
    const sections: ChunkSection[] = [];
    for (let index = 0; index < sectionCount; index++) {
        const entryOffset = ADR1_HEADER_BYTES + index * ADR1_SECTION_ENTRY_BYTES;
        const type = view.getUint16(entryOffset, true);
        const sectionFlags = view.getUint16(entryOffset + 2, true);
        const offset = view.getUint32(entryOffset + 4, true);
        const length = view.getUint32(entryOffset + 8, true);
        const count = view.getUint32(entryOffset + 12, true);
        if (offset % 4 !== 0) {
            throw new DataContractError(`section ${index} offset ${offset} is not 4-byte aligned`);
        }
        if (offset < sectionsEnd || offset + length > bytes.byteLength) {
            throw new DataContractError(`section ${index} range [${offset}, ${offset + length}) is out of bounds`);
        }
        sections.push({
            type,
            flags: sectionFlags,
            offset,
            length,
            count,
            data: bytes.subarray(offset, offset + length)
        });
    }
    return { version, flags, payloadSchemaVersion, totalLength, sections };
}

export function getChunkSection(chunk: DecodedChunk, type: number): ChunkSection {
    const section = chunk.sections.find((candidate) => candidate.type === type);
    if (!section) {
        throw new DataContractError(`missing required chunk section type ${type}`);
    }
    return section;
}
