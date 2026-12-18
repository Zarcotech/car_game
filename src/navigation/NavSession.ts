import type { AustinCorridorPack, CorridorPoi } from '../data/contracts/austinCorridor.ts';
import { CorridorSearch } from '../search/CorridorSearch.ts';
import type { SearchResult } from '../search/CorridorSearch.ts';

import { lonLatToWorld, worldPointDistance } from './geo/worldProjection.ts';
import type { WorldPoint } from './geo/worldProjection.ts';
import { projectPointToRoute } from './routing/geometry.ts';
import { RoutePlanner, distanceToRouteM } from './routing/RoutePlanner.ts';
import type {
    RouteAlternative,
    RouteExitInfo,
    RoutePlanOptions,
    RouteStep,
    RouteSuccess,
    RouteTarget
} from './routing/types.ts';

export type NavStatus = 'idle' | 'navigating' | 'arrived' | 'no-route';

export interface NavUpcomingExit {
    ref: string;
    name?: string;
    destinations?: string;
    distanceM: number;
    world: [number, number];
}

export interface NavGuidance {
    maneuver: RouteStep['maneuver'];
    instruction: string;
    distanceM: number;
    roadRef?: string;
    roadName?: string;
    exitRef?: string;
}

export interface NavRouteOption {
    distanceM: number;
    durationS: number;
    geometry: [number, number][];
    label: string;
}

export interface NavSnapshot {
    status: NavStatus;
    destinationTitle: string | null;
    destinationWorld: [number, number] | null;
    destinationPoiId: number | null;
    routeRevision: number;
    selectedAlternative: number;
    routeGeometry: [number, number][];
    routeOptions: NavRouteOption[];
    totalDistanceM: number;
    remainingDistanceM: number;
    remainingDurationS: number;
    progressFraction: number;
    currentInstruction: NavGuidance | null;
    nextInstruction: NavGuidance | null;
    upcomingExit: NavUpcomingExit | null;
    exits: RouteExitInfo[];
    offRoute: boolean;
    distanceToRouteM: number;
    arrived: boolean;
    message: string | null;
}

export interface NavSessionOptions {
    /** Off-route distance threshold before rerouting (metres). */
    offRouteThresholdM?: number;
    /** Sustained off-route time before rerouting (seconds). */
    offRouteDelayS?: number;
    /** Arrival radius (metres). */
    arrivalRadiusM?: number;
    /** Reroute cooldown (seconds). */
    rerouteCooldownS?: number;
}

interface ActiveRoute {
    data: RouteSuccess;
    target: RouteTarget;
    destinationTitle: string;
    destinationWorld: [number, number];
    destinationPoiId: number | null;
}

function stepStartDistances(steps: RouteStep[]): number[] {
    const starts: number[] = [];
    let cumulative = 0;
    for (const step of steps) {
        starts.push(cumulative);
        cumulative += step.distanceM;
    }
    return starts;
}

function toOption(route: RouteSuccess | RouteAlternative, label: string): NavRouteOption {
    return {
        distanceM: route.distanceM,
        durationS: route.durationS,
        geometry: route.geometry,
        label
    };
}

function formatDuration(seconds: number): string {
    const mins = Math.max(1, Math.round(seconds / 60));
    if (mins < 60) {
        return `${mins} min`;
    }
    const hours = Math.floor(mins / 60);
    const rest = mins % 60;
    return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

export class NavSession {
    readonly planner: RoutePlanner;
    readonly search: CorridorSearch;
    private readonly pack: AustinCorridorPack;
    private readonly poiById: Map<number, CorridorPoi>;
    private readonly poiWorldById: Map<number, { x: number; z: number }>;
    private readonly offRouteThresholdM: number;
    private readonly offRouteDelayS: number;
    private readonly arrivalRadiusM: number;
    private readonly rerouteCooldownSecs: number;

    private active: ActiveRoute | null = null;
    private alternativeIndex = 0;
    private routeRevision = 0;
    private offRouteTimeS = 0;
    private rerouteCooldownRemainingS = 0;
    private status: NavStatus = 'idle';
    private message: string | null = null;
    private snapshot: NavSnapshot;
    private lastPlayer: WorldPoint | null = null;

    constructor(pack: AustinCorridorPack, options: NavSessionOptions = {}) {
        this.pack = pack;
        this.planner = new RoutePlanner(pack);
        this.search = new CorridorSearch(pack);
        this.poiById = new Map(pack.pois.map((poi) => [poi.id, poi]));
        this.poiWorldById = new Map(pack.pois.map((poi) => [poi.id, lonLatToWorld(poi.lon, poi.lat)]));
        this.offRouteThresholdM = options.offRouteThresholdM ?? 45;
        this.offRouteDelayS = options.offRouteDelayS ?? 1.6;
        this.arrivalRadiusM = options.arrivalRadiusM ?? 28;
        this.rerouteCooldownSecs = options.rerouteCooldownS ?? 4;
        this.snapshot = this.buildSnapshot(null, null, 0, false, 0);
    }

    searchPlaces(query: string, near: WorldPoint, limit = 8): SearchResult[] {
        return this.search.search(query, { near, limit });
    }

    getPoi(poiId: number): CorridorPoi | null {
        return this.poiById.get(poiId) ?? null;
    }

    /** Returns nearest POI plus distance within `maxDistanceM` (HUD proximity / fuel lot). */
    getNearestPoiWithDistance(point: WorldPoint, maxDistanceM: number): { poi: CorridorPoi; distanceM: number } | null {
        let best: { poi: CorridorPoi; distanceM: number } | null = null;
        for (const [id, world] of this.poiWorldById) {
            const dist = Math.hypot(world.x - point.x, world.z - point.z);
            if (dist <= maxDistanceM && (!best || dist < best.distanceM)) {
                const poi = this.poiById.get(id);
                if (poi) {
                    best = { poi, distanceM: dist };
                }
            }
        }
        return best;
    }

    /** Returns the nearest POI within `maxDistanceM` of a world point (for map clicks). */
    getNearestPoi(point: WorldPoint, maxDistanceM: number): CorridorPoi | null {
        let best: CorridorPoi | null = null;
        let bestDist = maxDistanceM;
        for (const [id, world] of this.poiWorldById) {
            const dist = Math.hypot(world.x - point.x, world.z - point.z);
            if (dist <= bestDist) {
                bestDist = dist;
                best = this.poiById.get(id) ?? null;
            }
        }
        return best;
    }

    /** Resolves a search result id and plans a route from `from` to it. */
    planToResult(resultId: string, title: string, from: WorldPoint, options: RoutePlanOptions = {}): boolean {
        const target = this.search.resolveDestination(resultId);
        if (!target) {
            this.fail('Destination not found');
            return false;
        }
        return this.planToTarget(target, title, from, options);
    }

    planToWorld(point: WorldPoint, title: string, from: WorldPoint, options: RoutePlanOptions = {}): boolean {
        return this.planToTarget({ point }, title, from, options);
    }

    planToPoi(poiId: number, from: WorldPoint, options: RoutePlanOptions = {}): boolean {
        const poi = this.poiById.get(poiId);
        const title = poi ? poi.name : `POI ${poiId}`;
        return this.planToTarget({ poiId }, title, from, options);
    }

    clear(): void {
        this.active = null;
        this.alternativeIndex = 0;
        this.status = 'idle';
        this.message = null;
        this.offRouteTimeS = 0;
        this.snapshot = this.buildSnapshot(null, null, 0, false, 0);
    }

    selectAlternative(index: number): boolean {
        if (!this.active) {
            return false;
        }
        const options = [this.active.data, ...this.active.data.alternatives];
        if (index < 0 || index >= options.length) {
            return false;
        }
        this.alternativeIndex = index;
        this.routeRevision += 1;
        this.offRouteTimeS = 0;
        this.rerouteCooldownRemainingS = 0;
        if (this.lastPlayer) {
            this.update(this.lastPlayer, 0);
        }
        return true;
    }

    /** Called every frame with the player's logical (anchor) world position. */
    update(player: WorldPoint, dt: number): NavSnapshot {
        this.lastPlayer = player;
        const stepDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.25) : 0;
        if (this.rerouteCooldownRemainingS > 0) {
            this.rerouteCooldownRemainingS = Math.max(0, this.rerouteCooldownRemainingS - stepDt);
        }
        if (!this.active) {
            this.snapshot = this.buildSnapshot(null, null, 0, false, 0);
            return this.snapshot;
        }
        const route = this.selectedRoute(this.active);
        const projection = projectPointToRoute(player, route.geometry);
        const alongM = projection.alongM;
        const remainingM = Math.max(0, route.distanceM - alongM);
        const destDistance = worldPointDistance(player, {
            x: this.active.destinationWorld[0],
            z: this.active.destinationWorld[1]
        });

        // Arrival requires actually being near the destination or the route end
        // (not merely projected ahead from a lateral detour).
        const nearRouteEnd =
            remainingM <= this.arrivalRadiusM && projection.distanceM <= Math.max(this.arrivalRadiusM, 35);
        if (destDistance <= this.arrivalRadiusM || nearRouteEnd) {
            this.status = 'arrived';
            this.offRouteTimeS = 0;
            this.snapshot = this.buildSnapshot(this.active, route, alongM, false, projection.distanceM);
            return this.snapshot;
        }
        this.status = 'navigating';

        // Off-route detection + reroute.
        const offRoute = projection.distanceM > this.offRouteThresholdM;
        if (offRoute) {
            this.offRouteTimeS += stepDt;
            if (this.offRouteTimeS >= this.offRouteDelayS && this.rerouteCooldownRemainingS <= 0) {
                this.reroute(player, route);
            }
        } else {
            this.offRouteTimeS = 0;
        }

        const currentActive = this.active;
        const currentRoute = this.selectedRoute(currentActive);
        const currentProjection =
            offRoute && this.routeRevision > 0 ? projectPointToRoute(player, currentRoute.geometry) : projection;
        this.snapshot = this.buildSnapshot(
            currentActive,
            currentRoute,
            currentProjection.alongM,
            projection.distanceM > this.offRouteThresholdM,
            projection.distanceM
        );
        return this.snapshot;
    }

    getSnapshot(): NavSnapshot {
        return this.snapshot;
    }

    private planToTarget(target: RouteTarget, title: string, from: WorldPoint, options: RoutePlanOptions): boolean {
        const planOptions: RoutePlanOptions = {
            alternatives: options.alternatives ?? 2,
            avoidTolls: options.avoidTolls ?? false
        };
        const result = this.planner.plan(from, target, planOptions);
        if (!result.ok) {
            this.fail(result.reason === 'SAME_POINT' ? 'You are already at this destination' : 'No route found');
            return false;
        }
        const destinationWorld = this.resolveDestinationWorld(target, result);
        const poiId = this.resolvePoiId(target);
        this.active = {
            data: result,
            target,
            destinationTitle: title,
            destinationWorld,
            destinationPoiId: poiId
        };
        this.alternativeIndex = 0;
        this.routeRevision += 1;
        this.offRouteTimeS = 0;
        this.rerouteCooldownRemainingS = 0;
        this.status = 'navigating';
        this.message = null;
        this.lastPlayer = from;
        this.snapshot = this.buildSnapshot(this.active, this.selectedRoute(this.active), 0, false, 0);
        return true;
    }

    private fail(message: string): void {
        this.active = null;
        this.status = 'no-route';
        this.message = message;
        this.snapshot = this.buildSnapshot(null, null, 0, false, 0);
        this.snapshot.message = message;
    }

    private reroute(player: WorldPoint, previous: RouteSuccess): void {
        if (!this.active) {
            return;
        }
        const result = this.planner.plan(player, this.active.target, {
            alternatives: Math.max(2, previous.alternatives.length),
            avoidTolls: false
        });
        if (!result.ok) {
            this.status = 'no-route';
            this.message = 'No route available from current position';
            return;
        }
        this.active = {
            ...this.active,
            data: result,
            destinationWorld: this.resolveDestinationWorld(this.active.target, result)
        };
        this.alternativeIndex = 0;
        this.routeRevision += 1;
        this.offRouteTimeS = 0;
        this.rerouteCooldownRemainingS = this.rerouteCooldownSecs;
        this.status = 'navigating';
        this.message = null;
    }

    private selectedRoute(active: ActiveRoute): RouteSuccess {
        if (this.alternativeIndex <= 0 || this.alternativeIndex > active.data.alternatives.length) {
            return active.data;
        }
        const alt = active.data.alternatives[this.alternativeIndex - 1];
        return { ...active.data, ...alt, ok: true, alternatives: active.data.alternatives };
    }

    private resolveDestinationWorld(target: RouteTarget, route: RouteSuccess): [number, number] {
        if ('poiId' in target) {
            const poi = this.poiById.get(target.poiId);
            if (poi) {
                const world = route.geometry[route.geometry.length - 1];
                return world;
            }
        }
        if ('exitId' in target) {
            const exit = this.pack.exits.find((candidate) => candidate.id === target.exitId);
            if (exit) {
                const edge = this.pack.edges.find((candidate) => candidate.id === exit.edgeId);
                if (edge && edge.shape.length > 0) {
                    const ll = edge.shape[edge.shape.length - 1];
                    const worldGeo = route.geometry[route.geometry.length - 1];
                    return worldGeo ?? [ll[0], ll[1]];
                }
            }
        }
        if ('point' in target) {
            const last = route.geometry[route.geometry.length - 1];
            return last ?? [target.point.x, target.point.z];
        }
        const last = route.geometry[route.geometry.length - 1];
        return last ?? [0, 0];
    }

    private resolvePoiId(target: RouteTarget): number | null {
        if ('poiId' in target) {
            return target.poiId;
        }
        return null;
    }

    private buildSnapshot(
        active: ActiveRoute | null,
        route: RouteSuccess | null,
        alongM: number,
        offRoute: boolean,
        distanceToRoute: number
    ): NavSnapshot {
        if (!active || !route) {
            return {
                status: this.status,
                destinationTitle: active?.destinationTitle ?? null,
                destinationWorld: active?.destinationWorld ?? null,
                destinationPoiId: active?.destinationPoiId ?? null,
                routeRevision: this.routeRevision,
                selectedAlternative: this.alternativeIndex,
                routeGeometry: [],
                routeOptions: [],
                totalDistanceM: 0,
                remainingDistanceM: 0,
                remainingDurationS: 0,
                progressFraction: 0,
                currentInstruction: null,
                nextInstruction: null,
                upcomingExit: null,
                exits: [],
                offRoute: false,
                distanceToRouteM: distanceToRoute,
                arrived: false,
                message: this.message
            };
        }

        const routeOptions: NavRouteOption[] = [
            toOption(route, 'Primary'),
            ...route.alternatives.map((alt, index) =>
                toOption(alt, index === 0 ? 'Alternative' : `Alternative ${index + 1}`)
            )
        ];
        const arrived = this.status === 'arrived';
        const remainingM = arrived ? 0 : Math.max(0, route.distanceM - alongM);
        const progressFraction = arrived
            ? 1
            : route.distanceM > 0
              ? Math.min(1, Math.max(0, alongM / route.distanceM))
              : 0;
        const durationPerMeter = route.distanceM > 0 ? route.durationS / route.distanceM : 0;
        const remainingDurationS = arrived ? 0 : remainingM * durationPerMeter;

        const starts = stepStartDistances(route.steps);
        let stepIndex = route.steps.length - 1;
        for (let i = 0; i < route.steps.length; i++) {
            const end = starts[i] + route.steps[i].distanceM;
            if (alongM < end) {
                stepIndex = i;
                break;
            }
        }
        const toGuidance = (index: number): NavGuidance | null => {
            if (index < 0 || index >= route.steps.length) {
                return null;
            }
            const step = route.steps[index];
            return {
                maneuver: step.maneuver,
                instruction: step.instruction,
                distanceM: Math.max(0, starts[index] + step.distanceM - alongM),
                roadRef: step.roadRef,
                roadName: step.roadName,
                exitRef: step.exitRef
            };
        };
        // Skip zero-distance arrive step as "current" until we are near arrival.
        let currentIndex = stepIndex;
        const remainingForStep = starts[stepIndex] + route.steps[stepIndex].distanceM - alongM;
        if (
            route.steps[stepIndex].maneuver === 'arrive' ||
            (route.steps[stepIndex].distanceM > 0 && remainingForStep <= 0)
        ) {
            currentIndex = Math.min(route.steps.length - 1, stepIndex + 1);
        }
        const currentInstruction = toGuidance(currentIndex);
        let nextIndex = currentIndex + 1;
        while (nextIndex < route.steps.length && route.steps[nextIndex].maneuver === 'arrive') {
            nextIndex += 1;
        }
        const nextInstruction = toGuidance(nextIndex);

        let upcomingExit: NavUpcomingExit | null = null;
        for (const exit of route.exits) {
            if (exit.distanceM >= alongM + 10) {
                upcomingExit = {
                    ref: exit.ref,
                    name: exit.name,
                    destinations: exit.destinations,
                    distanceM: exit.distanceM - alongM,
                    world: exit.world
                };
                break;
            }
        }

        return {
            status: arrived ? 'arrived' : this.status,
            destinationTitle: active.destinationTitle,
            destinationWorld: active.destinationWorld,
            destinationPoiId: active.destinationPoiId,
            routeRevision: this.routeRevision,
            selectedAlternative: this.alternativeIndex,
            routeGeometry: route.geometry,
            routeOptions,
            totalDistanceM: route.distanceM,
            remainingDistanceM: remainingM,
            remainingDurationS,
            progressFraction,
            currentInstruction,
            nextInstruction,
            upcomingExit,
            exits: route.exits,
            offRoute,
            distanceToRouteM: distanceToRoute,
            arrived,
            message: this.message
        };
    }
}

export { distanceToRouteM, formatDuration };
