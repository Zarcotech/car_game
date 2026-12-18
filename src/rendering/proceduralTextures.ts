import {
    ADDRESS_CLAMP_TO_EDGE,
    ADDRESS_REPEAT,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    PIXELFORMAT_RGBA8,
    Texture
} from 'playcanvas';
import type { GraphicsDevice } from 'playcanvas';

/**
 * Procedural canvas textures for the M1 Texas highway corridor. All artwork is
 * drawn at build time into offscreen canvases and uploaded once, keeping the
 * scene fully offline (no external assets) and WebGL 2 compatible.
 *
 * Textures are intentionally small (256px-class, a few 512px-wide sign faces)
 * to stay within Chromebook-class texture memory budgets.
 */

interface TextureOptions {
    /** sRGB color space for colour/diffuse textures. */
    srgb?: boolean;
    /** Wrap mode; defaults to repeat for tiling surfaces. */
    repeat?: boolean;
    /** Whether to generate mipmaps. */
    mipmaps?: boolean;
}

type DrawFn = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

function createCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Failed to acquire a 2D canvas context');
    }
    return { canvas, ctx };
}

function createTexture(
    device: GraphicsDevice,
    name: string,
    width: number,
    height: number,
    draw: DrawFn,
    options: TextureOptions = {}
): Texture {
    const { canvas, ctx } = createCanvas(width, height);
    draw(ctx, width, height);
    const texture = new Texture(device, {
        name,
        width,
        height,
        format: PIXELFORMAT_RGBA8,
        srgb: options.srgb ?? true,
        mipmaps: options.mipmaps ?? true,
        minFilter: options.mipmaps === false ? FILTER_LINEAR : FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: options.repeat === false ? ADDRESS_CLAMP_TO_EDGE : ADDRESS_REPEAT,
        addressV: options.repeat === false ? ADDRESS_CLAMP_TO_EDGE : ADDRESS_REPEAT
    });
    texture.setSource(canvas);
    texture.upload();
    return texture;
}

/** Deterministic pseudo-random generator for stable grain/noise. */
function makeRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0xffffffff;
    };
}

function fillNoise(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    seed: number,
    alpha: number,
    color: string
): void {
    const rand = makeRandom(seed);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    const step = 2;
    for (let y = 0; y < height; y += step) {
        for (let x = 0; x < width; x += step) {
            if (rand() > 0.5) {
                ctx.fillRect(x, y, step, step);
            }
        }
    }
    ctx.restore();
}

function verticalGradient(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    stops: [number, string][]
): void {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    for (const [offset, color] of stops) {
        gradient.addColorStop(offset, color);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
}

function roundedText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    size: number,
    color: string,
    options: { bold?: boolean; align?: CanvasTextAlign } = {}
): void {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = `${options.bold === false ? '' : 'bold '}${size}px Arial, Helvetica, sans-serif`;
    ctx.textAlign = options.align ?? 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
    ctx.restore();
}

export interface ProceduralTextures {
    asphalt: Texture;
    shoulder: Texture;
    grass: Texture;
    concrete: Texture;
    guardrail: Texture;
    rumble: Texture;
    laneDash: Texture;
    tread: Texture;
    sky: Texture;
    signExit: Texture;
    signFrontage: Texture;
    signDestination: Texture;
    signRoadEnds: Texture;
    interstateShield: Texture;
    hazardChevron: Texture;
    goreChevron: Texture;
    billboardInn: Texture;
    billboardGas: Texture;
    facadeMotel: Texture;
    facadeWarehouse: Texture;
    facadeRetail: Texture;
    gasFascia: Texture;
    gasPrice: Texture;
    licensePlate: Texture;
    destroy(): void;
}

export function createProceduralTextures(device: GraphicsDevice): ProceduralTextures {
    const asphalt = createTexture(device, 'tex-asphalt', 256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#2c2d30';
        ctx.fillRect(0, 0, w, h);
        fillNoise(ctx, w, h, 11, 0.5, '#1f2023');
        fillNoise(ctx, w, h, 23, 0.5, '#3a3b40');
        // Patch seams (fresh vs. worn asphalt).
        const rand = makeRandom(7);
        ctx.fillStyle = 'rgba(20,20,23,0.35)';
        for (let i = 0; i < 5; i++) {
            const x = rand() * w;
            const y = rand() * h;
            ctx.fillRect(x, y, 20 + rand() * 60, 20 + rand() * 60);
        }
        // Faint crack lines.
        ctx.strokeStyle = 'rgba(10,10,12,0.6)';
        ctx.lineWidth = 1;
        for (let i = 0; i < 6; i++) {
            let x = rand() * w;
            let y = rand() * h;
            ctx.beginPath();
            ctx.moveTo(x, y);
            for (let s = 0; s < 4; s++) {
                x += (rand() - 0.5) * 40;
                y += (rand() - 0.5) * 40;
                ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
    });

    const shoulder = createTexture(device, 'tex-shoulder', 128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#4a4b4d';
        ctx.fillRect(0, 0, w, h);
        fillNoise(ctx, w, h, 19, 0.4, '#3a3b3d');
        fillNoise(ctx, w, h, 29, 0.4, '#5a5b5e');
    });

    const grass = createTexture(device, 'tex-grass', 128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#5d7a33';
        ctx.fillRect(0, 0, w, h);
        fillNoise(ctx, w, h, 31, 0.45, '#4c6629');
        fillNoise(ctx, w, h, 41, 0.45, '#6f8f3e');
        fillNoise(ctx, w, h, 53, 0.3, '#8a9a55');
    });

    const concrete = createTexture(device, 'tex-concrete', 128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#9a978f';
        ctx.fillRect(0, 0, w, h);
        fillNoise(ctx, w, h, 61, 0.35, '#8c8981');
        fillNoise(ctx, w, h, 71, 0.35, '#a6a39a');
        // Expansion joint.
        ctx.strokeStyle = 'rgba(70,68,63,0.7)';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, w - 2, h - 2);
    });

    const guardrail = createTexture(device, 'tex-guardrail', 128, 32, (ctx, w, h) => {
        ctx.fillStyle = '#8f949b';
        ctx.fillRect(0, 0, w, h);
        // Horizontal corrugation bands.
        for (let i = 0; i < 4; i++) {
            const y = (i / 4) * h;
            ctx.fillStyle = i % 2 === 0 ? '#b9bfc7' : '#6f747b';
            ctx.fillRect(0, y, w, h / 4);
        }
        fillNoise(ctx, w, h, 83, 0.2, '#ffffff');
    });

    const rumble = createTexture(device, 'tex-rumble', 128, 16, (ctx, w, h) => {
        ctx.fillStyle = '#3a3b3d';
        ctx.fillRect(0, 0, w, h);
        // Raised rumble dashes.
        ctx.fillStyle = '#cfcfd2';
        for (let x = 0; x < w; x += 16) {
            ctx.fillRect(x, 2, 10, h - 4);
        }
    });

    const laneDash = createTexture(
        device,
        'tex-lanedash',
        128,
        64,
        (ctx, w, h) => {
            ctx.clearRect(0, 0, w, h);
            ctx.fillStyle = '#e8e9ec';
            ctx.fillRect(0, h / 2 - 8, w, 16);
            // Worn edges.
            ctx.fillStyle = 'rgba(90,90,95,0.5)';
            ctx.fillRect(0, h / 2 - 9, w, 2);
            ctx.fillRect(0, h / 2 + 7, w, 2);
        },
        { mipmaps: false }
    );

    const tread = createTexture(device, 'tex-tread', 512, 128, (ctx, w, h) => {
        ctx.fillStyle = '#151516';
        ctx.fillRect(0, 0, w, h);
        // Circumferential grooves.
        ctx.fillStyle = '#050506';
        const grooves = 5;
        for (let i = 0; i < grooves; i++) {
            const y = (i / (grooves - 1)) * (h * 0.72) + h * 0.14;
            ctx.fillRect(0, y, w, 3);
        }
        // Tread blocks (sipes) across the width.
        ctx.strokeStyle = '#0a0a0b';
        ctx.lineWidth = 3;
        for (let x = 0; x < w; x += 32) {
            for (let g = 0; g < grooves; g++) {
                const y = (g / (grooves - 1)) * (h * 0.72) + h * 0.14;
                ctx.beginPath();
                ctx.moveTo(x + 8, y + 4);
                ctx.lineTo(x + 24, y - 4);
                ctx.stroke();
            }
        }
        // Sidewall shading at the very edges.
        const edge = ctx.createLinearGradient(0, 0, 0, h);
        edge.addColorStop(0, 'rgba(0,0,0,0.5)');
        edge.addColorStop(0.16, 'rgba(0,0,0,0)');
        edge.addColorStop(0.84, 'rgba(0,0,0,0)');
        edge.addColorStop(1, 'rgba(0,0,0,0.5)');
        ctx.fillStyle = edge;
        ctx.fillRect(0, 0, w, h);
    });

    const sky = createTexture(
        device,
        'tex-sky',
        256,
        256,
        (ctx, w, h) => {
            verticalGradient(ctx, w, h, [
                [0, '#27418f'],
                [0.45, '#4a6cbf'],
                [0.62, '#a06a6f'],
                [0.7, '#d9835a'],
                [0.78, '#eaa255'],
                [0.86, '#f3b265'],
                [0.92, '#e79a58'],
                [1, '#c97b4c']
            ]);
            // Warm haze band just above the horizon.
            ctx.fillStyle = 'rgba(255,200,140,0.25)';
            ctx.fillRect(0, h * 0.72, w, h * 0.1);
        },
        { repeat: false, mipmaps: false }
    );

    const signExit = createTexture(device, 'tex-sign-exit', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#07553a';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#e8e9ec';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, w - 6, h - 6);
        roundedText(ctx, 'EXIT 238A', w / 2, h * 0.36, 64, '#e8e9ec');
        roundedText(ctx, 'FRONTAGE RD', w / 2, h * 0.72, 48, '#e8e9ec');
    });

    const signFrontage = createTexture(device, 'tex-sign-frontage', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#07553a';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#e8e9ec';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, w - 6, h - 6);
        roundedText(ctx, 'SERVICE AREA', w * 0.42, h * 0.36, 52, '#e8e9ec');
        roundedText(ctx, 'GAS  FOOD  LODGING', w * 0.42, h * 0.72, 38, '#e8e9ec');
        // Right-pointing direction arrow.
        ctx.fillStyle = '#e8e9ec';
        ctx.beginPath();
        ctx.moveTo(w * 0.62, h * 0.32);
        ctx.lineTo(w * 0.88, h * 0.5);
        ctx.lineTo(w * 0.62, h * 0.68);
        ctx.lineTo(w * 0.62, h * 0.58);
        ctx.lineTo(w * 0.52, h * 0.58);
        ctx.lineTo(w * 0.52, h * 0.42);
        ctx.lineTo(w * 0.62, h * 0.42);
        ctx.closePath();
        ctx.fill();
    });

    const signDestination = createTexture(device, 'tex-sign-destination', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#07553a';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#e8e9ec';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, w - 6, h - 6);
        roundedText(ctx, 'AUSTIN  45', w / 2, h * 0.36, 56, '#e8e9ec');
        roundedText(ctx, 'SAN ANTONIO  120', w / 2, h * 0.72, 44, '#e8e9ec');
    });

    const signRoadEnds = createTexture(device, 'tex-sign-roadends', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#f5a623';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#1a1a1a';
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, w - 8, h - 8);
        roundedText(ctx, 'ROAD ENDS', w / 2, h * 0.38, 66, '#1a1a1a');
        roundedText(ctx, '1/2 MILE', w / 2, h * 0.76, 46, '#1a1a1a');
    });

    const interstateShield = createTexture(device, 'tex-shield', 128, 128, (ctx, w, h) => {
        const c = w / 2;
        ctx.fillStyle = '#16407a';
        ctx.beginPath();
        ctx.moveTo(c, 8);
        ctx.lineTo(w - 16, 20);
        ctx.lineTo(w - 20, h - 20);
        ctx.lineTo(c, h - 8);
        ctx.lineTo(20, h - 20);
        ctx.lineTo(16, 20);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#e8e9ec';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = '#c33';
        ctx.fillRect(20, 20, w - 40, h * 0.22);
        roundedText(ctx, 'INTERSTATE', c, h * 0.36, 15, '#e8e9ec');
        roundedText(ctx, '35', c, h * 0.72, 40, '#e8e9ec');
    });

    const hazardChevron = createTexture(device, 'tex-chevron', 128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#e8e9ec';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#c8102e';
        for (let i = -1; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo(i * 64, 0);
            ctx.lineTo(i * 64 + 32, 0);
            ctx.lineTo(i * 64 + 32 + h, h);
            ctx.lineTo(i * 64 + h, h);
            ctx.closePath();
            ctx.fill();
        }
    });

    const goreChevron = createTexture(device, 'tex-gore', 128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#1f2023';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#e8e9ec';
        for (let i = -1; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo(i * 64, 0);
            ctx.lineTo(i * 64 + 32, 0);
            ctx.lineTo(i * 64 + 32 + h, h);
            ctx.lineTo(i * 64 + h, h);
            ctx.closePath();
            ctx.fill();
        }
    });

    const billboardInn = createTexture(device, 'tex-billboard-inn', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#123a5c';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#e8e9ec';
        ctx.fillRect(0, h * 0.2, w, h * 0.6);
        roundedText(ctx, 'AMERIDRIVE INN', w / 2, h * 0.42, 52, '#123a5c');
        roundedText(ctx, 'FREE BREAKFAST · POOL', w / 2, h * 0.68, 26, '#5a6b7a');
        roundedText(ctx, 'NEXT EXIT', w / 2, h * 0.88, 28, '#f5a623');
    });

    const billboardGas = createTexture(device, 'tex-billboard-gas', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#c8102e';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#e8e9ec';
        ctx.fillRect(0, h * 0.22, w, h * 0.56);
        roundedText(ctx, 'TEXAS STAR FUEL', w / 2, h * 0.42, 46, '#c8102e');
        roundedText(ctx, '24HR · TRUCK STOP', w / 2, h * 0.66, 28, '#5a1a20');
        roundedText(ctx, 'EXIT 238A', w / 2, h * 0.86, 28, '#e8e9ec');
    });

    const facadeMotel = createTexture(device, 'tex-facade-motel', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#8a7a5c';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#5f5340';
        for (let row = 0; row < 3; row++) {
            for (let col = 0; col < 6; col++) {
                const x = 20 + col * 82;
                const y = 24 + row * 74;
                ctx.fillStyle = '#2a2e3a';
                ctx.fillRect(x, y, 52, 40);
                ctx.fillStyle = '#f5c66a';
                ctx.fillRect(x + 4, y + 4, 44, 32);
                ctx.fillStyle = '#8a7a5c';
                ctx.fillRect(x - 4, y + 40, 60, 6);
            }
        }
        // Roofline and door.
        ctx.fillStyle = '#3d342a';
        ctx.fillRect(0, h - 8, w, 8);
    });

    const facadeWarehouse = createTexture(device, 'tex-facade-warehouse', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#6f747b';
        ctx.fillRect(0, 0, w, h);
        fillNoise(ctx, w, h, 97, 0.3, '#5c6066');
        // Corrugated vertical ribs.
        ctx.strokeStyle = 'rgba(40,42,46,0.5)';
        ctx.lineWidth = 3;
        for (let x = 0; x < w; x += 16) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();
        }
        // Loading bay doors.
        ctx.fillStyle = '#2a2c30';
        for (let i = 0; i < 4; i++) {
            ctx.fillRect(20 + i * 120, h * 0.45, 80, h * 0.5);
            ctx.fillStyle = '#7c828a';
            ctx.fillRect(20 + i * 120, h * 0.45, 80, 6);
            ctx.fillStyle = '#2a2c30';
        }
    });

    const gasFascia = createTexture(device, 'tex-gas-fascia', 512, 128, (ctx, w, h) => {
        ctx.fillStyle = '#123a5c';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#e8e9ec';
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, w - 4, h - 4);
        roundedText(ctx, 'TEXAS STAR FUEL', w / 2, h / 2, 52, '#e8e9ec');
    });

    const gasPrice = createTexture(device, 'tex-gas-price', 256, 128, (ctx, w, h) => {
        ctx.fillStyle = '#101418';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#e8e9ec';
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, w - 4, h - 4);
        ctx.fillStyle = '#3a3f46';
        ctx.fillRect(10, 12, w - 20, 30);
        ctx.fillRect(10, 52, w - 20, 30);
        ctx.fillRect(10, 92, w - 20, 24);
        roundedText(ctx, 'REG 289', w * 0.3, 27, 24, '#e8e9ec');
        roundedText(ctx, 'MID 319', w * 0.3, 67, 24, '#e8e9ec');
        roundedText(ctx, 'DSL 349', w * 0.3, 104, 22, '#e8e9ec');
    });

    const facadeRetail = createTexture(device, 'tex-facade-retail', 512, 256, (ctx, w, h) => {
        ctx.fillStyle = '#c9b794';
        ctx.fillRect(0, 0, w, h);
        // Awning canopy across the top.
        ctx.fillStyle = '#c8102e';
        for (let x = 0; x < w; x += 40) {
            ctx.fillRect(x, 20, 20, 34);
        }
        ctx.fillStyle = '#8a1a2a';
        ctx.fillRect(0, 54, w, 8);
        // Large storefront windows + door.
        for (let i = 0; i < 3; i++) {
            const x = 24 + i * 160;
            ctx.fillStyle = '#1b222c';
            ctx.fillRect(x, 80, 120, 110);
            ctx.fillStyle = '#3a4a5e';
            ctx.fillRect(x + 4, 84, 112, 102);
        }
        ctx.fillStyle = '#3d342a';
        ctx.fillRect(208, 80, 96, 160);
        ctx.fillStyle = '#6a5a40';
        ctx.fillRect(208, 190, 96, 50);
        // Base plinth.
        ctx.fillStyle = '#7a6c52';
        ctx.fillRect(0, h - 10, w, 10);
    });

    const licensePlate = createTexture(device, 'tex-plate', 128, 64, (ctx, w, h) => {
        ctx.fillStyle = '#e8e9ec';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#1a1a1a';
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, w - 4, h - 4);
        roundedText(ctx, 'TEXAS', 32, h * 0.32, 18, '#16407a');
        roundedText(ctx, 'LND-2481', w / 2, h * 0.72, 20, '#1a1a1a');
    });

    const all = [
        asphalt,
        shoulder,
        grass,
        concrete,
        guardrail,
        rumble,
        laneDash,
        tread,
        sky,
        signExit,
        signFrontage,
        signDestination,
        signRoadEnds,
        interstateShield,
        hazardChevron,
        goreChevron,
        billboardInn,
        billboardGas,
        facadeMotel,
        facadeWarehouse,
        facadeRetail,
        gasFascia,
        gasPrice,
        licensePlate
    ];

    return {
        asphalt,
        shoulder,
        grass,
        concrete,
        guardrail,
        rumble,
        laneDash,
        tread,
        sky,
        signExit,
        signFrontage,
        signDestination,
        signRoadEnds,
        interstateShield,
        hazardChevron,
        goreChevron,
        billboardInn,
        billboardGas,
        facadeMotel,
        facadeWarehouse,
        facadeRetail,
        gasFascia,
        gasPrice,
        licensePlate,
        destroy(): void {
            for (const texture of all) {
                texture.destroy();
            }
        }
    };
}
