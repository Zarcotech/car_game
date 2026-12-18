import type { CorridorExit, CorridorRoadClass } from '../../data/contracts/austinCorridor.ts';

import { polylineLengthM, projectPointToRoute } from './geometry.ts';
import type { RouteExitInfo, RouteStep, StepManeuver } from './types.ts';

const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

const EXIT_PROXIMITY_M = 150;
const STRAIGHT_MAX_RAD = 20 * DEG2RAD;
const SLIGHT_MAX_RAD = 45 * DEG2RAD;
const SAME_ROAD_MAX_RAD = 75 * DEG2RAD;
const RAMP_ABSORB_MAX_RAD = 110 * DEG2RAD;
const FORK_MIN_RAD = 7 * DEG2RAD;

const COMPASS_8 = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'] as const;
const COMPASS_4 = ['N', 'E', 'S', 'W'] as const;

const LINK_OR_RAMP: ReadonlySet<CorridorRoadClass> = new Set<CorridorRoadClass>([
    'motorway_link',
    'trunk_link',
    'primary_link',
    'ramp'
]);

const MERGE_TARGETS: ReadonlySet<CorridorRoadClass> = new Set<CorridorRoadClass>([
    'motorway',
    'trunk',
    'primary',
    'secondary'
]);

const FREEWAY_CLASSES: ReadonlySet<CorridorRoadClass> = new Set<CorridorRoadClass>(['motorway', 'trunk']);
const HIGHWAY_BRANCH_CLASSES: ReadonlySet<CorridorRoadClass> = new Set<CorridorRoadClass>([
    'motorway',
    'motorway_link',
    'trunk',
    'trunk_link'
]);

const NUMBERED_HIGHWAY_REF = /^(?:I|IH|US|TX|SH|RM|FM|SS|Loop|Spur)[-\s]?\d+[A-Za-z]?$/i;
const DIRECTION_SUFFIX = /\b(North|Northeast|East|Southeast|South|Southwest|West|Northwest)\s*$/i;

export interface GuidanceEdge {
    id: number;
    from: number;
    to: number;
    roadClass: CorridorRoadClass;
    ref?: string;
    name?: string;
    lengthM: number;
}

export interface GuidanceLeg {
    edge: GuidanceEdge;
    fromM: number;
    toM: number;
    distanceM: number;
    slice: [number, number][];
    startHeading: number;
    endHeading: number;
    startPoint: [number, number];
    endPoint: [number, number];
}

export interface GuidanceNodePosition {
    world: [number, number];
    lon: number;
    lat: number;
}

export interface GuidanceContext {
    exits: readonly CorridorExit[];
    nodePosition(nodeId: number): GuidanceNodePosition | null;
}

export interface GuidanceResult {
    steps: RouteStep[];
    exits: RouteExitInfo[];
}

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

function normalizeAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Converts a world-space heading (`atan2(dx, dz)`) to compass degrees (0 = north, clockwise). */
export function headingToCompassDeg(headingRad: number): number {
    const degrees = Math.atan2(Math.sin(headingRad), -Math.cos(headingRad)) * RAD2DEG;
    return ((degrees % 360) + 360) % 360;
}

function compass8Word(compassDeg: number): string {
    return COMPASS_8[Math.round(compassDeg / 45) % 8];
}

function compass4Letter(compassDeg: number): (typeof COMPASS_4)[number] {
    return COMPASS_4[Math.round(compassDeg / 90) % 4];
}

function baseRoadLabel(edge: GuidanceEdge): string {
    const ref = edge.ref?.trim();
    if (ref) return ref;
    const name = edge.name?.trim();
    if (name) return name;
    return 'the road';
}

function isNumberedHighwayRef(ref: string | undefined): boolean {
    return typeof ref === 'string' && NUMBERED_HIGHWAY_REF.test(ref.trim());
}

function showsCompassDirection(edge: GuidanceEdge): boolean {
    if (FREEWAY_CLASSES.has(edge.roadClass)) return true;
    if (LINK_OR_RAMP.has(edge.roadClass)) return directionWordFromName(edge.name) !== null;
    return isNumberedHighwayRef(edge.ref);
}

function directionWordFromName(name: string | undefined): string | null {
    if (!name) return null;
    const match = DIRECTION_SUFFIX.exec(name.trim());
    if (!match) return null;
    const word = match[1].toLowerCase();
    return word.charAt(0).toUpperCase() + word.slice(1);
}

/** Road label suitable for "onto/on ..." instructions, including compass direction where signed. */
function roadLabel(edge: GuidanceEdge, headingRad: number): string {
    const base = baseRoadLabel(edge);
    if (!showsCompassDirection(edge)) return base;
    const namedDirection = directionWordFromName(edge.name);
    if (namedDirection) return `${base} ${namedDirection}`;
    if (!Number.isFinite(headingRad)) return base;
    return `${base} ${compass8Word(headingToCompassDeg(headingRad))}`;
}

function roadIdentity(edge: GuidanceEdge): string {
    const base = (edge.ref?.trim() || edge.name?.trim() || '').toLowerCase();
    if (!base) return '';
    const group = FREEWAY_CLASSES.has(edge.roadClass) ? 'main' : LINK_OR_RAMP.has(edge.roadClass) ? 'link' : 'road';
    return `${group}:${base}`;
}

function isExitTransition(prev: GuidanceEdge, cur: GuidanceEdge): boolean {
    return prev.roadClass === 'motorway' && (cur.roadClass === 'motorway_link' || cur.roadClass === 'ramp');
}

function isMergeTransition(prev: GuidanceEdge, cur: GuidanceEdge): boolean {
    return LINK_OR_RAMP.has(prev.roadClass) && MERGE_TARGETS.has(cur.roadClass) && !LINK_OR_RAMP.has(cur.roadClass);
}

function isForkTransition(prev: GuidanceEdge, cur: GuidanceEdge): boolean {
    if (!HIGHWAY_BRANCH_CLASSES.has(prev.roadClass) || !HIGHWAY_BRANCH_CLASSES.has(cur.roadClass)) return false;
    const prevId = roadIdentity(prev);
    const curId = roadIdentity(cur);
    return prevId !== '' && curId !== '' && prevId !== curId;
}

function exitRampLabel(prev: GuidanceEdge, cur: GuidanceEdge, headingRad: number): string {
    const curRef = cur.ref?.trim();
    const prevRef = prev.ref?.trim();
    const curName = cur.name?.trim();
    if (curRef && curRef !== prevRef) return roadLabel(cur, headingRad);
    if (curName) return curName;
    return roadLabel(cur, headingRad);
}

function departInstruction(leg: GuidanceLeg): string {
    const edge = leg.edge;
    if (FREEWAY_CLASSES.has(edge.roadClass)) {
        return `Continue on ${roadLabel(edge, leg.startHeading)}`;
    }
    const direction = compass8Word(headingToCompassDeg(leg.startHeading)).toLowerCase();
    return `Head ${direction} on ${baseRoadLabel(edge)}`;
}

function makeStep(
    maneuver: StepManeuver,
    instruction: string,
    edge: GuidanceEdge,
    distanceM: number,
    at: [number, number],
    exitRef?: string
): RouteStep {
    const step: RouteStep = {
        maneuver,
        instruction,
        distanceM,
        at: [at[0], at[1]]
    };
    if (edge.ref !== undefined) step.roadRef = edge.ref;
    if (edge.name !== undefined) step.roadName = edge.name;
    if (exitRef !== undefined) step.exitRef = exitRef;
    return step;
}

function findExitForTransition(
    prevLeg: GuidanceLeg,
    curLeg: GuidanceLeg,
    context: GuidanceContext
): CorridorExit | null {
    if (!isExitTransition(prevLeg.edge, curLeg.edge)) return null;

    const transitionPoint = curLeg.startPoint;
    const prevCompass = compass4Letter(headingToCompassDeg(prevLeg.endHeading));
    const sharedNodeId = prevLeg.edge.to;

    let best: CorridorExit | null = null;
    let bestScore = Infinity;

    for (const exit of context.exits) {
        const nodePos = context.nodePosition(exit.nodeId);
        const edgeMatch = exit.edgeId === prevLeg.edge.id || exit.edgeId === curLeg.edge.id;
        const nodeMatch = exit.nodeId === sharedNodeId || exit.nodeId === curLeg.edge.to;
        let proximity = Infinity;
        if (nodePos) {
            proximity = Math.hypot(nodePos.world[0] - transitionPoint[0], nodePos.world[1] - transitionPoint[1]);
        }
        if (!edgeMatch && !nodeMatch && !(proximity <= EXIT_PROXIMITY_M)) continue;

        let score = 0;
        score += nodeMatch ? 0 : 4;
        score += edgeMatch ? 0 : 2;
        score += Math.min(proximity, 500) * 0.01;
        if (exit.direction) score += exit.direction === prevCompass ? -1.5 : 6;

        if (score < bestScore - 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && best !== null && exit.id < best.id)) {
            best = exit;
            bestScore = score;
        }
    }

    return best;
}

/**
 * Builds human-readable steps and the ordered list of route exits from the
 * traversed edge legs of a route. Pure function of geometry and road metadata.
 */
export function buildGuidance(legs: GuidanceLeg[], context: GuidanceContext): GuidanceResult {
    if (legs.length === 0) {
        return { steps: [], exits: [] };
    }

    const steps: RouteStep[] = [];
    const first = legs[0];
    let currentStep = makeStep('depart', departInstruction(first), first.edge, first.distanceM, first.startPoint);
    steps.push(currentStep);
    let absorbRampContinuation = false;

    for (let i = 1; i < legs.length; i++) {
        const prev = legs[i - 1];
        const cur = legs[i];
        const delta = normalizeAngle(cur.startHeading - prev.endHeading);
        const absDelta = Math.abs(delta);
        const at: [number, number] = [cur.startPoint[0], cur.startPoint[1]];

        if (isExitTransition(prev.edge, cur.edge)) {
            const matched = findExitForTransition(prev, cur, context);
            let instruction: string;
            let exitRef: string | undefined;
            if (matched) {
                exitRef = matched.ref;
                const toward = matched.destinations?.trim() || matched.name?.trim();
                instruction = toward ? `Take Exit ${matched.ref} toward ${toward}` : `Take Exit ${matched.ref}`;
            } else {
                instruction = `Take the exit onto ${exitRampLabel(prev.edge, cur.edge, cur.startHeading)}`;
            }
            currentStep = makeStep('exit', instruction, cur.edge, cur.distanceM, at, exitRef);
            steps.push(currentStep);
            absorbRampContinuation = true;
            continue;
        }

        if (isMergeTransition(prev.edge, cur.edge)) {
            const label = roadLabel(cur.edge, cur.startHeading);
            currentStep = makeStep('merge', `Merge onto ${label}`, cur.edge, cur.distanceM, at);
            steps.push(currentStep);
            absorbRampContinuation = false;
            continue;
        }

        if (isForkTransition(prev.edge, cur.edge) && absDelta >= FORK_MIN_RAD) {
            const side = delta >= 0 ? 'left' : 'right';
            const label = roadLabel(cur.edge, cur.startHeading);
            currentStep = makeStep('fork', `Keep ${side} onto ${label}`, cur.edge, cur.distanceM, at);
            steps.push(currentStep);
            absorbRampContinuation = false;
            continue;
        }

        // Continuing along a ramp after an exit stays part of the exit maneuver.
        if (absorbRampContinuation && LINK_OR_RAMP.has(prev.edge.roadClass) && absDelta < RAMP_ABSORB_MAX_RAD) {
            currentStep.distanceM += cur.distanceM;
            continue;
        }

        const prevIdentity = roadIdentity(prev.edge);
        const curIdentity = roadIdentity(cur.edge);
        if (prevIdentity !== '' && prevIdentity === curIdentity && absDelta < SAME_ROAD_MAX_RAD) {
            currentStep.distanceM += cur.distanceM;
            continue;
        }

        const label = roadLabel(cur.edge, cur.startHeading);
        let maneuver: StepManeuver;
        let instruction: string;
        if (absDelta < STRAIGHT_MAX_RAD) {
            maneuver = 'straight';
            instruction = `Continue on ${label}`;
        } else if (absDelta < SLIGHT_MAX_RAD) {
            if (delta > 0) {
                maneuver = 'slight-left';
                instruction = `Slight left onto ${label}`;
            } else {
                maneuver = 'slight-right';
                instruction = `Slight right onto ${label}`;
            }
        } else if (delta > 0) {
            maneuver = 'turn-left';
            instruction = `Turn left onto ${label}`;
        } else {
            maneuver = 'turn-right';
            instruction = `Turn right onto ${label}`;
        }

        currentStep = makeStep(maneuver, instruction, cur.edge, cur.distanceM, at);
        steps.push(currentStep);
        absorbRampContinuation = false;
    }

    const last = legs[legs.length - 1];
    steps.push({
        maneuver: 'arrive',
        instruction: 'Arrive at destination',
        distanceM: 0,
        at: [last.endPoint[0], last.endPoint[1]]
    });

    return {
        steps,
        exits: collectRouteExits(legs, context)
    };
}

function collectRouteExits(legs: GuidanceLeg[], context: GuidanceContext): RouteExitInfo[] {
    if (context.exits.length === 0) return [];

    const alongStart: number[] = [];
    let accumulated = 0;
    for (const leg of legs) {
        alongStart.push(accumulated);
        accumulated += leg.distanceM;
    }

    const found: RouteExitInfo[] = [];

    for (const exit of context.exits) {
        const nodePos = context.nodePosition(exit.nodeId);
        if (!nodePos) continue;

        let distanceAlong: number | null = null;

        // 1) The exit's motorway carriageway edge is traversed.
        for (let i = 0; i < legs.length; i++) {
            const leg = legs[i];
            if (leg.edge.id !== exit.edgeId) continue;
            let alongInLeg: number | null = null;
            if (exit.nodeId === leg.edge.to) {
                const offset = leg.edge.lengthM;
                if (offset >= leg.fromM - 0.5 && offset <= leg.toM + 0.5) {
                    alongInLeg = clamp(offset - leg.fromM, 0, leg.distanceM);
                }
            } else if (exit.nodeId === leg.edge.from) {
                const offset = 0;
                if (offset >= leg.fromM - 0.5 && offset <= leg.toM + 0.5) {
                    alongInLeg = clamp(offset - leg.fromM, 0, leg.distanceM);
                }
            } else {
                const projection = projectPointToRoute({ x: nodePos.world[0], z: nodePos.world[1] }, leg.slice);
                if (projection.distanceM <= EXIT_PROXIMITY_M) {
                    const total = polylineLengthM(leg.slice);
                    const fraction = total > 0 ? clamp(projection.alongM / total, 0, 1) : 0;
                    alongInLeg = fraction * leg.distanceM;
                }
            }
            if (alongInLeg !== null) {
                distanceAlong = alongStart[i] + alongInLeg;
                break;
            }
        }

        // 2) Fallback: the route visits the exit node along a motorway leg
        // (e.g. the route used a parallel carriageway/express lane).
        if (distanceAlong === null) {
            for (let i = 0; i < legs.length; i++) {
                const leg = legs[i];
                if (leg.edge.roadClass !== 'motorway') continue;
                if (exit.nodeId === leg.edge.to && Math.abs(leg.toM - leg.edge.lengthM) <= 1e-3) {
                    if (exit.direction && exit.direction !== compass4Letter(headingToCompassDeg(leg.endHeading))) {
                        continue;
                    }
                    distanceAlong = alongStart[i] + leg.distanceM;
                    break;
                }
                if (exit.nodeId === leg.edge.from && Math.abs(leg.fromM) <= 1e-3) {
                    if (exit.direction && exit.direction !== compass4Letter(headingToCompassDeg(leg.startHeading))) {
                        continue;
                    }
                    distanceAlong = alongStart[i];
                    break;
                }
            }
        }

        if (distanceAlong === null) continue;

        const info: RouteExitInfo = {
            id: exit.id,
            ref: exit.ref,
            edgeId: exit.edgeId,
            nodeId: exit.nodeId,
            world: [nodePos.world[0], nodePos.world[1]],
            lon: nodePos.lon,
            lat: nodePos.lat,
            distanceM: distanceAlong
        };
        if (exit.name !== undefined) info.name = exit.name;
        if (exit.destinations !== undefined) info.destinations = exit.destinations;
        if (exit.direction !== undefined) info.direction = exit.direction;
        found.push(info);
    }

    found.sort((a, b) => {
        if (a.distanceM !== b.distanceM) return a.distanceM - b.distanceM;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return found;
}
