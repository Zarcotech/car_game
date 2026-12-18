import type { CorridorRoadClass } from '../../data/contracts/austinCorridor.ts';
import type { WorldPoint } from '../geo/worldProjection.ts';

/** One traversed portion of a directed corridor edge (metres along the edge). */
export interface RouteEdgeSpan {
    edgeId: number;
    fromM: number;
    toM: number;
}

export type StepManeuver =
    | 'depart'
    | 'straight'
    | 'slight-left'
    | 'turn-left'
    | 'slight-right'
    | 'turn-right'
    | 'exit'
    | 'merge'
    | 'fork'
    | 'arrive';

/** A single guidance instruction along a route. */
export interface RouteStep {
    maneuver: StepManeuver;
    instruction: string;
    roadRef?: string;
    roadName?: string;
    /** Route distance covered by this step before the next maneuver (metres). */
    distanceM: number;
    /** World-space position where the maneuver is executed: `[x, z]`. */
    at: [number, number];
    exitRef?: string;
}

/** Exit encountered along a route, ordered by distance from the route start. */
export interface RouteExitInfo {
    id: string;
    ref: string;
    name?: string;
    destinations?: string;
    direction?: 'N' | 'S' | 'E' | 'W';
    edgeId: number;
    nodeId: number;
    /** Exit node position in world metres `[x, z]`. */
    world: [number, number];
    lon: number;
    lat: number;
    /** Distance along the route from its start to the exit (metres). */
    distanceM: number;
}

/** A distinct alternative route summary (same shape as the primary route data). */
export interface RouteAlternative {
    distanceM: number;
    durationS: number;
    geometry: [number, number][];
    edges: RouteEdgeSpan[];
    steps: RouteStep[];
    exits: RouteExitInfo[];
}

export interface RouteSuccess {
    ok: true;
    distanceM: number;
    durationS: number;
    /** Route polyline in world metres: `[x, z]` pairs. */
    geometry: [number, number][];
    edges: RouteEdgeSpan[];
    steps: RouteStep[];
    /** Exits encountered along the route (taken or passed), ordered by distance. */
    exits: RouteExitInfo[];
    alternatives: RouteAlternative[];
}

export type RouteFailureReason = 'NO_ROUTE' | 'SAME_POINT';

export interface RouteFailure {
    ok: false;
    reason: RouteFailureReason;
}

export type RouteResult = RouteSuccess | RouteFailure;

/**
 * Non-coordinate destinations accepted by the planner. `poiId` snaps to the
 * POI's public access edge and offset; `edgeId` pins a point on an edge.
 */
export type RouteTarget =
    | { poiId: number }
    | { placeId: string }
    | { exitId: string }
    | { edgeId: number; offsetM?: number }
    | { point: WorldPoint };

export interface RoutePlanOptions {
    /** Exclude tolled edges from routing and snapping. */
    avoidTolls?: boolean;
    /** Number of additional distinct routes to compute (0 or omitted = none). */
    alternatives?: number;
}

/** Result of snapping an arbitrary world point onto the drivable network. */
export interface RoadSnap {
    edgeId: number;
    offsetM: number;
    /** Snapped point on the edge polyline. */
    point: WorldPoint;
    distanceM: number;
    roadClass: CorridorRoadClass;
    ref?: string;
    name?: string;
    lon: number;
    lat: number;
}

/** Closest point on a route polyline to a query point. */
export interface RouteProjection {
    point: [number, number];
    distanceM: number;
    /** Distance along the polyline from its start to the closest point (metres). */
    alongM: number;
    segmentIndex: number;
}

/** Minimal route shape needed by {@link remainingDistanceM}. */
export interface RouteProgressInput {
    distanceM: number;
    geometry: [number, number][];
}
