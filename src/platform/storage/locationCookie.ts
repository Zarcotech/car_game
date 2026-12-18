/** Persists the vehicle's last track location in a first-party cookie. */

export const LOCATION_COOKIE_NAME = 'ameridrive_location';
export const LOCATION_COOKIE_VERSION = 1;
export const LOCATION_COOKIE_MAX_AGE_S = 60 * 60 * 24 * 365;

export interface SavedLocation {
    x: number;
    y: number;
    z: number;
    headingDeg: number;
}

export interface CookieDocument {
    cookie: string;
}

export interface LocationBounds {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    minY: number;
    maxY: number;
}

/** Default bounds for the M1 test track; Austin mode supplies its own corridor bounds. */
export const DEFAULT_LOCATION_BOUNDS: Readonly<LocationBounds> = Object.freeze({
    minX: -8.8,
    maxX: 8.8,
    minZ: -258,
    maxZ: 318,
    minY: 0.1,
    maxY: 6
});

/** Austin corridor bounds (world metres relative to downtown anchor; +Z south). */
export const AUSTIN_LOCATION_BOUNDS: Readonly<LocationBounds> = Object.freeze({
    minX: -15000,
    maxX: 15000,
    minZ: -30000,
    maxZ: 25000,
    minY: 0.1,
    maxY: 80
});

function finite(value: number): boolean {
    return Number.isFinite(value);
}

/** Validates that a saved pose lies inside the M1 test-track bounds. */
export function isUsableLocation(
    location: SavedLocation,
    bounds: Readonly<LocationBounds> = DEFAULT_LOCATION_BOUNDS
): boolean {
    return (
        finite(location.x) &&
        finite(location.y) &&
        finite(location.z) &&
        finite(location.headingDeg) &&
        location.x >= bounds.minX &&
        location.x <= bounds.maxX &&
        location.z >= bounds.minZ &&
        location.z <= bounds.maxZ &&
        location.y >= bounds.minY &&
        location.y <= bounds.maxY
    );
}

export function serializeLocation(location: SavedLocation): string {
    return `v=${LOCATION_COOKIE_VERSION}&x=${location.x.toFixed(3)}&y=${location.y.toFixed(3)}&z=${location.z.toFixed(3)}&h=${location.headingDeg.toFixed(2)}`;
}

export function parseLocationCookie(
    raw: string,
    bounds: Readonly<LocationBounds> = DEFAULT_LOCATION_BOUNDS
): SavedLocation | null {
    if (!raw) {
        return null;
    }
    const entries = new Map<string, string>();
    for (const part of raw.split('&')) {
        const eq = part.indexOf('=');
        if (eq <= 0) {
            continue;
        }
        entries.set(part.slice(0, eq), part.slice(eq + 1));
    }
    if (entries.get('v') !== String(LOCATION_COOKIE_VERSION)) {
        return null;
    }
    const location: SavedLocation = {
        x: Number(entries.get('x')),
        y: Number(entries.get('y')),
        z: Number(entries.get('z')),
        headingDeg: Number(entries.get('h'))
    };
    return isUsableLocation(location, bounds) ? location : null;
}

function defaultDocument(): CookieDocument | null {
    return typeof document !== 'undefined' ? (document as unknown as CookieDocument) : null;
}

export class LocationCookie {
    private readonly name: string;
    private readonly doc: CookieDocument | null;
    private readonly bounds: Readonly<LocationBounds>;

    constructor(
        name = LOCATION_COOKIE_NAME,
        doc: CookieDocument | null = defaultDocument(),
        bounds: Readonly<LocationBounds> = DEFAULT_LOCATION_BOUNDS
    ) {
        this.name = name;
        this.doc = doc;
        this.bounds = bounds;
    }

    load(): SavedLocation | null {
        if (!this.doc) {
            return null;
        }
        for (const part of this.doc.cookie.split(';')) {
            const trimmed = part.trim();
            const prefix = `${this.name}=`;
            if (!trimmed.startsWith(prefix)) {
                continue;
            }
            try {
                return parseLocationCookie(decodeURIComponent(trimmed.slice(prefix.length)), this.bounds);
            } catch {
                return null;
            }
        }
        return null;
    }

    save(location: SavedLocation): boolean {
        if (!this.doc || !isUsableLocation(location, this.bounds)) {
            return false;
        }
        const value = encodeURIComponent(serializeLocation(location));
        this.doc.cookie = `${this.name}=${value}; Max-Age=${LOCATION_COOKIE_MAX_AGE_S}; Path=/; SameSite=Lax`;
        return true;
    }

    clear(): void {
        if (!this.doc) {
            return;
        }
        this.doc.cookie = `${this.name}=; Max-Age=0; Path=/; SameSite=Lax`;
    }
}
