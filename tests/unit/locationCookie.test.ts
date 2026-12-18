import { describe, expect, it } from 'vitest';

import { AUSTIN_ANCHOR, formatAustinCoords, worldToAustinGeo } from '../../src/geo/austinAnchor.ts';
import {
    LOCATION_COOKIE_MAX_AGE_S,
    LOCATION_COOKIE_NAME,
    LocationCookie,
    isUsableLocation,
    parseLocationCookie,
    serializeLocation
} from '../../src/platform/storage/locationCookie.ts';
import type { CookieDocument, SavedLocation } from '../../src/platform/storage/locationCookie.ts';

class FakeDocument implements CookieDocument {
    private readonly jar = new Map<string, string>();
    lastWrite = '';

    get cookie(): string {
        return Array.from(this.jar.entries())
            .map(([name, value]) => `${name}=${value}`)
            .join('; ');
    }

    set cookie(raw: string) {
        this.lastWrite = raw;
        const [pair] = raw.split(';');
        const eq = pair.indexOf('=');
        if (eq <= 0) {
            return;
        }
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (raw.includes('Max-Age=0')) {
            this.jar.delete(name);
        } else {
            this.jar.set(name, value);
        }
    }
}

const VALID: SavedLocation = { x: 2.5, y: 0.62, z: -120.25, headingDeg: -12.5 };

describe('Austin geo anchor', () => {
    it('maps world +X east and +Z south from downtown Austin', () => {
        expect(worldToAustinGeo(0, 0)).toEqual({ lat: AUSTIN_ANCHOR.lat, lon: AUSTIN_ANCHOR.lon });
        const north = worldToAustinGeo(0, -1000);
        expect(north.lat).toBeGreaterThan(AUSTIN_ANCHOR.lat);
        expect(north.lon).toBeCloseTo(AUSTIN_ANCHOR.lon, 10);
        const east = worldToAustinGeo(1000, 0);
        expect(east.lon).toBeGreaterThan(AUSTIN_ANCHOR.lon);
        expect(east.lat).toBeCloseTo(AUSTIN_ANCHOR.lat, 10);
        const south = worldToAustinGeo(0, 1000);
        expect(south.lat).toBeLessThan(AUSTIN_ANCHOR.lat);
    });

    it('formats Austin coordinates and keeps the spawn near downtown', () => {
        const formatted = formatAustinCoords(0, -230);
        expect(formatted).toMatch(/^30\.26\d+°N, 97\.74\d+°W$/);
        const spawn = worldToAustinGeo(0, -230);
        expect(spawn.lat).toBeGreaterThan(30.268);
        expect(spawn.lat).toBeLessThan(30.271);
        expect(spawn.lon).toBeCloseTo(-97.7431, 4);
    });
});

describe('location cookie persistence', () => {
    it('serializes and parses valid poses', () => {
        const raw = serializeLocation(VALID);
        expect(raw).toBe('v=1&x=2.500&y=0.620&z=-120.250&h=-12.50');
        expect(parseLocationCookie(raw)).toEqual(VALID);
        expect(parseLocationCookie('')).toBeNull();
        expect(parseLocationCookie('v=2&x=0&y=0.6&z=-100&h=0')).toBeNull();
        expect(parseLocationCookie('v=1&x=NaN&y=0.6&z=-100&h=0')).toBeNull();
        expect(parseLocationCookie('v=1&x=0&y=0.6&z=-500&h=0')).toBeNull();
        expect(parseLocationCookie('garbage')).toBeNull();
    });

    it('validates track bounds', () => {
        expect(isUsableLocation(VALID)).toBe(true);
        expect(isUsableLocation({ ...VALID, x: 20 })).toBe(false);
        expect(isUsableLocation({ ...VALID, z: -400 })).toBe(false);
        expect(isUsableLocation({ ...VALID, z: 400 })).toBe(false);
        expect(isUsableLocation({ ...VALID, y: -1 })).toBe(false);
        expect(isUsableLocation({ ...VALID, headingDeg: Number.POSITIVE_INFINITY })).toBe(false);
    });

    it('saves, loads and clears a first-party cookie with persistent attributes', () => {
        const doc = new FakeDocument();
        const cookie = new LocationCookie(LOCATION_COOKIE_NAME, doc);
        expect(cookie.load()).toBeNull();
        expect(cookie.save(VALID)).toBe(true);
        expect(doc.lastWrite).toContain(`${LOCATION_COOKIE_NAME}=`);
        expect(doc.lastWrite).toContain(`Max-Age=${LOCATION_COOKIE_MAX_AGE_S}`);
        expect(doc.lastWrite).toContain('Path=/');
        expect(doc.lastWrite).toContain('SameSite=Lax');
        expect(cookie.load()).toEqual(VALID);
        expect(cookie.save({ ...VALID, x: 100 })).toBe(false);
        expect(cookie.load()).toEqual(VALID);
        cookie.clear();
        expect(cookie.load()).toBeNull();
    });

    it('finds its cookie among other cookies and survives corrupt values', () => {
        const doc = new FakeDocument();
        doc.cookie = 'theme=dark; Path=/';
        const cookie = new LocationCookie(LOCATION_COOKIE_NAME, doc);
        expect(cookie.save(VALID)).toBe(true);
        expect(doc.cookie).toContain('theme=dark');
        expect(cookie.load()).toEqual(VALID);
        doc.cookie = `${LOCATION_COOKIE_NAME}=%E0%A4%A; Path=/`;
        expect(cookie.load()).toBeNull();
    });
});
