import { validateTile } from '../../geo/tiles.ts';
import type { TileKey } from '../../geo/types.ts';

import { DataContractError } from './errors.ts';

export const DATA_MANIFEST_FORMAT = 'ameridrive-data-manifest';
export const DATA_MANIFEST_VERSION = 1;

export interface DataCoordinateSystem {
    horizontal: string;
    storageEncoding: string;
    engineFrame: string;
    tileAddressing: string;
}

export interface DataAttribution {
    layer: string;
    source: string;
    license: string;
    licenseUrl?: string;
    text?: string;
}

export interface DataFileEntry {
    id: string;
    path: string;
    kind: string;
    bytes: number;
    uncompressedBytes: number;
    encoding: 'gzip' | 'identity';
    sha256: string;
    schemaVersion: number;
    tile?: TileKey;
}

export interface DataManifest {
    format: typeof DATA_MANIFEST_FORMAT;
    manifestVersion: typeof DATA_MANIFEST_VERSION;
    datasetId: string;
    datasetVersion: string;
    payloadSchemaVersion: number;
    sourceSnapshot: string;
    generatedBy: string;
    coordinateSystem: DataCoordinateSystem;
    verticalDatum: string;
    attribution: DataAttribution[];
    files: DataFileEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, path: string, allowEmpty = false): string {
    if (typeof value !== 'string' || (!allowEmpty && value.trim().length === 0)) {
        throw new DataContractError(allowEmpty ? 'must be a string' : 'must be a non-empty string', path);
    }
    return value;
}

function requireInt(value: unknown, path: string, min = 0): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
        throw new DataContractError(`must be an integer >= ${min}`, path);
    }
    return value;
}

function requireBoolean(value: unknown, path: string): boolean {
    if (typeof value !== 'boolean') {
        throw new DataContractError('must be a boolean', path);
    }
    return value;
}

function requireRelativePath(value: unknown, path: string): string {
    const text = requireString(value, path);
    if (text.startsWith('/') || text.startsWith('\\') || text.startsWith('//')) {
        throw new DataContractError('must be a relative path', path);
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) {
        throw new DataContractError('must not contain a URL scheme', path);
    }
    const segments = text.split(/[\\/]/);
    if (segments.some((segment) => segment === '..' || segment === '.' || segment === '')) {
        throw new DataContractError('must not contain empty, "." or ".." path segments', path);
    }
    return text;
}

function requireSha256(value: unknown, path: string): string {
    const text = requireString(value, path);
    if (!/^[0-9a-f]{64}$/.test(text)) {
        throw new DataContractError('must be 64 lowercase hexadecimal characters', path);
    }
    return text;
}

function parseAttribution(value: unknown, path: string): DataAttribution {
    if (!isRecord(value)) {
        throw new DataContractError('must be an object', path);
    }
    const result: DataAttribution = {
        layer: requireString(value.layer, `${path}.layer`),
        source: requireString(value.source, `${path}.source`),
        license: requireString(value.license, `${path}.license`)
    };
    if (value.licenseUrl !== undefined) {
        result.licenseUrl = requireString(value.licenseUrl, `${path}.licenseUrl`);
    }
    if (value.text !== undefined) {
        result.text = requireString(value.text, `${path}.text`, true);
    }
    return result;
}

function parseFile(value: unknown, path: string): DataFileEntry {
    if (!isRecord(value)) {
        throw new DataContractError('must be an object', path);
    }
    const encoding = requireString(value.encoding, `${path}.encoding`);
    if (encoding !== 'gzip' && encoding !== 'identity') {
        throw new DataContractError('must be "gzip" or "identity"', `${path}.encoding`);
    }
    const result: DataFileEntry = {
        id: requireString(value.id, `${path}.id`),
        path: requireRelativePath(value.path, `${path}.path`),
        kind: requireString(value.kind, `${path}.kind`),
        bytes: requireInt(value.bytes, `${path}.bytes`, 1),
        uncompressedBytes: requireInt(value.uncompressedBytes, `${path}.uncompressedBytes`, 1),
        encoding,
        sha256: requireSha256(value.sha256, `${path}.sha256`),
        schemaVersion: requireInt(value.schemaVersion, `${path}.schemaVersion`, 1)
    };
    if (value.tile !== undefined) {
        if (!isRecord(value.tile)) {
            throw new DataContractError('must be an object', `${path}.tile`);
        }
        const tile = {
            z: requireInt(value.tile.z, `${path}.tile.z`),
            x: requireInt(value.tile.x, `${path}.tile.x`),
            y: requireInt(value.tile.y, `${path}.tile.y`)
        };
        try {
            validateTile(tile);
        } catch (error) {
            throw new DataContractError(error instanceof Error ? error.message : 'invalid tile', `${path}.tile`);
        }
        result.tile = tile;
    }
    return result;
}

/** Validates and normalizes an AmeriDrive data manifest. Throws {@link DataContractError}. */
export function parseDataManifest(input: unknown): DataManifest {
    if (!isRecord(input)) {
        throw new DataContractError('manifest must be an object');
    }
    if (input.format !== DATA_MANIFEST_FORMAT) {
        throw new DataContractError(`format must be "${DATA_MANIFEST_FORMAT}"`, '$.format');
    }
    if (input.manifestVersion !== DATA_MANIFEST_VERSION) {
        throw new DataContractError(`manifestVersion must be ${DATA_MANIFEST_VERSION}`, '$.manifestVersion');
    }
    if (!isRecord(input.coordinateSystem)) {
        throw new DataContractError('must be an object', '$.coordinateSystem');
    }
    if (!Array.isArray(input.attribution) || input.attribution.length === 0) {
        throw new DataContractError('must be a non-empty array', '$.attribution');
    }
    if (!Array.isArray(input.files) || input.files.length === 0) {
        throw new DataContractError('must be a non-empty array', '$.files');
    }
    const files = input.files.map((file, index) => parseFile(file, `$.files[${index}]`));
    const ids = new Set<string>();
    for (const file of files) {
        if (ids.has(file.id)) {
            throw new DataContractError(`duplicate file id "${file.id}"`, '$.files');
        }
        ids.add(file.id);
    }
    return {
        format: DATA_MANIFEST_FORMAT,
        manifestVersion: DATA_MANIFEST_VERSION,
        datasetId: requireString(input.datasetId, '$.datasetId'),
        datasetVersion: requireString(input.datasetVersion, '$.datasetVersion'),
        payloadSchemaVersion: requireInt(input.payloadSchemaVersion, '$.payloadSchemaVersion', 1),
        sourceSnapshot: requireString(input.sourceSnapshot, '$.sourceSnapshot'),
        generatedBy: requireString(input.generatedBy, '$.generatedBy'),
        coordinateSystem: {
            horizontal: requireString(input.coordinateSystem.horizontal, '$.coordinateSystem.horizontal'),
            storageEncoding: requireString(
                input.coordinateSystem.storageEncoding,
                '$.coordinateSystem.storageEncoding'
            ),
            engineFrame: requireString(input.coordinateSystem.engineFrame, '$.coordinateSystem.engineFrame'),
            tileAddressing: requireString(input.coordinateSystem.tileAddressing, '$.coordinateSystem.tileAddressing')
        },
        verticalDatum: requireString(input.verticalDatum, '$.verticalDatum'),
        attribution: input.attribution.map((entry, index) => parseAttribution(entry, `$.attribution[${index}]`)),
        files
    };
}

/** Returns true when a manifest file entry declares a boolean-like flag in `extra`. */
export function hasFlag(extra: Record<string, unknown>, key: string): boolean {
    return key in extra && requireBoolean(extra[key], `$.${key}`);
}
