import type { CorridorEdge } from '../../data/contracts/austinCorridor.ts';

import { clipPolylineToZ, makeRng, nearestOnPolyline, pointAtDistance } from './austinGeo.ts';
import type { AustinCorridorContext, PlacedEdge, PlacedPoi, OverpassSpec, WorldPoint } from './austinGeo.ts';
import type { ChunkGeometry, Vec3 } from './austinGeometry.ts';
import type { AustinMaterials } from './austinMaterials.ts';

/**
 * World-content builders for one corridor chunk: road ribbons + markings +
 * guardrails from the pack edges, POI sites (fuel, travel centers, hotels,
 * restaurants, ...), connector overpasses, and deterministic decoration
 * (trees, scrub, streetlights, distant mesas). Everything is visual-only and
 * merged into the chunk's material buckets.
 */

const MARK_Y = 0.012;
const DASH_Y = 0.016;
const APRON_Y = -0.004;
const RAD2DEG = 180 / Math.PI;

function laneWidthFor(edge: CorridorEdge): number {
    return edge.roadClass === 'motorway' || edge.roadClass === 'motorway_link' || edge.roadClass === 'ramp' ? 3.7 : 3.5;
}

function shoulderWidthFor(edge: CorridorEdge): number {
    switch (edge.roadClass) {
        case 'motorway':
            return 2.6;
        case 'frontage':
            return 1.5;
        case 'ramp':
        case 'motorway_link':
            return 0.8;
        default:
            return 1.2;
    }
}

function halfWidthFor(edge: CorridorEdge): number {
    return shoulderWidthFor(edge) + (edge.lanes * laneWidthFor(edge)) / 2;
}

/** Roads, shoulders, markings and guardrails for every edge in a chunk. */
export function buildChunkRoads(
    ctx: AustinCorridorContext,
    chunkIndex: number,
    geom: ChunkGeometry,
    mats: AustinMaterials
): void {
    const { z0, z1 } = ctx.chunkZRange(chunkIndex);
    const clipZ0 = z0 - 90;
    const clipZ1 = z1 + 90;
    const allMotorway = ctx.sbCarriageway.concat(ctx.nbCarriageway);

    for (const edgeId of ctx.edgesByChunk[chunkIndex]) {
        const placed = ctx.edgesById.get(edgeId);
        if (!placed || !isDrivenEdge(placed)) {
            continue;
        }
        const edge = placed.edge;
        const half = halfWidthFor(edge);
        const shoulder = shoulderWidthFor(edge);
        const runs = clipPolylineToZ(placed.pts, clipZ0, clipZ1);
        for (const pts of runs) {
            // Surface.
            geom.addRibbon(mats.asphalt, pts, -half, half, 0);
            // Shoulders (mainline carriageways only).
            if (edge.roadClass === 'motorway') {
                geom.addRibbon(mats.shoulder, pts, -(half + 0.6), -(half - shoulder), -0.008);
                geom.addRibbon(mats.shoulder, pts, half - shoulder, half + 0.6, -0.008);
            }
            // Edge lines.
            const edgeIn = half - shoulder - 0.1;
            if (edge.oneway && edge.lanes >= 2) {
                geom.addRibbon(mats.lineAmber, pts, -edgeIn - 0.15, -edgeIn, MARK_Y);
                geom.addRibbon(mats.lineWhite, pts, edgeIn, edgeIn + 0.15, MARK_Y);
            } else if (edge.oneway) {
                geom.addRibbon(mats.lineWhite, pts, -edgeIn - 0.15, -edgeIn, MARK_Y);
                geom.addRibbon(mats.lineWhite, pts, edgeIn, edgeIn + 0.15, MARK_Y);
            } else {
                geom.addRibbon(mats.lineWhite, pts, -edgeIn - 0.15, -edgeIn, MARK_Y);
                geom.addRibbon(mats.lineWhite, pts, edgeIn, edgeIn + 0.15, MARK_Y);
                geom.addRibbon(mats.lineAmber, pts, -0.09, 0.09, MARK_Y);
            }
            // Dashed lane dividers.
            if (edge.oneway && edge.roadClass === 'motorway') {
                const lane = laneWidthFor(edge);
                for (let k = 1; k < edge.lanes; k++) {
                    const x = -(half - shoulder) + k * lane;
                    geom.addRibbon(mats.laneDash, pts, x - 0.08, x + 0.08, DASH_Y);
                }
            } else if (edge.oneway && edge.lanes >= 2) {
                geom.addRibbon(mats.laneDash, pts, -0.08, 0.08, DASH_Y);
            }
            // Guardrails: both sides of the mainline; outer side of frontage.
            if (edge.roadClass === 'motorway') {
                for (const side of [-1, 1]) {
                    geom.addWall(mats.guardrail, pts, side * (half + 1.1), 0.55, 0.43);
                    addRailPosts(geom, mats, pts, side * (half + 1.1));
                }
            } else if (edge.roadClass === 'frontage') {
                const mid = pts[Math.floor(pts.length / 2)];
                const hit = nearestOnPolyline(allMotorway, mid);
                if (Number.isFinite(hit.dist) && hit.dist < 200) {
                    const r = rightAt(pts, Math.floor(pts.length / 2));
                    if (Math.abs(r.x) > 0.5) {
                        const side = (mid.x > hit.point.x ? 1 : -1) * Math.sign(r.x);
                        geom.addWall(mats.guardrail, pts, side * (half + 0.8), 0.55, 0.43);
                        addRailPosts(geom, mats, pts, side * (half + 0.8));
                    }
                }
            }
        }
    }

    // Grass belt under the whole chunk band.
    let xMin = Number.POSITIVE_INFINITY;
    let xMax = Number.NEGATIVE_INFINITY;
    for (const edgeId of ctx.edgesByChunk[chunkIndex]) {
        const placed = ctx.edgesById.get(edgeId);
        if (!placed) {
            continue;
        }
        for (const p of placed.pts) {
            xMin = Math.min(xMin, p.x);
            xMax = Math.max(xMax, p.x);
        }
    }
    if (Number.isFinite(xMin)) {
        geom.addBox(
            mats.grass,
            { x: (xMin + xMax) / 2, y: -0.13, z: (z0 + z1) / 2 },
            { x: (xMax - xMin) / 2 + 45, y: 0.11, z: 4000 / 2 + 45 }
        );
    }
}

function isDrivenEdge(placed: PlacedEdge): boolean {
    return placed.edge.lanes > 0 && placed.pts.length > 1;
}

function rightAt(pts: WorldPoint[], i: number): WorldPoint {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    return { x: -dz / len, z: dx / len };
}

function addRailPosts(geom: ChunkGeometry, mats: AustinMaterials, pts: WorldPoint[], offset: number): void {
    let acc = 0;
    let nextPost = 22;
    for (let i = 1; i < pts.length; i++) {
        const segLen = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        while (nextPost <= acc + segLen) {
            const t = (nextPost - acc) / segLen;
            const r = rightAt(pts, i - 1);
            geom.addBox(
                mats.poleDark,
                {
                    x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t + r.x * offset,
                    y: 0.42,
                    z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t + r.z * offset
                },
                { x: 0.08, y: 0.42, z: 0.08 }
            );
            nextPost += 45;
        }
        acc += segLen;
    }
}

/** Concrete overpass for a primary cross-street over the southbound lanes. */
export function addOverpass(geom: ChunkGeometry, mats: AustinMaterials, spec: OverpassSpec): void {
    const yaw = spec.yawDeg;
    const yawRad = (yaw * Math.PI) / 180;
    // Deck-local axes: forward f = deck direction, lateral xhat ⊥ f.
    const fx = Math.sin(yawRad);
    const fz = Math.cos(yawRad);
    const xx = Math.cos(yawRad);
    const xz = -Math.sin(yawRad);
    const at = spec.at;
    const put = (lat: number, fwd: number, y: number): Vec3 => ({
        x: at.x + xx * lat + fx * fwd,
        y,
        z: at.z + xz * lat + fz * fwd
    });
    geom.addBox(mats.concrete, put(0, 0, 7.1), { x: 16, y: 0.35, z: 7 }, yaw);
    for (const side of [-1, 1]) {
        geom.addBox(mats.concrete, put(side * 13.5, 0, 3.3), { x: 0.9, y: 3.3, z: 2.2 }, yaw);
        geom.addBox(mats.concrete, put(side * 13.5, 0, 0.5), { x: 1.4, y: 0.5, z: 3 }, yaw);
    }
    geom.addBox(mats.concrete, put(-3, 0, 6.45), { x: 0.5, y: 0.4, z: 7 }, yaw);
    geom.addBox(mats.concrete, put(3, 0, 6.45), { x: 0.5, y: 0.4, z: 7 }, yaw);
    geom.addBox(mats.concrete, put(0, -6.8, 7.95), { x: 16, y: 0.5, z: 0.2 }, yaw);
    geom.addBox(mats.concrete, put(0, 6.8, 7.95), { x: 16, y: 0.5, z: 0.2 }, yaw);
}

/**
 * Roadside POI site: driveway apron from the frontage access point, parking
 * lot and category-specific buildings/props. All visual-only (no colliders).
 */
export function addPoiSite(geom: ChunkGeometry, mats: AustinMaterials, placed: PlacedPoi): void {
    const { access, site, large } = placed;
    const dx = access.x - site.x;
    const dz = access.z - site.z;
    const len = Math.hypot(dx, dz) || 1;
    const f = { x: dx / len, z: dz / len }; // toward the road
    const r = { x: f.z, z: -f.x }; // right of f
    const yaw = Math.atan2(f.x, f.z) * RAD2DEG;
    const put = (u: number, v: number, y: number): Vec3 => ({
        x: site.x + f.x * u + r.x * v,
        y,
        z: site.z + f.z * u + r.z * v
    });

    // Driveway from the frontage to the lot.
    geom.addRibbon(mats.asphalt, [access, site], -5, 5, APRON_Y);
    // Parking apron.
    const lotHalf = large ? 30 : 15;
    geom.addBox(mats.asphalt, put(lotHalf * 0.5, 0, APRON_Y), { x: lotHalf, y: 0.02, z: lotHalf * 0.7 }, yaw);

    if (placed.poi.category === 'parking') {
        addLotLights(geom, mats, put, yaw, 3, 12);
        return;
    }
    if (placed.poi.category === 'rest_area') {
        addRestArea(geom, mats, put, yaw);
        return;
    }
    if (large) {
        addTravelCenter(geom, mats, put, yaw);
        return;
    }
    switch (placed.poi.category) {
        case 'fuel':
            addFuelStation(geom, mats, put, yaw, 7, 6, false);
            break;
        case 'convenience':
            addFuelStation(geom, mats, put, yaw, 4.5, 3.5, true);
            break;
        case 'restaurant':
            addRestaurant(geom, mats, put, yaw);
            break;
        case 'hotel':
            addHotel(geom, mats, put, yaw);
            break;
        case 'grocery':
            addRetail(geom, mats, put, yaw, 10, 3.2, 7);
            break;
        case 'repair':
            addRepairShop(geom, mats, put, yaw);
            break;
        case 'dealership':
            addDealership(geom, mats, put, yaw);
            break;
        default:
            addRetail(geom, mats, put, yaw, 7, 2.8, 5);
            break;
    }
}

type Put = (u: number, v: number, y: number) => Vec3;

function addLotLights(
    geom: ChunkGeometry,
    mats: AustinMaterials,
    put: Put,
    yaw: number,
    count: number,
    spread: number
): void {
    for (let i = 0; i < count; i++) {
        const v = ((i % 2 === 0 ? -1 : 1) * spread) / 2;
        const u = i < 2 ? -2 : 6;
        geom.addBox(mats.poleDark, put(u, v, 3), { x: 0.1, y: 3, z: 0.1 }, yaw);
        geom.addBox(mats.lampGlow, put(u, v, 6.1), { x: 0.5, y: 0.1, z: 0.25 }, yaw);
    }
}

function addFuelStation(
    geom: ChunkGeometry,
    mats: AustinMaterials,
    put: Put,
    yaw: number,
    canopyHalf: number,
    storeHalf: number,
    withStoreSign: boolean
): void {
    // Canopy, columns, pumps.
    geom.addBox(mats.roofDark, put(3, 0, 4.6), { x: canopyHalf + 1, y: 0.25, z: canopyHalf * 0.8 }, yaw);
    for (const su of [-1, 1]) {
        for (const sv of [-1, 1]) {
            geom.addBox(
                mats.poleDark,
                put(3 + su * canopyHalf * 0.8, sv * canopyHalf * 0.5, 2.3),
                { x: 0.2, y: 2.3, z: 0.2 },
                yaw
            );
        }
    }
    geom.addBox(mats.concrete, put(3, 0, 0.09), { x: canopyHalf, y: 0.09, z: canopyHalf * 0.6 }, yaw);
    for (const sv of [-1, 0, 1]) {
        if (sv === 0 && canopyHalf < 6) {
            continue;
        }
        geom.addBox(mats.cladding, put(3, sv * canopyHalf * 0.45, 0.85), { x: 0.35, y: 0.75, z: 0.55 }, yaw);
        geom.addBox(mats.cladding, put(3 + 1.2, sv * canopyHalf * 0.45, 0.85), { x: 0.35, y: 0.75, z: 0.55 }, yaw);
    }
    // Store.
    geom.addBox(
        mats.facadeRetail,
        put(-storeHalf - 2, 0, storeHalf * 0.72),
        { x: storeHalf, y: storeHalf * 0.52, z: storeHalf * 0.65 },
        yaw
    );
    geom.addBox(
        mats.roofDark,
        put(-storeHalf - 2, 0, storeHalf * 1.05 + 0.2),
        { x: storeHalf + 0.2, y: 0.12, z: storeHalf * 0.65 + 0.2 },
        yaw
    );
    // Roadside sign + price board.
    geom.addBox(mats.poleDark, put(lotSignU(storeHalf), 4, 2.4), { x: 0.15, y: 2.4, z: 0.15 }, yaw);
    geom.addBox(mats.gasFascia, put(lotSignU(storeHalf), 4, 5.2), { x: 2, y: 0.7, z: 0.08 }, yaw);
    geom.addBox(mats.poleDark, put(lotSignU(storeHalf) + 3.4, 4, 1.1), { x: 0.1, y: 1.1, z: 0.1 }, yaw);
    geom.addBox(mats.gasPrice, put(lotSignU(storeHalf) + 3.4, 4, 2.5), { x: 1.1, y: 0.6, z: 0.06 }, yaw);
    if (withStoreSign) {
        geom.addBox(
            mats.gasFascia,
            put(-storeHalf - 2, 0, storeHalf * 1.28),
            { x: storeHalf * 0.8, y: 0.5, z: 0.08 },
            yaw
        );
    }
}

function lotSignU(storeHalf: number): number {
    return storeHalf * 0.6 + 12;
}

function addTravelCenter(geom: ChunkGeometry, mats: AustinMaterials, put: Put, yaw: number): void {
    // Big diesel canopy with three islands.
    geom.addBox(mats.roofDark, put(8, 0, 5), { x: 13, y: 0.3, z: 9 }, yaw);
    for (const su of [-1, 1]) {
        for (const sv of [-1, 1]) {
            geom.addBox(mats.poleDark, put(8 + su * 10, sv * 6.5, 2.4), { x: 0.24, y: 2.4, z: 0.24 }, yaw);
        }
    }
    geom.addBox(mats.concrete, put(8, 0, 0.09), { x: 12, y: 0.09, z: 7.5 }, yaw);
    for (const sv of [-1, 0, 1]) {
        geom.addBox(mats.cladding, put(8, sv * 7, 0.9), { x: 0.35, y: 0.8, z: 0.6 }, yaw);
        geom.addBox(mats.cladding, put(9.4, sv * 7, 0.9), { x: 0.35, y: 0.8, z: 0.6 }, yaw);
    }
    // Large travel-center store.
    geom.addBox(mats.facadeRetail, put(-16, 0, 3.6), { x: 10, y: 3.6, z: 6.5 }, yaw);
    geom.addBox(mats.roofDark, put(-16, 0, 7.5), { x: 10.4, y: 0.15, z: 6.8 }, yaw);
    // Truck parking pad row.
    for (let i = 0; i < 5; i++) {
        geom.addBox(mats.concrete, put(-2, -20 + i * 4.6, 0.02), { x: 7, y: 0.02, z: 2.1 }, yaw);
    }
    addLotLights(geom, mats, put, yaw, 6, 20);
    // Roadside sign.
    geom.addBox(mats.poleDark, put(20, 4, 3), { x: 0.2, y: 3, z: 0.2 }, yaw);
    geom.addBox(mats.gasFascia, put(20, 4, 6.6), { x: 3, y: 1.1, z: 0.08 }, yaw);
    geom.addBox(mats.gasPrice, put(20, 4, 2.1), { x: 1.4, y: 0.7, z: 0.06 }, yaw);
}

function addRestaurant(geom: ChunkGeometry, mats: AustinMaterials, put: Put, yaw: number): void {
    geom.addBox(mats.facadeRetail, put(-5, 0, 2.2), { x: 5.5, y: 2.2, z: 2.6 }, yaw);
    geom.addBox(mats.roofDark, put(-5, 0, 4.6), { x: 5.8, y: 0.15, z: 2.9 }, yaw);
    geom.addBox(mats.window, put(-5, 0, 0.6), { x: 4.6, y: 0.6, z: 2.65 }, yaw);
    // Drive-thru menu board + ordering canopy stub.
    geom.addBox(mats.poleDark, put(2, 8, 1.2), { x: 0.08, y: 1.2, z: 0.08 }, yaw);
    geom.addBox(mats.cladding, put(2, 8, 1.5), { x: 0.7, y: 0.6, z: 0.08 }, yaw);
    geom.addBox(mats.roofDark, put(5, 4, 2.6), { x: 1.4, y: 0.12, z: 2.4 }, yaw);
    geom.addBox(mats.gasFascia, put(9, 4, 4.2), { x: 2.4, y: 1, z: 0.08 }, yaw);
    geom.addBox(mats.poleDark, put(9, 4, 2), { x: 0.14, y: 2, z: 0.14 }, yaw);
}

function addHotel(geom: ChunkGeometry, mats: AustinMaterials, put: Put, yaw: number): void {
    geom.addBox(mats.facadeMotel, put(-9, 0, 4.5), { x: 9, y: 4.5, z: 4 }, yaw);
    geom.addBox(mats.roofDark, put(-9, 0, 9.2), { x: 9.3, y: 0.2, z: 4.3 }, yaw);
    geom.addBox(mats.roofDark, put(-4.5, 0, 0.7), { x: 8, y: 0.12, z: 1 }, yaw);
    geom.addBox(mats.poleDark, put(8, 4, 2.6), { x: 0.16, y: 2.6, z: 0.16 }, yaw);
    geom.addBox(mats.gasFascia, put(8, 4, 5.6), { x: 2.4, y: 0.9, z: 0.08 }, yaw);
}

function addRetail(
    geom: ChunkGeometry,
    mats: AustinMaterials,
    put: Put,
    yaw: number,
    hx: number,
    hy: number,
    hz: number
): void {
    geom.addBox(mats.facadeRetail, put(-hz - 3, 0, hy), { x: hx, y: hy, z: hz }, yaw);
    geom.addBox(mats.roofDark, put(-hz - 3, 0, hy + 0.25), { x: hx + 0.3, y: 0.15, z: hz + 0.3 }, yaw);
    geom.addBox(mats.window, put(-hz + 3.02, 0, hy * 0.55), { x: hx * 0.6, y: hy * 0.55, z: 0.06 }, yaw);
    addLotLights(geom, mats, put, yaw, 4, 10);
}

function addRepairShop(geom: ChunkGeometry, mats: AustinMaterials, put: Put, yaw: number): void {
    geom.addBox(mats.facadeWarehouse, put(-7, 0, 2.5), { x: 6, y: 2.5, z: 4.5 }, yaw);
    geom.addBox(mats.roofDark, put(-7, 0, 5.2), { x: 6.3, y: 0.15, z: 4.8 }, yaw);
    for (const sv of [-2.6, 0, 2.6]) {
        geom.addBox(mats.cladding, put(-7 + 4.5 + 1.6, sv, 1.7), { x: 1.5, y: 1.7, z: 0.1 }, yaw);
    }
    addLotLights(geom, mats, put, yaw, 2, 6);
}

function addDealership(geom: ChunkGeometry, mats: AustinMaterials, put: Put, yaw: number): void {
    geom.addBox(mats.window, put(-6, 0, 2.6), { x: 4.5, y: 2.6, z: 3 }, yaw);
    geom.addBox(mats.roofDark, put(-6, 0, 5.4), { x: 4.8, y: 0.15, z: 3.3 }, yaw);
    geom.addBox(mats.facadeRetail, put(-6, 0, 4.9), { x: 1.4, y: 2.2, z: 1.2 }, yaw);
    // Display rows.
    for (let i = 0; i < 6; i++) {
        geom.addBox(mats.cladding, put(2 + (i % 3) * 6, i < 3 ? -6 : 6, 0.6), { x: 1, y: 0.55, z: 2.1 }, yaw);
    }
}

function addRestArea(geom: ChunkGeometry, mats: AustinMaterials, put: Put, yaw: number): void {
    // Picnic pavilion.
    geom.addBox(mats.roofDark, put(-4, 0, 3.4), { x: 6, y: 0.2, z: 4 }, yaw);
    for (const su of [-1, 1]) {
        for (const sv of [-1, 1]) {
            geom.addBox(mats.poleDark, put(-4 + su * 4.5, sv * 2.8, 1.6), { x: 0.16, y: 1.6, z: 0.16 }, yaw);
        }
    }
    for (let i = 0; i < 4; i++) {
        geom.addBox(mats.cladding, put(-4, -6 + i * 4, 0.45), { x: 1.6, y: 0.08, z: 0.7 }, yaw);
        geom.addBox(mats.cladding, put(-4, -6 + i * 4, 0.3), { x: 0.12, y: 0.3, z: 0.7 }, yaw);
    }
    addLotLights(geom, mats, put, yaw, 4, 12);
    geom.addBox(mats.poleDark, put(10, 4, 2.2), { x: 0.14, y: 2.2, z: 0.14 }, yaw);
    geom.addBox(mats.gasFascia, put(10, 4, 4.7), { x: 2, y: 0.8, z: 0.06 }, yaw);
}

/** Deterministic decoration: trees, scrub, streetlights and distant mesas. */
export function buildChunkDecor(
    ctx: AustinCorridorContext,
    chunkIndex: number,
    geom: ChunkGeometry,
    mats: AustinMaterials
): void {
    const rng = makeRng(0x5eed ^ Math.imul(chunkIndex + 1, 2654435761));
    const { z0, z1 } = ctx.chunkZRange(chunkIndex);
    let xMin = Number.POSITIVE_INFINITY;
    let xMax = Number.NEGATIVE_INFINITY;
    for (const edgeId of ctx.edgesByChunk[chunkIndex]) {
        const placed = ctx.edgesById.get(edgeId);
        if (!placed) {
            continue;
        }
        for (const p of placed.pts) {
            xMin = Math.min(xMin, p.x);
            xMax = Math.max(xMax, p.x);
        }
    }
    if (!Number.isFinite(xMin)) {
        return;
    }

    // Streetlights along the motorway carriageways present in this chunk.
    for (const edgeId of ctx.edgesByChunk[chunkIndex]) {
        const placed = ctx.edgesById.get(edgeId);
        if (!placed || placed.edge.roadClass !== 'motorway') {
            continue;
        }
        const half = halfWidthFor(placed.edge);
        const spacing = 140;
        for (let d = 70; d < placed.length; d += spacing) {
            const p = pointAtDistance(placed.pts, d);
            if (p.z < z0 - 20 || p.z > z1 + 20) {
                continue;
            }
            const r = rightAt(placed.pts, 1);
            const side = Math.floor(d / spacing) % 2 === 0 ? 1 : -1;
            const lat = side * (half + 2.4);
            const px = p.x + r.x * lat;
            const pz = p.z + r.z * lat;
            geom.addBox(mats.poleDark, { x: px, y: 5, z: pz }, { x: 0.13, y: 5, z: 0.13 });
            geom.addBox(
                mats.poleDark,
                { x: px - r.x * side * 1.1, y: 9.9, z: pz - r.z * side * 1.1 },
                { x: 1.1, y: 0.08, z: 0.08 }
            );
            geom.addBox(
                mats.lampGlow,
                { x: px - r.x * side * 2, y: 9.78, z: pz - r.z * side * 2 },
                { x: 0.7, y: 0.14, z: 0.34 }
            );
        }
    }

    // Trees on the verges.
    for (let i = 0; i < 12; i++) {
        const z = z0 + rng() * (z1 - z0);
        const west = rng() < 0.5;
        const x = west ? xMin - 14 - rng() * 55 : xMax + 14 + rng() * 55;
        const s = 0.8 + rng() * 0.6;
        geom.addLathe(
            mats.treeTrunk,
            [
                [0.15, 0],
                [0.12, 2.4 * s]
            ],
            6,
            { x, y: 0, z: z }
        );
        geom.addLathe(
            mats.treeFoliage,
            [
                [1.7 * s, 0],
                [1.1 * s, 1.5 * s],
                [0.05, 3 * s]
            ],
            7,
            { x, y: 2.1 * s, z: z }
        );
    }
    // Scrub.
    for (let i = 0; i < 10; i++) {
        const z = z0 + rng() * (z1 - z0);
        const west = rng() < 0.5;
        const x = west ? xMin - 10 - rng() * 40 : xMax + 10 + rng() * 40;
        const s = 0.7 + rng() * 0.8;
        geom.addLathe(
            mats.scrub,
            [
                [0.05, 0],
                [0.95, 0.4],
                [0.75, 0.85],
                [0.05, 1]
            ],
            7,
            { x, y: 0, z: z },
            s
        );
    }

    // Distant hill-country mesas.
    for (let i = 0; i < 2; i++) {
        const z = z0 + rng() * (z1 - z0);
        const west = rng() < 0.5;
        const x = west ? xMin - 420 - rng() * 260 : xMax + 420 + rng() * 260;
        const radius = 110 + rng() * 150;
        const height = 26 + rng() * 26;
        geom.addLathe(
            mats.mesa,
            [
                [radius * 0.75, 0],
                [radius, height * 0.45],
                [radius * 0.86, height * 0.8],
                [radius * 0.8, height]
            ],
            10,
            { x, y: 0, z }
        );
    }
}
