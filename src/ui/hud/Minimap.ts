import type { VehicleSnapshot } from '../../gameplay/vehicle/types.ts';
import { AUSTIN_ANCHOR, AUSTIN_TRACK_START_WORLD, formatAustinCoords } from '../../geo/austinAnchor.ts';
import { metersPerDegLat } from '../../geo/geodesy.ts';
import type { NavSnapshot } from '../../navigation/NavSession.ts';
import type { CorridorMapData } from '../navigation/CorridorMapRenderer.ts';
import { drawCorridorMap } from '../navigation/CorridorMapRenderer.ts';

const CANVAS_SIZE = 240;
const VIEW_RADIUS_M = 380;
const MAP_PX_PER_M = CANVAS_SIZE / (2 * VIEW_RADIUS_M);
const DEG2RAD = Math.PI / 180;

interface StreetLine {
    name: string;
    /** World Z (meters south of downtown anchor). */
    z: number;
}

const FRONTAGE_ROADS_M = [-46, 46];

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

function worldToMap(worldX: number, worldZ: number, playerX: number, playerZ: number): [number, number] {
    // North-up map: +X is east (right), +Z is south (down).
    return [CANVAS_SIZE / 2 + (worldX - playerX) * MAP_PX_PER_M, CANVAS_SIZE / 2 + (worldZ - playerZ) * MAP_PX_PER_M];
}

/** Downtown Austin street positions (world Z) derived from real latitude offsets. */
function realStreetZ(lat: number): number {
    return (AUSTIN_ANCHOR.lat - lat) * metersPerDegLat(AUSTIN_ANCHOR.lat);
}

// Re-derive cross street Z values from real latitude estimates so labels stay
// anchored to Austin's downtown grid; fallback to the schematic list above.
const AUSTIN_CROSS_STREETS: StreetLine[] = [
    { name: 'W 11th St', z: realStreetZ(30.2702) },
    { name: 'W 9th St', z: realStreetZ(30.2693) },
    { name: 'E 7th St', z: realStreetZ(30.2685) },
    { name: 'E 6th St', z: realStreetZ(30.2674) },
    { name: 'E 5th St', z: realStreetZ(30.2662) },
    { name: 'E Cesar Chavez St', z: realStreetZ(30.2638) }
];

export class Minimap {
    private readonly canvas: HTMLCanvasElement | null;
    private readonly coords: HTMLElement | null;
    private readonly panel: HTMLElement | null;
    private readonly ctx: CanvasRenderingContext2D | null;
    private readonly dpr: number;
    private corridorData: CorridorMapData | null = null;
    private corridorStart: [number, number] = [AUSTIN_TRACK_START_WORLD[0], AUSTIN_TRACK_START_WORLD[2]];

    constructor(doc: Document = document) {
        this.canvas = doc.getElementById('minimap-canvas') as HTMLCanvasElement | null;
        this.coords = doc.getElementById('minimap-coords');
        this.panel = doc.getElementById('minimap-panel');
        this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
        this.dpr = typeof window !== 'undefined' && window.devicePixelRatio > 1 ? 2 : 1;
        if (this.canvas) {
            this.canvas.width = CANVAS_SIZE * this.dpr;
            this.canvas.height = CANVAS_SIZE * this.dpr;
        }
    }

    show(): void {
        if (this.panel) {
            this.panel.hidden = false;
        }
    }

    /** Switches the minimap from the M1 schematic to the real Austin corridor pack. */
    configureCorridor(data: CorridorMapData, startX: number, startZ: number): void {
        this.corridorData = data;
        this.corridorStart = [startX, startZ];
    }

    update(snapshot: VehicleSnapshot, logical?: { x: number; z: number }, nav?: NavSnapshot | null): void {
        const lx = logical ? logical.x : snapshot.position[0];
        const lz = logical ? logical.z : snapshot.position[2];
        if (this.coords) {
            this.coords.textContent = formatAustinCoords(lx, lz);
        }
        if (!this.ctx || !this.canvas) {
            return;
        }
        const ctx = this.ctx;
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        if (this.corridorData) {
            const logicalPoint = logical
                ? { x: logical.x, z: logical.z }
                : { x: snapshot.position[0], z: snapshot.position[2] };
            drawCorridorMap(
                ctx,
                this.corridorData,
                {
                    width: CANVAS_SIZE,
                    height: CANVAS_SIZE,
                    centerX: logicalPoint.x,
                    centerZ: logicalPoint.z,
                    scale: CANVAS_SIZE / 1400
                },
                {
                    player: { x: logicalPoint.x, z: logicalPoint.z, headingDeg: snapshot.headingDeg },
                    route: nav ?? null,
                    start: this.corridorStart,
                    showPois: true,
                    showPlaces: false
                }
            );
            return;
        }
        this.draw(ctx, snapshot);
    }

    private draw(ctx: CanvasRenderingContext2D, snapshot: VehicleSnapshot): void {
        const playerX = snapshot.position[0];
        const playerZ = snapshot.position[2];

        // Map base.
        ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        const bg = ctx.createLinearGradient(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        bg.addColorStop(0, '#0c1a26');
        bg.addColorStop(1, '#0a141d');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

        // City blocks texture.
        ctx.strokeStyle = 'rgba(91, 129, 160, 0.14)';
        ctx.lineWidth = 1;
        for (let i = -2; i <= 2; i++) {
            for (let j = -2; j <= 2; j++) {
                const wx = i * 120;
                const wz = j * 120;
                const [x, y] = worldToMap(wx, wz, playerX, playerZ);
                if (x > -50 && x < CANVAS_SIZE + 50 && y > -50 && y < CANVAS_SIZE + 50) {
                    ctx.fillStyle = (i + j) % 2 === 0 ? 'rgba(22, 41, 57, 0.6)' : 'rgba(16, 31, 44, 0.6)';
                    ctx.fillRect(x - 28, y - 28, 56, 56);
                }
            }
        }

        // Frontage roads flanking I-35.
        ctx.lineCap = 'round';
        for (const roadX of FRONTAGE_ROADS_M) {
            const [xTop, yTop] = worldToMap(roadX, playerZ - VIEW_RADIUS_M, playerX, playerZ);
            const [xBottom, yBottom] = worldToMap(roadX, playerZ + VIEW_RADIUS_M, playerX, playerZ);
            ctx.strokeStyle = '#31465a';
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.moveTo(xTop, yTop);
            ctx.lineTo(xBottom, yBottom);
            ctx.stroke();
            ctx.strokeStyle = '#5d7890';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(xTop, yTop);
            ctx.lineTo(xBottom, yBottom);
            ctx.stroke();
        }

        // Downtown cross streets.
        ctx.font = '700 7px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        for (const street of AUSTIN_CROSS_STREETS) {
            const [, y] = worldToMap(0, street.z, playerX, playerZ);
            if (y < -12 || y > CANVAS_SIZE + 12) {
                continue;
            }
            ctx.strokeStyle = '#3b4f63';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(-4, y);
            ctx.lineTo(CANVAS_SIZE + 4, y);
            ctx.stroke();
            ctx.strokeStyle = '#7f9bb3';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(-4, y);
            ctx.lineTo(CANVAS_SIZE + 4, y);
            ctx.stroke();
            ctx.fillStyle = 'rgba(201, 220, 236, 0.78)';
            ctx.textAlign = 'left';
            ctx.fillText(street.name, 6, y - 6);
        }

        // I-35 mainline (the test corridor).
        {
            const [xTop, yTop] = worldToMap(0, playerZ - VIEW_RADIUS_M, playerX, playerZ);
            const [xBottom, yBottom] = worldToMap(0, playerZ + VIEW_RADIUS_M, playerX, playerZ);
            ctx.strokeStyle = '#1c2c3b';
            ctx.lineWidth = 18;
            ctx.beginPath();
            ctx.moveTo(xTop, yTop);
            ctx.lineTo(xBottom, yBottom);
            ctx.stroke();
            ctx.strokeStyle = '#e6b347';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 5]);
            ctx.beginPath();
            ctx.moveTo(xTop, yTop);
            ctx.lineTo(xBottom, yBottom);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.strokeStyle = '#d7e4ef';
            ctx.lineWidth = 1.4;
            for (const offset of [-7.5, 7.5]) {
                const [xe, ye] = worldToMap(offset / MAP_PX_PER_M, playerZ - VIEW_RADIUS_M, playerX, playerZ);
                const [xe2, ye2] = worldToMap(offset / MAP_PX_PER_M, playerZ + VIEW_RADIUS_M, playerX, playerZ);
                ctx.beginPath();
                ctx.moveTo(xe, ye);
                ctx.lineTo(xe2, ye2);
                ctx.stroke();
            }
        }

        // Start marker (spawn location on the Austin I-35 corridor).
        const [sx, sy] = worldToMap(AUSTIN_TRACK_START_WORLD[0], AUSTIN_TRACK_START_WORLD[2], playerX, playerZ);
        const clampedSx = clamp(sx, 12, CANVAS_SIZE - 12);
        const clampedSy = clamp(sy, 12, CANVAS_SIZE - 12);
        const startVisible = sx > 8 && sx < CANVAS_SIZE - 8 && sy > 8 && sy < CANVAS_SIZE - 8;
        ctx.fillStyle = '#f6c453';
        ctx.strokeStyle = '#0b141c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(clampedSx, clampedSy, startVisible ? 4.5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f6c453';
        ctx.font = '700 7px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(startVisible ? 'START' : 'START ↑', clampedSx, clampedSy + (clampedSy < 40 ? 13 : -9));

        // Player marker at map center, rotated by heading (0 = +Z south/down).
        const headingRad = snapshot.headingDeg * DEG2RAD;
        ctx.save();
        ctx.translate(CANVAS_SIZE / 2, CANVAS_SIZE / 2);
        ctx.rotate(Math.PI - headingRad);
        ctx.fillStyle = '#41b6e6';
        ctx.strokeStyle = '#eaf8ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -9);
        ctx.lineTo(6.5, 7);
        ctx.lineTo(0, 3.8);
        ctx.lineTo(-6.5, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        // North indicator.
        ctx.fillStyle = 'rgba(8, 15, 22, 0.8)';
        ctx.beginPath();
        ctx.arc(CANVAS_SIZE - 20, 20, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f4f7fb';
        ctx.font = '800 9px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('N', CANVAS_SIZE - 20, 21);
        ctx.beginPath();
        ctx.moveTo(CANVAS_SIZE - 20, 10);
        ctx.lineTo(CANVAS_SIZE - 17, 15);
        ctx.lineTo(CANVAS_SIZE - 23, 15);
        ctx.closePath();
        ctx.fill();

        // I-35 shield chip.
        this.drawInterstateShield(ctx, 26, 20, '35');

        // Scale bar (200 m).
        const barPx = 200 * MAP_PX_PER_M;
        ctx.strokeStyle = 'rgba(228, 239, 250, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(10, CANVAS_SIZE - 12);
        ctx.lineTo(10 + barPx, CANVAS_SIZE - 12);
        ctx.moveTo(10, CANVAS_SIZE - 15);
        ctx.lineTo(10, CANVAS_SIZE - 9);
        ctx.moveTo(10 + barPx, CANVAS_SIZE - 15);
        ctx.lineTo(10 + barPx, CANVAS_SIZE - 9);
        ctx.stroke();
        ctx.fillStyle = 'rgba(228, 239, 250, 0.85)';
        ctx.font = '600 7px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('200 m', 10 + barPx + 5, CANVAS_SIZE - 12);
    }

    private drawInterstateShield(ctx: CanvasRenderingContext2D, x: number, y: number, number: string): void {
        ctx.save();
        ctx.translate(x, y);
        ctx.fillStyle = '#1d4f91';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-10, -9);
        ctx.quadraticCurveTo(0, -12, 10, -9);
        ctx.quadraticCurveTo(11, 2, 0, 11);
        ctx.quadraticCurveTo(-11, 2, -10, -9);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 9px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(number, 0, 1);
        ctx.restore();
    }
}
