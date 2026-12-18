import { assertLonLat, geoToLocal, haversineMeters } from './geodesy.ts';
import type { LonLat, Vec3 } from './types.ts';

export const DEFAULT_REBASE_THRESHOLD_M = 8000;

export interface FloatingOriginOptions {
    /** Rebase once the player is at least this far from the active origin (meters). */
    rebaseThresholdM?: number;
}

export interface OriginRebaseResult {
    previousRevision: number;
    revision: number;
    from: LonLat;
    to: LonLat;
    distanceM: number;
    /**
     * Local position of the new origin in the previous frame. Subtract this
     * from all old-frame local positions to express them in the new frame.
     */
    shiftLocal: Vec3;
}

/**
 * Tracks the session's floating origin. Authoritative positions stay
 * geographic; engine/local positions are computed relative to the anchor and
 * tagged with an origin revision so async results from an old frame can be
 * rejected. Rebase is triggered around 8 km, where float32 still resolves
 * roughly 1 mm.
 */
export class FloatingOrigin {
    readonly rebaseThresholdM: number;

    private _anchor: LonLat;
    private _revision = 0;

    constructor(anchor: LonLat, options: FloatingOriginOptions = {}) {
        assertLonLat(anchor);
        const threshold = options.rebaseThresholdM ?? DEFAULT_REBASE_THRESHOLD_M;
        if (!Number.isFinite(threshold) || threshold <= 0) {
            throw new RangeError(`rebaseThresholdM must be a positive finite number, got ${threshold}`);
        }
        this._anchor = { lon: anchor.lon, lat: anchor.lat };
        this.rebaseThresholdM = threshold;
    }

    get anchor(): LonLat {
        return { lon: this._anchor.lon, lat: this._anchor.lat };
    }

    get revision(): number {
        return this._revision;
    }

    distanceFromOrigin(point: LonLat): number {
        return haversineMeters(this._anchor, point);
    }

    needsRebase(point: LonLat): boolean {
        return this.distanceFromOrigin(point) >= this.rebaseThresholdM;
    }

    localFor(point: LonLat, altM = 0): Vec3 {
        assertLonLat(point);
        return geoToLocal(
            { lon: this._anchor.lon, lat: this._anchor.lat, altM: 0 },
            { lon: point.lon, lat: point.lat, altM }
        );
    }

    /**
     * Moves the origin to `newOrigin` and increments the revision. The returned
     * shift lets the caller translate existing local scene content in one
     * transaction.
     */
    rebase(newOrigin: LonLat): OriginRebaseResult {
        assertLonLat(newOrigin);
        const shiftLocal = this.localFor(newOrigin);
        const distanceM = haversineMeters(this._anchor, newOrigin);
        const previousRevision = this._revision;
        const from = { lon: this._anchor.lon, lat: this._anchor.lat };
        this._anchor = { lon: newOrigin.lon, lat: newOrigin.lat };
        this._revision += 1;
        return {
            previousRevision,
            revision: this._revision,
            from,
            to: { lon: newOrigin.lon, lat: newOrigin.lat },
            distanceM,
            shiftLocal
        };
    }

    isRevisionCurrent(originRevision: number): boolean {
        return originRevision === this._revision;
    }

    /** True when an async result tagged with `resultRevision` must be discarded. */
    isStale(resultRevision: number): boolean {
        return !this.isRevisionCurrent(resultRevision);
    }
}
