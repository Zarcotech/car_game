import type {
    AustinCorridorPack,
    CorridorExit,
    CorridorPlace,
    CorridorPoi
} from '../../data/contracts/austinCorridor.ts';
import { isFiniteWorldPoint, lonLatToWorld, worldToLonLat } from '../geo/worldProjection.ts';
import type { WorldPoint } from '../geo/worldProjection.ts';

import { distanceToRouteM, projectPointToRoute, remainingDistanceM } from './geometry.ts';
import { buildGuidance } from './instructions.ts';
import type { GuidanceContext, GuidanceEdge, GuidanceLeg } from './instructions.ts';
import type {
    RoadSnap,
    RouteAlternative,
    RouteEdgeSpan,
    RouteExitInfo,
    RoutePlanOptions,
    RouteProgressInput,
    RouteResult,
    RouteStep,
    RouteTarget
} from './types.ts';

export type {
    RoadSnap,
    RouteAlternative,
    RouteEdgeSpan,
    RouteExitInfo,
    RouteFailure,
    RouteFailureReason,
    RoutePlanOptions,
    RouteProgressInput,
    RouteProjection,
    RouteResult,
    RouteStep,
    RouteSuccess,
    RouteTarget,
    StepManeuver
} from './types.ts';
export type { WorldPoint } from '../geo/worldProjection.ts';
export { lonLatToWorld, worldToLonLat } from '../geo/worldProjection.ts';
export { distanceToRouteM, projectPointToRoute, remainingDistanceM };

const EPS_M = 1e-4;
const SAME_POINT_EPS_M = 0.5;
const SNAP_TIE_TOLERANCE_M = 0.5;
const SNAP_TIE_LIMIT = 6;
const GRID_CELL_M = 250;
const GRID_FAR_CELLS = 32;
const ALT_PENALTY_FACTOR = 1.8;
const MAX_ALTERNATIVES = 8;
const ALT_ATTEMPTS_PER_ROUTE = 4;
const DEFAULT_SPEED_KPH = 30;

interface EdgeRecord extends GuidanceEdge {
    index: number;
    fromIndex: number;
    toIndex: number;
    speedMps: number;
    toll: boolean;
    shape: [number, number][];
    cum: number[];
    geomLen: number;
}

interface SnapSegment {
    edgeIndex: number;
    segIndex: number;
    ax: number;
    az: number;
    bx: number;
    bz: number;
    len2: number;
    geomStart: number;
    geomLen: number;
}

interface EdgeSnapCandidate {
    edgeIndex: number;
    offsetM: number;
    segIndex: number;
    point: [number, number];
    distanceM: number;
}

interface RouteSpan {
    edgeIndex: number;
    fromM: number;
    toM: number;
}

interface PairPlan {
    spans: RouteSpan[];
    pathEdges: number[];
    distanceM: number;
    durationS: number;
    direct: boolean;
}

interface RouteDetails {
    distanceM: number;
    durationS: number;
    geometry: [number, number][];
    steps: RouteStep[];
    exits: RouteExitInfo[];
}

interface RawSnap {
    edgeIndex: number;
    segIndex: number;
    t: number;
    x: number;
    z: number;
    distanceM: number;
    offsetM: number;
}

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

function isWorldPoint(value: WorldPoint | RouteTarget): value is WorldPoint {
    return 'x' in value && 'z' in value;
}

function projectPointToSegment(
    px: number,
    pz: number,
    seg: SnapSegment
): { t: number; x: number; z: number; distanceM: number } {
    let t = ((px - seg.ax) * (seg.bx - seg.ax) + (pz - seg.az) * (seg.bz - seg.az)) / seg.len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const x = seg.ax + (seg.bx - seg.ax) * t;
    const z = seg.az + (seg.bz - seg.az) * t;
    return { t, x, z, distanceM: Math.hypot(px - x, pz - z) };
}

function pointAtGeomDist(edge: EdgeRecord, distance: number): [number, number] {
    const shape = edge.shape;
    if (shape.length === 0) return [0, 0];
    if (shape.length === 1 || edge.geomLen <= 0) return [shape[0][0], shape[0][1]];
    const d = clamp(distance, 0, edge.geomLen);
    for (let i = 1; i < shape.length; i++) {
        const segStart = edge.cum[i - 1];
        const segEnd = edge.cum[i];
        if (d <= segEnd || i === shape.length - 1) {
            const segLength = segEnd - segStart;
            const t = segLength > 1e-12 ? clamp((d - segStart) / segLength, 0, 1) : 1;
            return [
                shape[i - 1][0] + (shape[i][0] - shape[i - 1][0]) * t,
                shape[i - 1][1] + (shape[i][1] - shape[i - 1][1]) * t
            ];
        }
    }
    const last = shape[shape.length - 1];
    return [last[0], last[1]];
}

function pointOnEdge(edge: EdgeRecord, offsetM: number): [number, number] {
    if (edge.lengthM <= 0) return pointAtGeomDist(edge, 0);
    const fraction = clamp(offsetM / edge.lengthM, 0, 1);
    return pointAtGeomDist(edge, fraction * edge.geomLen);
}

function sliceEdgeGeometry(edge: EdgeRecord, fromM: number, toM: number): [number, number][] {
    const shape = edge.shape;
    if (shape.length === 0) return [];
    if (edge.lengthM <= 0 || edge.geomLen <= 0 || shape.length === 1) {
        return [[shape[0][0], shape[0][1]]];
    }
    const a = clamp(fromM, 0, edge.lengthM);
    const b = clamp(toM, 0, edge.lengthM);
    if (a <= 1e-9 && b >= edge.lengthM - 1e-9) {
        return shape.map((p) => [p[0], p[1]] as [number, number]);
    }
    const startGeom = (a / edge.lengthM) * edge.geomLen;
    const endGeom = (b / edge.lengthM) * edge.geomLen;
    const result: [number, number][] = [pointAtGeomDist(edge, startGeom)];
    for (let i = 1; i < shape.length - 1; i++) {
        const cum = edge.cum[i];
        if (cum > startGeom + 1e-6 && cum < endGeom - 1e-6) {
            const p = shape[i];
            const last = result[result.length - 1];
            if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-9) {
                result.push([p[0], p[1]]);
            }
        }
    }
    const endPoint = pointAtGeomDist(edge, endGeom);
    const last = result[result.length - 1];
    if (Math.hypot(endPoint[0] - last[0], endPoint[1] - last[1]) > 1e-9) {
        result.push(endPoint);
    }
    return result;
}

function appendGeometry(target: [number, number][], source: [number, number][]): void {
    for (const p of source) {
        if (target.length === 0) {
            target.push([p[0], p[1]]);
            continue;
        }
        const last = target[target.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) <= 1e-6) continue;
        target.push([p[0], p[1]]);
    }
}

function headingFromSlice(slice: [number, number][], fromStart: boolean, edge: EdgeRecord): number {
    if (fromStart) {
        for (let i = 1; i < slice.length; i++) {
            const dx = slice[i][0] - slice[0][0];
            const dz = slice[i][1] - slice[0][1];
            if (dx * dx + dz * dz > 1e-10) return Math.atan2(dx, dz);
        }
        for (let i = 1; i < edge.shape.length; i++) {
            const dx = edge.shape[i][0] - edge.shape[0][0];
            const dz = edge.shape[i][1] - edge.shape[0][1];
            if (dx * dx + dz * dz > 1e-10) return Math.atan2(dx, dz);
        }
        return 0;
    }
    const lastIndex = slice.length - 1;
    for (let i = lastIndex - 1; i >= 0; i--) {
        const dx = slice[lastIndex][0] - slice[i][0];
        const dz = slice[lastIndex][1] - slice[i][1];
        if (dx * dx + dz * dz > 1e-10) return Math.atan2(dx, dz);
    }
    const shapeLast = edge.shape.length - 1;
    for (let i = shapeLast - 1; i >= 0; i--) {
        const dx = edge.shape[shapeLast][0] - edge.shape[i][0];
        const dz = edge.shape[shapeLast][1] - edge.shape[i][1];
        if (dx * dx + dz * dz > 1e-10) return Math.atan2(dx, dz);
    }
    return 0;
}

function heapLess(fA: number, nodeA: number, fB: number, nodeB: number): boolean {
    if (fA !== fB) return fA < fB;
    return nodeA < nodeB;
}

function heapPush(nodes: number[], fScores: number[], node: number, f: number): void {
    let i = nodes.length;
    nodes.push(node);
    fScores.push(f);
    while (i > 0) {
        const parent = (i - 1) >> 1;
        if (!heapLess(fScores[i], nodes[i], fScores[parent], nodes[parent])) break;
        const tn = nodes[i];
        nodes[i] = nodes[parent];
        nodes[parent] = tn;
        const tf = fScores[i];
        fScores[i] = fScores[parent];
        fScores[parent] = tf;
        i = parent;
    }
}

function heapPop(nodes: number[], fScores: number[]): number {
    const top = nodes[0];
    const lastNode = nodes.pop();
    const lastF = fScores.pop();
    const count = nodes.length;
    if (count > 0 && lastNode !== undefined && lastF !== undefined) {
        nodes[0] = lastNode;
        fScores[0] = lastF;
        let i = 0;
        for (;;) {
            const left = i * 2 + 1;
            if (left >= count) break;
            const right = left + 1;
            let smallest = left;
            if (right < count && heapLess(fScores[right], nodes[right], fScores[left], nodes[left])) {
                smallest = right;
            }
            if (!heapLess(fScores[smallest], nodes[smallest], fScores[i], nodes[i])) break;
            const tn = nodes[i];
            nodes[i] = nodes[smallest];
            nodes[smallest] = tn;
            const tf = fScores[i];
            fScores[i] = fScores[smallest];
            fScores[smallest] = tf;
            i = smallest;
        }
    }
    return top;
}

/**
 * Engine-agnostic offline router for an {@link AustinCorridorPack}.
 *
 * The constructor projects all edges into Austin world metres (+X east, +Z
 * south), builds a directed adjacency graph, and indexes every edge polyline
 * segment in a uniform grid for fast nearest-road snapping. `plan()` then runs
 * A* over the directed graph (binary heap, reusable typed-array scratch), with
 * partial start/end edge spans for snapped origin/destination points.
 */
export class RoutePlanner {
    private readonly edges: EdgeRecord[];
    private readonly edgeIndexById: Map<number, number>;
    private readonly nodeX: Float64Array;
    private readonly nodeZ: Float64Array;
    private readonly nodeLon: Float64Array;
    private readonly nodeLat: Float64Array;
    private readonly nodeIndexById: Map<number, number>;
    private readonly adjacency: number[][];
    private readonly poiById: Map<number, CorridorPoi>;
    private readonly placeById: Map<string, CorridorPlace>;
    private readonly exitById: Map<string, CorridorExit>;
    private readonly exitList: readonly CorridorExit[];
    private readonly segments: SnapSegment[];
    private readonly gridCells: Map<string, number[]>;
    private readonly gridMinCX: number;
    private readonly gridMaxCX: number;
    private readonly gridMinCZ: number;
    private readonly gridMaxCZ: number;
    private readonly maxSpeedMps: number;
    private readonly guidanceContext: GuidanceContext;
    private readonly segVisitStamp: Int32Array;

    private snapStamp = 0;
    private searchStamp = 0;
    private dist: Float64Array | null = null;
    private prevEdge: Int32Array | null = null;
    private prevNode: Int32Array | null = null;
    private distStamp: Uint32Array | null = null;
    private closedStamp: Uint32Array | null = null;
    private readonly heapNodes: number[] = [];
    private readonly heapF: number[] = [];

    constructor(pack: AustinCorridorPack) {
        const nodeIndexById = new Map<number, number>();
        const nodeXs: number[] = [];
        const nodeZs: number[] = [];
        const nodeLons: number[] = [];
        const nodeLats: number[] = [];

        const addNode = (id: number, lon: number, lat: number): number => {
            const existing = nodeIndexById.get(id);
            if (existing !== undefined) return existing;
            const world = lonLatToWorld(lon, lat);
            const index = nodeXs.length;
            nodeIndexById.set(id, index);
            nodeXs.push(world.x);
            nodeZs.push(world.z);
            nodeLons.push(lon);
            nodeLats.push(lat);
            return index;
        };

        const packNodeLonLat = new Map<number, { lon: number; lat: number }>();
        for (const node of pack.nodes) {
            if (!Number.isFinite(node.lon) || !Number.isFinite(node.lat)) continue;
            packNodeLonLat.set(node.id, { lon: node.lon, lat: node.lat });
            addNode(node.id, node.lon, node.lat);
        }

        const edges: EdgeRecord[] = [];
        const edgeIndexById = new Map<number, number>();

        for (const raw of pack.edges) {
            const points: [number, number][] = [];
            if (Array.isArray(raw.shape)) {
                for (const coord of raw.shape) {
                    if (Array.isArray(coord) && Number.isFinite(coord[0]) && Number.isFinite(coord[1])) {
                        const world = lonLatToWorld(coord[0], coord[1]);
                        points.push([world.x, world.z]);
                    }
                }
            }
            if (points.length === 0) {
                const fromLL = packNodeLonLat.get(raw.from);
                const toLL = packNodeLonLat.get(raw.to);
                if (fromLL && toLL) {
                    const a = lonLatToWorld(fromLL.lon, fromLL.lat);
                    const b = lonLatToWorld(toLL.lon, toLL.lat);
                    points.push([a.x, a.z], [b.x, b.z]);
                } else {
                    points.push([0, 0], [0, 0]);
                }
            } else if (points.length === 1) {
                points.push([points[0][0], points[0][1]]);
            }

            const shape: [number, number][] = [];
            for (const p of points) {
                const last = shape[shape.length - 1];
                if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-6) {
                    shape.push([p[0], p[1]]);
                }
            }
            if (shape.length === 0) shape.push([points[0][0], points[0][1]]);

            let fromIndex = nodeIndexById.get(raw.from);
            if (fromIndex === undefined) {
                const ll = worldToLonLat({ x: shape[0][0], z: shape[0][1] });
                fromIndex = addNode(raw.from, ll.lon, ll.lat);
            }
            let toIndex = nodeIndexById.get(raw.to);
            if (toIndex === undefined) {
                const tail = shape[shape.length - 1];
                const ll = worldToLonLat({ x: tail[0], z: tail[1] });
                toIndex = addNode(raw.to, ll.lon, ll.lat);
            }

            const cum: number[] = [0];
            for (let i = 1; i < shape.length; i++) {
                cum.push(cum[i - 1] + Math.hypot(shape[i][0] - shape[i - 1][0], shape[i][1] - shape[i - 1][1]));
            }
            const geomLen = cum[cum.length - 1];
            const rawLengthM = typeof raw.lengthM === 'number' && Number.isFinite(raw.lengthM) ? raw.lengthM : 0;
            const lengthM = rawLengthM > 0 ? rawLengthM : geomLen;
            const speedKph =
                typeof raw.speedKph === 'number' && Number.isFinite(raw.speedKph) && raw.speedKph > 0
                    ? raw.speedKph
                    : DEFAULT_SPEED_KPH;
            const speedMps = Math.max(speedKph / 3.6, 0.1);

            const edge: EdgeRecord = {
                index: edges.length,
                id: raw.id,
                from: raw.from,
                to: raw.to,
                fromIndex,
                toIndex,
                roadClass: raw.roadClass,
                ref: raw.ref,
                name: raw.name,
                lengthM,
                speedMps,
                toll: raw.toll === true,
                shape,
                cum,
                geomLen
            };
            edges.push(edge);
            if (!edgeIndexById.has(raw.id)) edgeIndexById.set(raw.id, edge.index);
        }

        const nodeCount = nodeXs.length;
        const adjacency: number[][] = Array.from({ length: nodeCount }, () => []);
        let maxSpeedMps = 1;
        for (const edge of edges) {
            adjacency[edge.fromIndex].push(edge.index);
            if (edge.speedMps > maxSpeedMps) maxSpeedMps = edge.speedMps;
        }

        const segments: SnapSegment[] = [];
        const gridCells = new Map<string, number[]>();
        let gridMinCX = 0;
        let gridMaxCX = 0;
        let gridMinCZ = 0;
        let gridMaxCZ = 0;
        let gridInitialized = false;

        for (const edge of edges) {
            for (let segIndex = 0; segIndex < edge.shape.length - 1; segIndex++) {
                const a = edge.shape[segIndex];
                const b = edge.shape[segIndex + 1];
                const dx = b[0] - a[0];
                const dz = b[1] - a[1];
                const len2 = dx * dx + dz * dz;
                if (len2 <= 1e-12) continue;
                const segment: SnapSegment = {
                    edgeIndex: edge.index,
                    segIndex,
                    ax: a[0],
                    az: a[1],
                    bx: b[0],
                    bz: b[1],
                    len2,
                    geomStart: edge.cum[segIndex],
                    geomLen: Math.sqrt(len2)
                };
                const segmentIndex = segments.length;
                segments.push(segment);
                const c0x = Math.floor(Math.min(a[0], b[0]) / GRID_CELL_M);
                const c1x = Math.floor(Math.max(a[0], b[0]) / GRID_CELL_M);
                const c0z = Math.floor(Math.min(a[1], b[1]) / GRID_CELL_M);
                const c1z = Math.floor(Math.max(a[1], b[1]) / GRID_CELL_M);
                for (let cx = c0x; cx <= c1x; cx++) {
                    for (let cz = c0z; cz <= c1z; cz++) {
                        const key = `${cx}:${cz}`;
                        const bucket = gridCells.get(key);
                        if (bucket) bucket.push(segmentIndex);
                        else gridCells.set(key, [segmentIndex]);
                    }
                }
                if (!gridInitialized) {
                    gridInitialized = true;
                    gridMinCX = c0x;
                    gridMaxCX = c1x;
                    gridMinCZ = c0z;
                    gridMaxCZ = c1z;
                } else {
                    if (c0x < gridMinCX) gridMinCX = c0x;
                    if (c1x > gridMaxCX) gridMaxCX = c1x;
                    if (c0z < gridMinCZ) gridMinCZ = c0z;
                    if (c1z > gridMaxCZ) gridMaxCZ = c1z;
                }
            }
        }

        const poiById = new Map<number, CorridorPoi>();
        for (const poi of pack.pois) poiById.set(poi.id, poi);
        const placeById = new Map<string, CorridorPlace>();
        for (const place of pack.places) placeById.set(place.id, place);
        const exitById = new Map<string, CorridorExit>();
        for (const exit of pack.exits) exitById.set(exit.id, exit);

        this.edges = edges;
        this.edgeIndexById = edgeIndexById;
        this.nodeX = Float64Array.from(nodeXs);
        this.nodeZ = Float64Array.from(nodeZs);
        this.nodeLon = Float64Array.from(nodeLons);
        this.nodeLat = Float64Array.from(nodeLats);
        this.nodeIndexById = nodeIndexById;
        this.adjacency = adjacency;
        this.poiById = poiById;
        this.placeById = placeById;
        this.exitById = exitById;
        this.exitList = pack.exits.slice();
        this.segments = segments;
        this.gridCells = gridCells;
        this.gridMinCX = gridMinCX;
        this.gridMaxCX = gridMaxCX;
        this.gridMinCZ = gridMinCZ;
        this.gridMaxCZ = gridMaxCZ;
        this.maxSpeedMps = maxSpeedMps;
        this.segVisitStamp = new Int32Array(segments.length);
        this.guidanceContext = {
            exits: this.exitList,
            nodePosition: (nodeId: number) => {
                const idx = this.nodeIndexById.get(nodeId);
                if (idx === undefined) return null;
                return {
                    world: [this.nodeX[idx], this.nodeZ[idx]],
                    lon: this.nodeLon[idx],
                    lat: this.nodeLat[idx]
                };
            }
        };
    }

    /**
     * Plans a route between two world points or from a world point to a
     * POI/place/exit/edge target over the directed corridor graph.
     */
    plan(from: WorldPoint, to: WorldPoint | RouteTarget, options?: RoutePlanOptions): RouteResult {
        if (!isFiniteWorldPoint(from) || to === null || typeof to !== 'object') {
            return { ok: false, reason: 'NO_ROUTE' };
        }
        const avoidTolls = options?.avoidTolls === true;
        const rawAlternatives = options?.alternatives ?? 0;
        const alternativesWanted = Number.isFinite(rawAlternatives)
            ? clamp(Math.floor(rawAlternatives), 0, MAX_ALTERNATIVES)
            : 0;

        const originCandidates = this.snapCandidates(from, avoidTolls, SNAP_TIE_TOLERANCE_M, SNAP_TIE_LIMIT);
        if (originCandidates.length === 0) return { ok: false, reason: 'NO_ROUTE' };

        const destCandidates = this.resolveTargetCandidates(to, avoidTolls);
        if (destCandidates.length === 0) return { ok: false, reason: 'NO_ROUTE' };

        let bestPlan: PairPlan | null = null;
        let bestStart: EdgeSnapCandidate | null = null;
        let bestGoal: EdgeSnapCandidate | null = null;
        let samePoint = false;

        for (const start of originCandidates) {
            for (const goal of destCandidates) {
                const candidate = this.runPairPlan(start, goal, avoidTolls, null);
                if (!candidate) continue;
                if (candidate.distanceM <= SAME_POINT_EPS_M) {
                    samePoint = true;
                    continue;
                }
                if (
                    bestPlan === null ||
                    candidate.durationS < bestPlan.durationS - 1e-9 ||
                    (Math.abs(candidate.durationS - bestPlan.durationS) <= 1e-9 &&
                        candidate.distanceM < bestPlan.distanceM - 1e-9)
                ) {
                    bestPlan = candidate;
                    bestStart = start;
                    bestGoal = goal;
                }
            }
        }

        if (samePoint) return { ok: false, reason: 'SAME_POINT' };
        if (!bestPlan || !bestStart || !bestGoal) return { ok: false, reason: 'NO_ROUTE' };

        const primary = this.buildRouteDetails(bestPlan.spans);
        const alternatives =
            alternativesWanted > 0 && !bestPlan.direct
                ? this.computeAlternatives(bestPlan, bestStart, bestGoal, avoidTolls, alternativesWanted)
                : [];

        return {
            ok: true,
            distanceM: primary.distanceM,
            durationS: primary.durationS,
            geometry: primary.geometry,
            edges: this.spansToEdgeSpans(bestPlan.spans),
            steps: primary.steps,
            exits: primary.exits,
            alternatives
        };
    }

    /** Snaps a world point to the nearest drivable edge (for HUD "on I-35" and map matching). */
    nearestRoadSnap(point: WorldPoint): RoadSnap | null {
        if (!isFiniteWorldPoint(point)) return null;
        const candidates = this.snapCandidates(point, false, 0, 1);
        if (candidates.length === 0) return null;
        const snap = candidates[0];
        const edge = this.edges[snap.edgeIndex];
        const ll = worldToLonLat({ x: snap.point[0], z: snap.point[1] });
        const result: RoadSnap = {
            edgeId: edge.id,
            offsetM: snap.offsetM,
            point: { x: snap.point[0], z: snap.point[1] },
            distanceM: snap.distanceM,
            roadClass: edge.roadClass,
            lon: ll.lon,
            lat: ll.lat
        };
        if (edge.ref !== undefined) result.ref = edge.ref;
        if (edge.name !== undefined) result.name = edge.name;
        return result;
    }

    /** Perpendicular distance from a world point to a route geometry polyline (metres). */
    distanceToRouteM(point: WorldPoint, geometry: [number, number][]): number {
        return distanceToRouteM(point, geometry);
    }

    /** Remaining route distance from the point's closest position on the route. */
    remainingDistanceM(route: RouteProgressInput, point: WorldPoint): number {
        return remainingDistanceM(route, point);
    }

    private resolveTargetCandidates(to: WorldPoint | RouteTarget, avoidTolls: boolean): EdgeSnapCandidate[] {
        if (isWorldPoint(to)) {
            return this.snapCandidates(to, avoidTolls, SNAP_TIE_TOLERANCE_M, SNAP_TIE_LIMIT);
        }
        if ('poiId' in to) {
            const poi = this.poiById.get(to.poiId);
            if (!poi) return [];
            const edgeIndex = this.edgeIndexById.get(poi.accessEdgeId);
            if (edgeIndex !== undefined && !(avoidTolls && this.edges[edgeIndex].toll)) {
                const edge = this.edges[edgeIndex];
                const rawOffset =
                    typeof poi.accessOffsetM === 'number' && Number.isFinite(poi.accessOffsetM) ? poi.accessOffsetM : 0;
                const offsetM = clamp(rawOffset, 0, edge.lengthM);
                return [
                    {
                        edgeIndex,
                        offsetM,
                        segIndex: -1,
                        point: pointOnEdge(edge, offsetM),
                        distanceM: 0
                    }
                ];
            }
            if (!Number.isFinite(poi.lon) || !Number.isFinite(poi.lat)) return [];
            const world = lonLatToWorld(poi.lon, poi.lat);
            return this.snapCandidates(world, avoidTolls, SNAP_TIE_TOLERANCE_M, SNAP_TIE_LIMIT);
        }
        if ('placeId' in to) {
            const place = this.placeById.get(to.placeId);
            if (!place || !Number.isFinite(place.lon) || !Number.isFinite(place.lat)) return [];
            return this.snapCandidates(
                lonLatToWorld(place.lon, place.lat),
                avoidTolls,
                SNAP_TIE_TOLERANCE_M,
                SNAP_TIE_LIMIT
            );
        }
        if ('exitId' in to) {
            const exit = this.exitById.get(to.exitId);
            if (!exit) return [];
            const nodeIdx = this.nodeIndexById.get(exit.nodeId);
            if (nodeIdx === undefined) return [];
            return this.snapCandidates(
                { x: this.nodeX[nodeIdx], z: this.nodeZ[nodeIdx] },
                avoidTolls,
                SNAP_TIE_TOLERANCE_M,
                SNAP_TIE_LIMIT
            );
        }
        if ('edgeId' in to) {
            const edgeIndex = this.edgeIndexById.get(to.edgeId);
            if (edgeIndex === undefined) return [];
            const edge = this.edges[edgeIndex];
            if (avoidTolls && edge.toll) return [];
            const rawOffset = to.offsetM ?? 0;
            const offsetM = clamp(Number.isFinite(rawOffset) ? rawOffset : 0, 0, edge.lengthM);
            return [
                {
                    edgeIndex,
                    offsetM,
                    segIndex: -1,
                    point: pointOnEdge(edge, offsetM),
                    distanceM: 0
                }
            ];
        }
        if ('point' in to) {
            return this.snapCandidates(to.point, avoidTolls, SNAP_TIE_TOLERANCE_M, SNAP_TIE_LIMIT);
        }
        return [];
    }

    private snapCandidates(
        point: WorldPoint,
        avoidTolls: boolean,
        toleranceM: number,
        limit: number
    ): EdgeSnapCandidate[] {
        if (!isFiniteWorldPoint(point) || this.segments.length === 0 || limit <= 0) return [];

        const visited: number[] = [];
        const cx = Math.floor(point.x / GRID_CELL_M);
        const cz = Math.floor(point.z / GRID_CELL_M);
        const farX = cx < this.gridMinCX ? this.gridMinCX - cx : cx > this.gridMaxCX ? cx - this.gridMaxCX : 0;
        const farZ = cz < this.gridMinCZ ? this.gridMinCZ - cz : cz > this.gridMaxCZ ? cz - this.gridMaxCZ : 0;

        if (Math.max(farX, farZ) > GRID_FAR_CELLS) {
            for (let i = 0; i < this.segments.length; i++) visited.push(i);
        } else {
            this.snapStamp = (this.snapStamp + 1) >>> 0;
            if (this.snapStamp === 0) {
                this.segVisitStamp.fill(0);
                this.snapStamp = 1;
            }
            const stamp = this.snapStamp;
            const visitStamp = this.segVisitStamp;
            let bestDistance = Infinity;
            const visitCell = (cellX: number, cellZ: number): void => {
                const bucket = this.gridCells.get(`${cellX}:${cellZ}`);
                if (!bucket) return;
                for (const segIdx of bucket) {
                    if (visitStamp[segIdx] === stamp) continue;
                    visitStamp[segIdx] = stamp;
                    visited.push(segIdx);
                    const seg = this.segments[segIdx];
                    if (avoidTolls && this.edges[seg.edgeIndex].toll) continue;
                    const projection = projectPointToSegment(point.x, point.z, seg);
                    if (projection.distanceM < bestDistance) bestDistance = projection.distanceM;
                }
            };

            const maxR = Math.max(
                Math.abs(cx - this.gridMinCX),
                Math.abs(cx - this.gridMaxCX),
                Math.abs(cz - this.gridMinCZ),
                Math.abs(cz - this.gridMaxCZ)
            );
            for (let r = 0; r <= maxR; r++) {
                if (r === 0) {
                    visitCell(cx, cz);
                } else {
                    for (let x = cx - r; x <= cx + r; x++) {
                        visitCell(x, cz - r);
                        visitCell(x, cz + r);
                    }
                    for (let z = cz - r + 1; z <= cz + r - 1; z++) {
                        visitCell(cx - r, z);
                        visitCell(cx + r, z);
                    }
                }
                if (bestDistance + toleranceM <= r * GRID_CELL_M) break;
            }
        }

        let best = Infinity;
        const raw: RawSnap[] = [];
        for (const segIdx of visited) {
            const seg = this.segments[segIdx];
            const edge = this.edges[seg.edgeIndex];
            if (avoidTolls && edge.toll) continue;
            const projection = projectPointToSegment(point.x, point.z, seg);
            const geomDistance = seg.geomStart + projection.t * seg.geomLen;
            let offsetM = edge.geomLen > 0 ? (geomDistance / edge.geomLen) * edge.lengthM : 0;
            if (geomDistance <= 1e-6) offsetM = 0;
            else if (edge.geomLen - geomDistance <= 1e-6) offsetM = edge.lengthM;
            offsetM = clamp(offsetM, 0, edge.lengthM);
            raw.push({
                edgeIndex: seg.edgeIndex,
                segIndex: seg.segIndex,
                t: projection.t,
                x: projection.x,
                z: projection.z,
                distanceM: projection.distanceM,
                offsetM
            });
            if (projection.distanceM < best) best = projection.distanceM;
        }
        if (raw.length === 0) return [];

        const limitDistance = best + toleranceM + 1e-9;
        const byEdge = new Map<number, RawSnap>();
        for (const snap of raw) {
            if (snap.distanceM > limitDistance) continue;
            const existing = byEdge.get(snap.edgeIndex);
            if (
                !existing ||
                snap.distanceM < existing.distanceM - 1e-12 ||
                (Math.abs(snap.distanceM - existing.distanceM) <= 1e-12 &&
                    (snap.segIndex < existing.segIndex || (snap.segIndex === existing.segIndex && snap.t < existing.t)))
            ) {
                byEdge.set(snap.edgeIndex, snap);
            }
        }

        const sorted = [...byEdge.values()].sort((a, b) => {
            if (Math.abs(a.distanceM - b.distanceM) > 1e-9) return a.distanceM - b.distanceM;
            if (a.edgeIndex !== b.edgeIndex) return a.edgeIndex - b.edgeIndex;
            if (a.segIndex !== b.segIndex) return a.segIndex - b.segIndex;
            return a.t - b.t;
        });

        const result: EdgeSnapCandidate[] = [];
        for (const snap of sorted.slice(0, limit)) {
            result.push({
                edgeIndex: snap.edgeIndex,
                offsetM: snap.offsetM,
                segIndex: snap.segIndex,
                point: [snap.x, snap.z],
                distanceM: snap.distanceM
            });
        }
        return result;
    }

    private runPairPlan(
        start: EdgeSnapCandidate,
        goal: EdgeSnapCandidate,
        avoidTolls: boolean,
        penalties: Map<number, number> | null
    ): PairPlan | null {
        const startEdge = this.edges[start.edgeIndex];
        const goalEdge = this.edges[goal.edgeIndex];

        if (start.edgeIndex === goal.edgeIndex) {
            const diff = goal.offsetM - start.offsetM;
            if (Math.abs(diff) <= SAME_POINT_EPS_M) {
                return { spans: [], pathEdges: [], distanceM: 0, durationS: 0, direct: true };
            }
            if (diff > 0 && start.offsetM > EPS_M && goal.offsetM < startEdge.lengthM - EPS_M) {
                return {
                    spans: [{ edgeIndex: start.edgeIndex, fromM: start.offsetM, toM: goal.offsetM }],
                    pathEdges: [],
                    distanceM: diff,
                    durationS: diff / startEdge.speedMps,
                    direct: true
                };
            }
        }

        let startNode: number;
        let startSpan: RouteSpan | null = null;
        if (start.offsetM <= EPS_M) {
            startNode = startEdge.fromIndex;
        } else if (startEdge.lengthM - start.offsetM <= EPS_M) {
            startNode = startEdge.toIndex;
        } else {
            startNode = startEdge.toIndex;
            startSpan = { edgeIndex: start.edgeIndex, fromM: start.offsetM, toM: startEdge.lengthM };
        }

        let goalNode: number;
        let goalSpan: RouteSpan | null = null;
        if (goal.offsetM <= EPS_M) {
            goalNode = goalEdge.fromIndex;
        } else if (goalEdge.lengthM - goal.offsetM <= EPS_M) {
            goalNode = goalEdge.toIndex;
        } else {
            goalNode = goalEdge.fromIndex;
            goalSpan = { edgeIndex: goal.edgeIndex, fromM: 0, toM: goal.offsetM };
        }

        const path = this.aStar(startNode, goalNode, avoidTolls, penalties);
        if (path === null) return null;

        const spans: RouteSpan[] = [];
        if (startSpan) spans.push(startSpan);
        for (const edgeIndex of path) {
            const edge = this.edges[edgeIndex];
            if (edge.lengthM > 0) spans.push({ edgeIndex, fromM: 0, toM: edge.lengthM });
        }
        if (goalSpan) spans.push(goalSpan);

        let distanceM = 0;
        let durationS = 0;
        for (const span of spans) {
            const dist = span.toM - span.fromM;
            if (dist <= 0) continue;
            distanceM += dist;
            durationS += dist / this.edges[span.edgeIndex].speedMps;
        }

        return {
            spans,
            pathEdges: path,
            distanceM,
            durationS,
            direct: path.length === 0
        };
    }

    private aStar(
        startNode: number,
        goalNode: number,
        avoidTolls: boolean,
        penalties: Map<number, number> | null
    ): number[] | null {
        if (startNode === goalNode) return [];
        const nodeCount = this.nodeX.length;

        let dist = this.dist;
        let prevEdge = this.prevEdge;
        let prevNode = this.prevNode;
        let distStamp = this.distStamp;
        let closedStamp = this.closedStamp;
        if (
            dist === null ||
            prevEdge === null ||
            prevNode === null ||
            distStamp === null ||
            closedStamp === null ||
            dist.length < nodeCount
        ) {
            dist = new Float64Array(nodeCount);
            prevEdge = new Int32Array(nodeCount);
            prevNode = new Int32Array(nodeCount);
            distStamp = new Uint32Array(nodeCount);
            closedStamp = new Uint32Array(nodeCount);
            this.dist = dist;
            this.prevEdge = prevEdge;
            this.prevNode = prevNode;
            this.distStamp = distStamp;
            this.closedStamp = closedStamp;
            this.searchStamp = 0;
        }

        this.searchStamp = (this.searchStamp + 1) >>> 0;
        if (this.searchStamp === 0) {
            distStamp.fill(0);
            closedStamp.fill(0);
            this.searchStamp = 1;
        }
        const stamp = this.searchStamp;

        const heapNodes = this.heapNodes;
        const heapF = this.heapF;
        heapNodes.length = 0;
        heapF.length = 0;

        const nodeX = this.nodeX;
        const nodeZ = this.nodeZ;
        const goalX = nodeX[goalNode];
        const goalZ = nodeZ[goalNode];
        const invMaxSpeed = 1 / this.maxSpeedMps;

        dist[startNode] = 0;
        distStamp[startNode] = stamp;
        prevNode[startNode] = -1;
        prevEdge[startNode] = -1;
        heapPush(
            heapNodes,
            heapF,
            startNode,
            Math.hypot(nodeX[startNode] - goalX, nodeZ[startNode] - goalZ) * invMaxSpeed
        );

        while (heapNodes.length > 0) {
            const u = heapPop(heapNodes, heapF);
            if (closedStamp[u] === stamp) continue;
            closedStamp[u] = stamp;
            if (u === goalNode) {
                const path: number[] = [];
                let current = goalNode;
                while (current !== startNode) {
                    const edgeIndex = prevEdge[current];
                    if (edgeIndex < 0) return null;
                    path.push(edgeIndex);
                    current = prevNode[current];
                }
                path.reverse();
                return path;
            }

            const gU = dist[u];
            const outgoing = this.adjacency[u];
            for (const edgeIndex of outgoing) {
                const edge = this.edges[edgeIndex];
                if (avoidTolls && edge.toll) continue;
                const v = edge.toIndex;
                if (closedStamp[v] === stamp) continue;
                let factor = 1;
                if (penalties) {
                    const penalty = penalties.get(edgeIndex);
                    if (penalty !== undefined) factor = penalty;
                }
                const g = gU + (edge.lengthM / edge.speedMps) * factor;
                const existing = distStamp[v] === stamp ? dist[v] : Infinity;
                if (g < existing - 1e-12) {
                    dist[v] = g;
                    distStamp[v] = stamp;
                    prevEdge[v] = edgeIndex;
                    prevNode[v] = u;
                    const h = Math.hypot(nodeX[v] - goalX, nodeZ[v] - goalZ) * invMaxSpeed;
                    heapPush(heapNodes, heapF, v, g + h);
                }
            }
        }

        return null;
    }

    private computeAlternatives(
        primary: PairPlan,
        start: EdgeSnapCandidate,
        goal: EdgeSnapCandidate,
        avoidTolls: boolean,
        count: number
    ): RouteAlternative[] {
        const result: RouteAlternative[] = [];
        if (count <= 0 || primary.direct) return result;

        const penalties = new Map<number, number>();
        const acceptedSignatures = new Set<string>([this.spansSignature(primary.spans)]);
        const acceptedSpans: RouteSpan[][] = [primary.spans];
        const maxAttempts = count * ALT_ATTEMPTS_PER_ROUTE + 2;

        for (let attempt = 0; attempt < maxAttempts && result.length < count; attempt++) {
            for (const spans of acceptedSpans) {
                for (const span of spans) {
                    const previous = penalties.get(span.edgeIndex) ?? 1;
                    penalties.set(span.edgeIndex, Math.min(1e6, previous * ALT_PENALTY_FACTOR));
                }
            }
            const alternative = this.runPairPlan(start, goal, avoidTolls, penalties);
            if (!alternative) break;
            const signature = this.spansSignature(alternative.spans);
            if (acceptedSignatures.has(signature)) break;
            acceptedSignatures.add(signature);
            acceptedSpans.push(alternative.spans);

            const details = this.buildRouteDetails(alternative.spans);
            result.push({
                distanceM: details.distanceM,
                durationS: details.durationS,
                geometry: details.geometry,
                edges: this.spansToEdgeSpans(alternative.spans),
                steps: details.steps,
                exits: details.exits
            });
        }

        return result;
    }

    private spansSignature(spans: RouteSpan[]): string {
        return spans
            .map((span) => {
                const edge = this.edges[span.edgeIndex];
                return `${edge.id}:${span.fromM.toFixed(2)}:${span.toM.toFixed(2)}`;
            })
            .join('|');
    }

    private spansToEdgeSpans(spans: RouteSpan[]): RouteEdgeSpan[] {
        const result: RouteEdgeSpan[] = [];
        for (const span of spans) {
            const edge = this.edges[span.edgeIndex];
            const fromM = clamp(span.fromM, 0, edge.lengthM);
            const toM = clamp(span.toM, 0, edge.lengthM);
            if (toM - fromM <= 1e-6) continue;
            result.push({ edgeId: edge.id, fromM, toM });
        }
        return result;
    }

    private buildRouteDetails(spans: RouteSpan[]): RouteDetails {
        const legs: GuidanceLeg[] = [];
        const geometry: [number, number][] = [];
        let distanceM = 0;
        let durationS = 0;

        for (const span of spans) {
            const edge = this.edges[span.edgeIndex];
            const fromM = clamp(span.fromM, 0, edge.lengthM);
            const toM = clamp(span.toM, 0, edge.lengthM);
            const dist = toM - fromM;
            if (dist <= 1e-6) continue;
            const slice = sliceEdgeGeometry(edge, fromM, toM);
            if (slice.length === 0) continue;
            appendGeometry(geometry, slice);
            distanceM += dist;
            durationS += dist / edge.speedMps;
            legs.push({
                edge,
                fromM,
                toM,
                distanceM: dist,
                slice,
                startHeading: headingFromSlice(slice, true, edge),
                endHeading: headingFromSlice(slice, false, edge),
                startPoint: slice[0],
                endPoint: slice[slice.length - 1]
            });
        }

        const guidance = buildGuidance(legs, this.guidanceContext);
        return {
            distanceM,
            durationS,
            geometry,
            steps: guidance.steps,
            exits: guidance.exits
        };
    }
}
