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

const TRACK_X_LIMIT_M = 8.8;
const TRACK_Z_MIN_M = -258;
const TRACK_Z_MAX_M = 318;
const TRACK_Y_MIN_M = 0.1;
const TRACK_Y_MAX_M = 6;

function finite(value: number): boolean {
    return Number.isFinite(value);
}

/** Validates that a saved pose lies inside the M1 test-track bounds. */
export function isUsableLocation(location: SavedLocation): boolean {
    return (
        finite(location.x) &&
        finite(location.y) &&
        finite(location.z) &&
        finite(location.headingDeg) &&
        Math.abs(location.x) <= TRACK_X_LIMIT_M &&
        location.z >= TRACK_Z_MIN_M &&
        location.z <= TRACK_Z_MAX_M &&
        location.y >= TRACK_Y_MIN_M &&
        location.y <= TRACK_Y_MAX_M
    );
}

export function serializeLocation(location: SavedLocation): string {
    return `v=${LOCATION_COOKIE_VERSION}&x=${location.x.toFixed(3)}&y=${location.y.toFixed(3)}&z=${location.z.toFixed(3)}&h=${location.headingDeg.toFixed(2)}`;
}

export function parseLocationCookie(raw: string): SavedLocation | null {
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
    return isUsableLocation(location) ? location : null;
}

function defaultDocument(): CookieDocument | null {
    return typeof document !== 'undefined' ? (document as unknown as CookieDocument) : null;
}

export class LocationCookie {
    private readonly name: string;
    private readonly doc: CookieDocument | null;

    constructor(name = LOCATION_COOKIE_NAME, doc: CookieDocument | null = defaultDocument()) {
        this.name = name;
        this.doc = doc;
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
                return parseLocationCookie(decodeURIComponent(trimmed.slice(prefix.length)));
            } catch {
                return null;
            }
        }
        return null;
    }

    save(location: SavedLocation): boolean {
        if (!this.doc || !isUsableLocation(location)) {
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
