import { DataSourceError } from '../contracts/errors.ts';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface FetchBytesOptions {
    url: string;
    expectedBytes?: number;
    onProgress?: (loadedBytes: number, totalBytes: number | null) => void;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
}

/** Resolves a relative data path against the app base and rejects cross-origin URLs. */
export function resolveSameOriginUrl(relativePath: string, baseUri: string): string {
    let base: URL;
    let resolved: URL;
    try {
        base = new URL(baseUri);
        resolved = new URL(relativePath, base);
    } catch (error) {
        throw new DataSourceError(`Invalid data URL "${relativePath}" against base "${baseUri}"`, { cause: error });
    }
    if (base.protocol !== 'http:' && base.protocol !== 'https:') {
        throw new DataSourceError(`Unsupported base protocol: ${base.protocol}`);
    }
    if (resolved.origin !== base.origin) {
        throw new DataSourceError(`Refusing cross-origin data request: ${resolved.href} (origin ${base.origin})`);
    }
    return resolved.href;
}

function concatenate(chunks: Uint8Array[]): Uint8Array {
    if (chunks.length === 1) {
        return chunks[0];
    }
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result;
}

/** Fetches bytes while reporting byte-weighted progress. Rejects mismatched declared sizes. */
export async function fetchWithProgress(options: FetchBytesOptions): Promise<Uint8Array> {
    const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
    let response: Response;
    try {
        response = await fetchImpl(options.url, { signal: options.signal });
    } catch (error) {
        throw new DataSourceError(`Network error fetching ${options.url}`, { cause: error });
    }
    if (!response.ok) {
        throw new DataSourceError(`HTTP ${response.status} fetching ${options.url}`);
    }
    const total = options.expectedBytes ?? null;
    if (!response.body) {
        const buffer = new Uint8Array(await response.arrayBuffer());
        if (options.expectedBytes !== undefined && buffer.byteLength !== options.expectedBytes) {
            throw new DataSourceError(
                `Size mismatch for ${options.url}: received ${buffer.byteLength} bytes, expected ${options.expectedBytes}`
            );
        }
        options.onProgress?.(buffer.byteLength, total);
        return buffer;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            if (value && value.byteLength > 0) {
                chunks.push(value);
                loaded += value.byteLength;
                options.onProgress?.(loaded, total);
            }
        }
    } catch (error) {
        await reader.cancel().catch(() => undefined);
        throw new DataSourceError(`Stream error fetching ${options.url}`, { cause: error });
    }
    if (options.expectedBytes !== undefined && loaded !== options.expectedBytes) {
        throw new DataSourceError(
            `Size mismatch for ${options.url}: received ${loaded} bytes, expected ${options.expectedBytes}`
        );
    }
    return concatenate(chunks);
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
        return bytes.buffer as ArrayBuffer;
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
        throw new DataSourceError('Web Crypto subtle.digest is unavailable');
    }
    const digest = await subtle.digest('SHA-256', toArrayBuffer(bytes));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function decompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
    if (typeof DecompressionStream === 'undefined') {
        throw new DataSourceError('DecompressionStream("gzip") is unavailable in this environment');
    }
    try {
        const source = new Blob([toArrayBuffer(bytes)]).stream();
        const decompressed = source.pipeThrough(new DecompressionStream('gzip'));
        const buffer = await new Response(decompressed).arrayBuffer();
        return new Uint8Array(buffer);
    } catch (error) {
        throw new DataSourceError('Failed to decompress gzip payload', { cause: error });
    }
}
