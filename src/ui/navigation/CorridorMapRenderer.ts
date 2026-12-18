import type {
    AustinCorridorPack,
    CorridorPoiCategory,
    CorridorRoadClass
} from '../../data/contracts/austinCorridor.ts';
import { lonLatToWorld } from '../../navigation/geo/worldProjection.ts';
import type { NavSnapshot } from '../../navigation/NavSession.ts';

export interface CorridorMapData {
    roads: { cls: CorridorRoadClass; points: [number, number][] }[];
    pois: { x: number; z: number; category: CorridorPoiCategory; name: string }[];
    places: { x: number; z: number; name: string; kind: string }[];
    exits: { x: number; z: number; ref: string; name?: string }[];
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export interface MapView {
    width: number;
    height: number;
    centerX: number;
    centerZ: number;
    /** Screen pixels per world metre. */
    scale: number;
}

export interface MapDrawOptions {
    player?: { x: number; z: number; headingDeg: number } | null;
    route?: NavSnapshot | null;
    destination?: [number, number] | null;
    start?: [number, number] | null;
    showLabels?: boolean;
    showPois?: boolean;
    showPlaces?: boolean;
    background?: 'dark' | 'transparent';
}

const ROAD_COLORS: Record<CorridorRoadClass, string> = {
    motorway: '#e0a43a',
    motorway_link: '#b88a45',
    trunk: '#d8b25e',
    trunk_link: '#c09a52',
    primary: '#b9c6d4',
    primary_link: '#a8b4c2',
    secondary: '#8fa0b4',
    tertiary: '#7b8da2',
    residential: '#6d7f93',
    service: '#627487',
    frontage: '#7d8fa3',
    ramp: '#9c885a'
};

const ROAD_WIDTH: Record<CorridorRoadClass, number> = {
    motorway: 4.2,
    motorway_link: 2.1,
    trunk: 3.2,
    trunk_link: 2,
    primary: 2.6,
    primary_link: 1.9,
    secondary: 2.1,
    tertiary: 1.7,
    residential: 1.5,
    service: 1.3,
    frontage: 1.8,
    ramp: 1.8
};

const POI_COLORS: Record<CorridorPoiCategory, string> = {
    fuel: '#ffb347',
    restaurant: '#ff7d6e',
    hotel: '#c79bff',
    grocery: '#6fe08f',
    convenience: '#5fd7d0',
    repair: '#e6d36a',
    dealership: '#8eb8ff',
    parking: '#93a4b8',
    rest_area: '#7de0b2',
    truck_stop: '#ffa25c',
    other: '#c0cbd8'
};

export function buildCorridorMapData(pack: AustinCorridorPack): CorridorMapData {
    const roads: CorridorMapData['roads'] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const track = (x: number, z: number): void => {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
    };
    for (const edge of pack.edges) {
        const points: [number, number][] = [];
        for (const [lon, lat] of edge.shape) {
            const world = lonLatToWorld(lon, lat);
            points.push([world.x, world.z]);
            track(world.x, world.z);
        }
        if (points.length >= 2) {
            roads.push({ cls: edge.roadClass, points });
        }
    }
    const pois = pack.pois.map((poi) => {
        const world = lonLatToWorld(poi.lon, poi.lat);
        track(world.x, world.z);
        return { x: world.x, z: world.z, category: poi.category, name: poi.name };
    });
    const places = pack.places.map((place) => {
        const world = lonLatToWorld(place.lon, place.lat);
        return { x: world.x, z: world.z, name: place.name, kind: place.kind };
    });
    const exits = pack.exits.map((exit) => {
        const node = pack.nodes.find((candidate) => candidate.id === exit.nodeId);
        const world = node ? lonLatToWorld(node.lon, node.lat) : { x: 0, z: 0 };
        return { x: world.x, z: world.z, ref: exit.ref, name: exit.name };
    });
    if (!Number.isFinite(minX)) {
        minX = -1000;
        maxX = 1000;
        minZ = -1000;
        maxZ = 1000;
    }
    return { roads, pois, places, exits, bounds: { minX, maxX, minZ, maxZ } };
}

function project(x: number, z: number, view: MapView): [number, number] {
    return [view.width / 2 + (x - view.centerX) * view.scale, view.height / 2 + (z - view.centerZ) * view.scale];
}

function drawPolyline(
    ctx: CanvasRenderingContext2D,
    points: [number, number][],
    view: MapView,
    color: string,
    width: number,
    alpha = 1
): void {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let started = false;
    for (const [x, z] of points) {
        const [sx, sy] = project(x, z, view);
        if (sx < -200 || sx > view.width + 200 || sy < -200 || sy > view.height + 200) {
            started = false;
            continue;
        }
        if (!started) {
            ctx.moveTo(sx, sy);
            started = true;
        } else {
            ctx.lineTo(sx, sy);
        }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
}

/** Draws the Austin corridor map (roads, POIs, places, route, player, destination). */
export function drawCorridorMap(
    ctx: CanvasRenderingContext2D,
    data: CorridorMapData,
    view: MapView,
    options: MapDrawOptions = {}
): void {
    const { width, height } = view;
    ctx.clearRect(0, 0, width, height);
    if (options.background !== 'transparent') {
        const bg = ctx.createLinearGradient(0, 0, width, height);
        bg.addColorStop(0, '#0c1a26');
        bg.addColorStop(1, '#0a141d');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, width, height);
    }

    // Subtle grid every 1 km.
    ctx.strokeStyle = 'rgba(95, 130, 160, 0.1)';
    ctx.lineWidth = 1;
    const minVisibleX = view.centerX - width / 2 / view.scale;
    const maxVisibleX = view.centerX + width / 2 / view.scale;
    const minVisibleZ = view.centerZ - height / 2 / view.scale;
    const maxVisibleZ = view.centerZ + height / 2 / view.scale;
    const gridStep = view.scale > 0.08 ? 500 : 2000;
    for (let gx = Math.floor(minVisibleX / gridStep) * gridStep; gx <= maxVisibleX; gx += gridStep) {
        const [sx] = project(gx, 0, view);
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, height);
        ctx.stroke();
    }
    for (let gz = Math.floor(minVisibleZ / gridStep) * gridStep; gz <= maxVisibleZ; gz += gridStep) {
        const [, sy] = project(0, gz, view);
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy);
        ctx.stroke();
    }

    // Roads: lower classes first, motorways on top.
    const order: CorridorRoadClass[] = [
        'service',
        'frontage',
        'residential',
        'tertiary',
        'secondary',
        'primary_link',
        'primary',
        'trunk_link',
        'trunk',
        'ramp',
        'motorway_link',
        'motorway'
    ];
    for (const cls of order) {
        const widthPx = Math.max(1, ROAD_WIDTH[cls] * Math.min(1.2, Math.max(0.55, view.scale / 0.08)));
        const color = view.scale < 0.012 && cls !== 'motorway' && cls !== 'trunk' ? '#4a6078' : ROAD_COLORS[cls];
        for (const road of data.roads) {
            if (road.cls === cls) {
                drawPolyline(ctx, road.points, view, color, widthPx, cls === 'motorway' ? 0.95 : 0.85);
            }
        }
    }

    // Alternative routes (when present) under primary route.
    const nav = options.route ?? null;
    if (nav && nav.routeOptions.length > 1) {
        nav.routeOptions.forEach((option, index) => {
            if (index === nav.selectedAlternative) return;
            drawPolyline(
                ctx,
                option.geometry,
                view,
                '#51687f',
                Math.max(2, 5 * Math.min(1.2, view.scale / 0.05)),
                0.75
            );
        });
    }
    if (nav && nav.routeGeometry.length >= 2) {
        drawPolyline(ctx, nav.routeGeometry, view, '#0b2233', 9, 0.65);
        drawPolyline(ctx, nav.routeGeometry, view, '#41b6e6', 5, 0.98);
    }

    // POIs.
    if (options.showPois !== false) {
        for (const poi of data.pois) {
            const [sx, sy] = project(poi.x, poi.z, view);
            if (sx < -10 || sx > width + 10 || sy < -10 || sy > height + 10) continue;
            const radius = poi.category === 'fuel' || poi.category === 'truck_stop' ? 4.5 : 3;
            ctx.beginPath();
            ctx.arc(sx, sy, radius, 0, Math.PI * 2);
            ctx.fillStyle = POI_COLORS[poi.category];
            ctx.fill();
            ctx.strokeStyle = 'rgba(8, 15, 22, 0.9)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
        }
    }

    // Exits (small ticks/labels at usable zoom).
    if (view.scale > 0.025) {
        ctx.font = '700 8px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const exit of data.exits) {
            const [sx, sy] = project(exit.x, exit.z, view);
            if (sx < 4 || sx > width - 4 || sy < 8 || sy > height - 8) continue;
            ctx.fillStyle = 'rgba(10, 20, 30, 0.85)';
            ctx.fillRect(sx - 12, sy - 6, 24, 12);
            ctx.fillStyle = '#f4f7fb';
            ctx.fillText(exit.ref, sx, sy + 0.5);
        }
    }

    // Places / city labels.
    if (options.showPlaces !== false) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const place of data.places) {
            const [sx, sy] = project(place.x, place.z, view);
            if (sx < 0 || sx > width || sy < 0 || sy > height) continue;
            const isCity = place.kind === 'city';
            const label = isCity ? place.name : place.name.replace(/^Exit\s+\d+[A-Z]?\s+—\s+/, '');
            ctx.font = isCity
                ? '800 11px Inter, ui-sans-serif, system-ui, sans-serif'
                : '600 9px Inter, ui-sans-serif, system-ui, sans-serif';
            ctx.fillStyle = isCity ? '#f4f7fb' : 'rgba(201, 220, 236, 0.8)';
            if (isCity) {
                ctx.beginPath();
                ctx.arc(sx, sy, 3, 0, Math.PI * 2);
                ctx.fillStyle = '#f4f7fb';
                ctx.fill();
                ctx.fillStyle = '#f4f7fb';
                ctx.fillText(label, sx + 7, sy);
            } else if (view.scale > 0.04) {
                ctx.fillText(label, sx + 5, sy);
            }
        }
    }

    // Start marker.
    if (options.start) {
        const [sx, sy] = project(options.start[0], options.start[1], view);
        if (sx > -20 && sx < width + 20 && sy > -20 && sy < height + 20) {
            ctx.fillStyle = '#f6c453';
            ctx.strokeStyle = '#0b141c';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(sx, sy, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        }
    }

    // Destination marker.
    const dest =
        options.destination ?? (nav?.destinationWorld ? [nav.destinationWorld[0], nav.destinationWorld[1]] : null);
    if (dest) {
        const [sx, sy] = project(dest[0], dest[1], view);
        if (sx > -20 && sx < width + 20 && sy > -20 && sy < height + 20) {
            ctx.fillStyle = '#ff5c7a';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(sx, sy, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#ff9eb0';
            ctx.font = '800 9px Inter, ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('DEST', sx, sy - 12);
        }
    }

    // Player arrow.
    if (options.player) {
        const [sx, sy] = project(options.player.x, options.player.z, view);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(Math.PI - (options.player.headingDeg * Math.PI) / 180);
        ctx.fillStyle = '#41b6e6';
        ctx.strokeStyle = '#eaf8ff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(7, 8);
        ctx.lineTo(0, 4);
        ctx.lineTo(-7, 8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }
}

export function fitCorridorView(data: CorridorMapData, width: number, height: number): MapView {
    const pad = 40;
    const spanX = Math.max(1, data.bounds.maxX - data.bounds.minX);
    const spanZ = Math.max(1, data.bounds.maxZ - data.bounds.minZ);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanZ);
    return {
        width,
        height,
        scale,
        centerX: (data.bounds.minX + data.bounds.maxX) / 2,
        centerZ: (data.bounds.minZ + data.bounds.maxZ) / 2
    };
}

export { project as projectToScreen };
