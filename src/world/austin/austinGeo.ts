import type {
    AustinCorridorPack,
    CorridorEdge,
    CorridorExit,
    CorridorPoi
} from '../../data/contracts/austinCorridor.ts';
import type { Vec3Tuple } from '../../gameplay/vehicle/vehicleSpec.ts';
import { metersPerDegLat, metersPerDegLon } from '../../geo/geodesy.ts';

/**
 * Pure corridor math for the M2 Austin vertical slice: lon/lat → anchor-world
 * conversion (+X east, +Z south), polylines, chunk banding and the streaming
 * plan (which edges/exits/POIs/overpasses belong to which 4 km chunk).
 * No PlayCanvas dependencies, so this module is unit-testable.
 */

export const CHUNK_LEN_M = 4000;
/** Extra z-range kept when an edge spans several chunk bands. */
export const BAND_MARGIN_M = 90;
/** Road classes rendered as full ribbons with markings. */
export const DRIVEN_CLASSES = new Set<string>([
    'motorway',
    'motorway_link',
    'trunk',
    'primary',
    'secondary',
    'frontage',
    'ramp',
    'service',
    'residential',
    'tertiary'
]);

export interface WorldPoint {
    x: number;
    z: number;
}

export interface PlacedEdge {
    edge: CorridorEdge;
    pts: WorldPoint[];
    length: number;
}

export interface PlacedExit {
    exit: CorridorExit;
    /** Sign position at the exit node. */
    at: WorldPoint;
    /** Unit travel direction of the exit carriageway at the node. */
    dir: WorldPoint;
    chunk: number;
    /** True for major-interchange guide gantries. */
    major: boolean;
}

export interface PlacedPoi {
    poi: CorridorPoi;
    /** Point on the access edge at `accessOffsetM`. */
    access: WorldPoint;
    /** Actual POI site centre in world metres. */
    site: WorldPoint;
    chunk: number;
    /** Large travel-center treatment (Buc-ee's, Love's, truck plazas). */
    large: boolean;
}

export interface OverpassSpec {
    at: WorldPoint;
    yawDeg: number;
    name: string;
}

export interface ResetSpec {
    position: Vec3Tuple;
    rotationDeg: Vec3Tuple;
}

export interface AustinCorridorContext {
    pack: AustinCorridorPack;
    metersLat: number;
    metersLon: number;
    toWorld(lon: number, lat: number): WorldPoint;
    edges: PlacedEdge[];
    edgesById: Map<number, PlacedEdge>;
    /** Southbound motorway centerline (world metres), sorted north → south. */
    sbCarriageway: WorldPoint[];
    /** Northbound motorway centerline, sorted south → north. */
    nbCarriageway: WorldPoint[];
    spawn: ResetSpec;
    resetPoints: ResetSpec[];
    zMin: number;
    zMax: number;
    chunkCount: number;
    chunkIndexOfZ(z: number): number;
    chunkKey(index: number): string;
    chunkZRange(index: number): { z0: number; z1: number };
    /** Edge ids whose (z-clipped) geometry falls in each chunk. */
    edgesByChunk: number[][];
    poisByChunk: PlacedPoi[][];
    exitsByChunk: PlacedExit[][];
    overpasses: OverpassSpec[];
}

const RAD2DEG = 180 / Math.PI;

/** Cumulative length of a polyline. */
export function polylineLength(pts: WorldPoint[]): number {
    let total = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
        total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    }
    return total;
}

/** Point at a distance along a polyline (clamped to the ends). */
export function pointAtDistance(pts: WorldPoint[], offset: number): WorldPoint {
    if (pts.length === 0) {
        return { x: 0, z: 0 };
    }
    let acc = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
        const dx = pts[i + 1].x - pts[i].x;
        const dz = pts[i + 1].z - pts[i].z;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 1e-6) {
            continue;
        }
        if (acc + segLen >= offset) {
            const t = (offset - acc) / segLen;
            return { x: pts[i].x + t * dx, z: pts[i].z + t * dz };
        }
        acc += segLen;
    }
    return { ...pts[pts.length - 1] };
}

export interface PolylineHit {
    point: WorldPoint;
    dist: number;
}

/** Nearest point on a polyline to `p`. */
export function nearestOnPolyline(pts: WorldPoint[], p: WorldPoint): PolylineHit {
    let best: PolylineHit = { point: pts[0] ?? p, dist: Number.POSITIVE_INFINITY };
    for (let i = 0; i + 1 < pts.length; i++) {
        const ax = pts[i].x;
        const az = pts[i].z;
        const dx = pts[i + 1].x - ax;
        const dz = pts[i + 1].z - az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-9) {
            continue;
        }
        let t = ((p.x - ax) * dx + (p.z - az) * dz) / lenSq;
        t = Math.max(0, Math.min(1, t));
        const cx = ax + t * dx;
        const cz = az + t * dz;
        const d = Math.hypot(p.x - cx, p.z - cz);
        if (d < best.dist) {
            best = { point: { x: cx, z: cz }, dist: d };
        }
    }
    return best;
}

/**
 * Clips a polyline to a z-range, returning the contiguous runs that survive
 * (a road may leave and re-enter a band). Boundary points are interpolated.
 */
export function clipPolylineToZ(pts: WorldPoint[], z0: number, z1: number): WorldPoint[][] {
    const runs: WorldPoint[][] = [];
    let run: WorldPoint[] | null = null;
    const inside = (p: WorldPoint): boolean => p.z >= z0 && p.z <= z1;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (inside(p)) {
            if (!run) {
                run = [];
                // Interpolated entry point when the previous vertex is outside.
                if (i > 0 && !inside(pts[i - 1])) {
                    const q = pts[i - 1];
                    const dz = p.z - q.z;
                    if (Math.abs(dz) > 1e-9) {
                        const t = (p.z >= z0 ? z0 - q.z : z1 - q.z) / dz;
                        run.push({ x: q.x + t * (p.x - q.x), z: p.z >= z0 ? z0 : z1 });
                    }
                }
            }
            run.push(p);
        } else if (run) {
            const q = pts[i - 1];
            const dz = p.z - q.z;
            if (Math.abs(dz) > 1e-9) {
                const t = (p.z >= z0 ? z1 - q.z : z0 - q.z) / dz;
                run.push({ x: q.x + t * (p.x - q.x), z: p.z >= z0 ? z1 : z0 });
            }
            runs.push(run);
            run = null;
        }
    }
    if (run && run.length > 1) {
        runs.push(run);
    }
    return runs.filter((r) => r.length > 1);
}

/** Deterministic 32-bit PRNG (mulberry32) for chunk decoration. */
export function makeRng(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
    };
}

function headingYawDeg(dir: WorldPoint): number {
    return Math.atan2(dir.x, dir.z) * RAD2DEG;
}

function normalizeDir(dx: number, dz: number): WorldPoint {
    const len = Math.hypot(dx, dz) || 1;
    return { x: dx / len, z: dz / len };
}

function largePoi(p: CorridorPoi): boolean {
    const text = `${p.brand ?? ''} ${p.name}`.toLowerCase();
    return (
        p.category === 'truck_stop' ||
        /buc-?ee|love'?s|pilot|flying j|travel (stop|center)|truck plaza/.test(text) ||
        (p.amenities?.includes('truck_parking') ?? false)
    );
}

/** Builds the immutable corridor context from a pack. */
export function buildAustinCorridorContext(pack: AustinCorridorPack): AustinCorridorContext {
    const metersLat = metersPerDegLat(pack.anchor.lat);
    const metersLon = metersPerDegLon(pack.anchor.lat);
    const toWorld = (lon: number, lat: number): WorldPoint => ({
        x: (lon - pack.anchor.lon) * metersLon,
        z: (pack.anchor.lat - lat) * metersLat
    });

    // Placed edges.
    const edges: PlacedEdge[] = pack.edges.map((edge) => {
        const pts = edge.shape.map((p) => toWorld(p[0], p[1]));
        return { edge, pts, length: polylineLength(pts) };
    });
    const edgesById = new Map<number, PlacedEdge>(edges.map((e) => [e.edge.id, e]));

    let zMin = Number.POSITIVE_INFINITY;
    let zMax = Number.NEGATIVE_INFINITY;
    for (const e of edges) {
        for (const p of e.pts) {
            zMin = Math.min(zMin, p.z);
            zMax = Math.max(zMax, p.z);
        }
    }
    const chunkCount = Math.max(1, Math.ceil((zMax - zMin) / CHUNK_LEN_M));

    const chunkIndexOfZ = (z: number): number =>
        Math.max(0, Math.min(chunkCount - 1, Math.floor((z - zMin) / CHUNK_LEN_M)));
    const chunkKey = (index: number): string => `austin-z${index.toString().padStart(2, '0')}`;
    const chunkZRange = (index: number): { z0: number; z1: number } => ({
        z0: zMin + index * CHUNK_LEN_M,
        z1: zMin + (index + 1) * CHUNK_LEN_M
    });

    // Directional motorway centerlines.
    const nodePos = new Map<number, WorldPoint>();
    for (const node of pack.nodes) {
        nodePos.set(node.id, toWorld(node.lon, node.lat));
    }
    const motorwaySb: PlacedEdge[] = [];
    const motorwayNb: PlacedEdge[] = [];
    for (const e of edges) {
        if (e.edge.roadClass !== 'motorway') {
            continue;
        }
        const a = nodePos.get(e.edge.from);
        const b = nodePos.get(e.edge.to);
        if (!a || !b) {
            continue;
        }
        (b.z > a.z ? motorwaySb : motorwayNb).push(e);
    }
    motorwaySb.sort((p, q) => p.pts[0].z - q.pts[0].z);
    motorwayNb.sort((p, q) => q.pts[0].z - p.pts[0].z);
    const sbCarriageway = motorwaySb.flatMap((e) => e.pts);
    const nbCarriageway = motorwayNb.flatMap((e) => e.pts);

    // Spawn: north end of the southernmost southbound motorway edge.
    const spawnEdge = motorwaySb[0];
    const spawnPt = spawnEdge.pts[0];
    const spawnNext = spawnEdge.pts[1] ?? spawnPt;
    const spawnDir = normalizeDir(spawnNext.x - spawnPt.x, spawnNext.z - spawnPt.z);
    const spawnYawDeg = headingYawDeg(spawnDir);
    const spawn: ResetSpec = {
        position: [spawnPt.x, 0.95, spawnPt.z],
        rotationDeg: [0, spawnYawDeg, 0]
    };

    // Reset points: downtown Austin and Buda snapped onto the SB carriageway.
    const resetTargets: { world: WorldPoint }[] = [];
    for (const place of pack.places) {
        if (place.id === 'city-austin' || place.id === 'city-buda') {
            resetTargets.push({ world: toWorld(place.lon, place.lat) });
        }
    }
    const resetPoints: ResetSpec[] = [spawn];
    for (const target of resetTargets) {
        const hit = nearestOnPolyline(sbCarriageway, target.world);
        if (!Number.isFinite(hit.dist) || hit.dist > 600) {
            continue;
        }
        const idx = sbCarriageway.findIndex(
            (p) => Math.abs(p.x - hit.point.x) < 0.5 && Math.abs(p.z - hit.point.z) < 0.5
        );
        const prev = sbCarriageway[Math.max(0, idx - 1)];
        const next = sbCarriageway[Math.min(sbCarriageway.length - 1, idx + 1)];
        const dir = normalizeDir(next.x - prev.x, next.z - prev.z);
        if (dir.z < 0) {
            dir.x = -dir.x;
            dir.z = -dir.z;
        }
        resetPoints.push({
            position: [hit.point.x, 0.95, hit.point.z],
            rotationDeg: [0, headingYawDeg(dir), 0]
        });
    }

    // Chunk assignment: edges by z-overlap with margin, others by point z.
    const edgesByChunk: number[][] = Array.from({ length: chunkCount }, () => []);
    for (const e of edges) {
        let eMin = Number.POSITIVE_INFINITY;
        let eMax = Number.NEGATIVE_INFINITY;
        for (const p of e.pts) {
            eMin = Math.min(eMin, p.z);
            eMax = Math.max(eMax, p.z);
        }
        const b0 = chunkIndexOfZ(eMin - BAND_MARGIN_M);
        const b1 = chunkIndexOfZ(eMax + BAND_MARGIN_M);
        for (let b = b0; b <= b1; b++) {
            edgesByChunk[b].push(e.edge.id);
        }
    }

    const poisByChunk: PlacedPoi[][] = Array.from({ length: chunkCount }, () => []);
    for (const poi of pack.pois) {
        const accessEdge = edgesById.get(poi.accessEdgeId);
        if (!accessEdge) {
            continue;
        }
        const access = pointAtDistance(accessEdge.pts, Math.max(0, poi.accessOffsetM));
        const site = toWorld(poi.lon, poi.lat);
        poisByChunk[chunkIndexOfZ(site.z)].push({
            poi,
            access,
            site,
            chunk: chunkIndexOfZ(site.z),
            large: largePoi(poi)
        });
    }

    // Exits: sign at the exit node, sided by the exit carriageway direction.
    const majorPattern = /US\s?183|US\s?290|SH\s?71|Ben White|Cesar Chavez|MoPac|Loop 1|SH\s?45/i;
    const exitsByChunk: PlacedExit[][] = Array.from({ length: chunkCount }, () => []);
    for (const exit of pack.exits) {
        const at = nodePos.get(exit.nodeId);
        const carriageway = edgesById.get(exit.edgeId);
        if (!at || !carriageway) {
            continue;
        }
        const isFrom = carriageway.edge.from === exit.nodeId;
        const ref = isFrom ? carriageway.pts[0] : carriageway.pts[carriageway.pts.length - 1];
        const next = isFrom ? (carriageway.pts[1] ?? ref) : (carriageway.pts[carriageway.pts.length - 2] ?? ref);
        const dir = normalizeDir(next.x - ref.x, next.z - ref.z);
        exitsByChunk[chunkIndexOfZ(at.z)].push({
            exit,
            at,
            dir,
            chunk: chunkIndexOfZ(at.z),
            major: majorPattern.test(`${exit.name ?? ''} ${exit.destinations ?? ''}`)
        });
    }

    // Overpasses: short primary cross-street segments over the SB carriageway.
    const overpassRaw: OverpassSpec[] = [];
    for (const e of edges) {
        if (e.edge.roadClass !== 'primary' || e.length > 500 || e.pts.length < 2) {
            continue;
        }
        const mid = e.pts[Math.floor(e.pts.length / 2)];
        const hit = nearestOnPolyline(sbCarriageway, mid);
        if (hit.dist > 40) {
            continue;
        }
        const a = e.pts[0];
        const b = e.pts[e.pts.length - 1];
        overpassRaw.push({
            at: hit.point,
            yawDeg: headingYawDeg(normalizeDir(b.x - a.x, b.z - a.z)),
            name: e.edge.name ?? `Crossing ${e.edge.id}`
        });
    }
    // Paired (both-direction) edges duplicate each bridge: dedupe by position.
    const overpasses: OverpassSpec[] = [];
    for (const spec of overpassRaw) {
        const dup = overpasses.some((o) => Math.abs(o.at.x - spec.at.x) < 5 && Math.abs(o.at.z - spec.at.z) < 5);
        if (!dup) {
            overpasses.push(spec);
        }
    }

    return {
        pack,
        metersLat,
        metersLon,
        toWorld,
        edges,
        edgesById,
        sbCarriageway,
        nbCarriageway,
        spawn,
        resetPoints,
        zMin,
        zMax,
        chunkCount,
        chunkIndexOfZ,
        chunkKey,
        chunkZRange,
        edgesByChunk,
        poisByChunk,
        exitsByChunk,
        overpasses
    };
}
