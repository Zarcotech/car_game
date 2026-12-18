import {
    ADDRESS_CLAMP_TO_EDGE,
    Color,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    PIXELFORMAT_RGBA8,
    StandardMaterial,
    Texture,
    Vec2
} from 'playcanvas';
import type { GraphicsDevice } from 'playcanvas';

import type { PlacedExit, WorldPoint } from './austinGeo.ts';
import type { ChunkGeometry, Vec3 } from './austinGeometry.ts';
import type { AustinMaterials } from './austinMaterials.ts';

/**
 * Green guide-sign system for the Austin corridor: canvas exit panels ("EXIT
 * 238A" + name + destinations), major-interchange gantries and Interstate
 * shields. Exit textures are cached for the world lifetime so chunk rebuilds
 * never redraw canvases. All geometry is emitted into the chunk's merged
 * buckets; only the sign materials themselves are unique.
 */

interface GuideTextureOptions {
    title: string;
    subtitle?: string;
    destinations?: string;
    arrow?: boolean;
}

function drawGuideSign(ctx: CanvasRenderingContext2D, w: number, h: number, options: GuideTextureOptions): void {
    ctx.fillStyle = '#07553a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e8e9ec';
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#e8e9ec';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = `bold ${Math.round(h * 0.26)}px Arial, Helvetica, sans-serif`;
    ctx.fillText(options.title, w * 0.06, h * 0.24);
    if (options.subtitle) {
        ctx.font = `bold ${Math.round(h * 0.24)}px Arial, Helvetica, sans-serif`;
        ctx.fillText(options.subtitle, w * 0.06, h * 0.54);
    }
    if (options.destinations) {
        ctx.font = `${Math.round(h * 0.18)}px Arial, Helvetica, sans-serif`;
        ctx.fillText(options.destinations, w * 0.06, h * 0.82);
    }
    if (options.arrow) {
        ctx.beginPath();
        ctx.moveTo(w * 0.78, h * 0.2);
        ctx.lineTo(w * 0.94, h * 0.5);
        ctx.lineTo(w * 0.78, h * 0.8);
        ctx.lineTo(w * 0.78, h * 0.62);
        ctx.lineTo(w * 0.68, h * 0.62);
        ctx.lineTo(w * 0.68, h * 0.38);
        ctx.lineTo(w * 0.78, h * 0.38);
        ctx.closePath();
        ctx.fill();
    }
}

/** Cached generator for guide-sign textures (one 256×128 canvas per text). */
export class AustinSignTextures {
    private readonly cache = new Map<string, Texture>();
    private readonly device: GraphicsDevice;

    constructor(device: GraphicsDevice) {
        this.device = device;
    }

    get(options: GuideTextureOptions & { key: string }): Texture {
        const existing = this.cache.get(options.key);
        if (existing) {
            return existing;
        }
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            throw new Error('Failed to acquire a 2D canvas context');
        }
        drawGuideSign(ctx, canvas.width, canvas.height, options);
        const texture = new Texture(this.device, {
            name: `austin-sign-${options.key}`,
            width: canvas.width,
            height: canvas.height,
            format: PIXELFORMAT_RGBA8,
            srgb: true,
            mipmaps: true,
            minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
            magFilter: FILTER_LINEAR,
            addressU: ADDRESS_CLAMP_TO_EDGE,
            addressV: ADDRESS_CLAMP_TO_EDGE
        });
        texture.setSource(canvas);
        texture.upload();
        this.cache.set(options.key, texture);
        return texture;
    }

    /** Material for a guide-sign face (unique diffuse texture). */
    materialFor(key: string, options: GuideTextureOptions): StandardMaterial {
        const material = new StandardMaterial();
        material.diffuseMap = this.get({ key, ...options });
        material.diffuseMapTiling = new Vec2(1, 1);
        material.emissive = new Color(0.5, 0.5, 0.5);
        material.gloss = 0.3;
        material.update();
        return material;
    }

    destroy(): void {
        for (const texture of this.cache.values()) {
            texture.destroy();
        }
        this.cache.clear();
    }
}

function yawForTravel(dir: WorldPoint): number {
    // Southbound traffic (+Z) reads signs whose normal points -Z (yaw 180);
    // northbound traffic (-Z) reads signs with normal +Z (yaw 0).
    return dir.z > 0 ? 180 : 0;
}

/** Adds one roadside exit sign (face + back + posts) to the chunk buckets. */
export function addExitSign(
    geom: ChunkGeometry,
    mats: AustinMaterials,
    textures: AustinSignTextures,
    placed: PlacedExit
): void {
    const { exit, at, dir } = placed;
    const right = { x: -dir.z, z: dir.x };
    const lateral = 12.6;
    const pos: Vec3 = { x: at.x + right.x * lateral, y: 6.0, z: at.z + right.z * lateral };
    const yaw = yawForTravel(dir);
    const faceMat = textures.materialFor(`exit-${exit.id}`, {
        title: `EXIT ${exit.ref}`,
        subtitle: exit.name ?? '',
        destinations: exit.destinations ?? '',
        arrow: true
    });
    geom.addBox(faceMat, pos, { x: 2.7, y: 1.35, z: 0.04 }, yaw);
    // Back panel slightly behind the face (away from oncoming traffic).
    const backDz = yaw === 180 ? 0.1 : -0.1;
    geom.addBox(mats.poleDark, { x: pos.x, y: pos.y, z: pos.z + backDz }, { x: 2.75, y: 1.4, z: 0.06 }, yaw);
    // Posts (offset along the sign's local x, flipped by the face yaw).
    const cos = yaw === 180 ? -1 : 1;
    for (const sx of [-1.9, 1.9]) {
        geom.addBox(mats.poleDark, { x: pos.x + sx * cos, y: 2.9, z: pos.z + 0.1 }, { x: 0.09, y: 2.9, z: 0.09 });
    }
}

/** Adds an overhead guide-sign gantry for a major exit to the chunk buckets. */
export function addExitGantry(
    geom: ChunkGeometry,
    mats: AustinMaterials,
    textures: AustinSignTextures,
    placed: PlacedExit
): void {
    const { exit, at, dir } = placed;
    const right = { x: -dir.z, z: dir.x };
    const yaw = yawForTravel(dir);
    const cos = yaw === 180 ? -1 : 1;
    // Upstream of the diverge so drivers read it before the exit lanes split.
    const base: WorldPoint = { x: at.x - dir.x * 200, z: at.z - dir.z * 200 };
    for (const side of [-1, 1]) {
        geom.addBox(
            mats.poleDark,
            { x: base.x + right.x * 13.5 * side, y: 3.5, z: base.z + right.z * 13.5 * side },
            { x: 0.35, y: 3.5, z: 0.35 }
        );
    }
    geom.addBox(mats.poleDark, { x: base.x, y: 7.15, z: base.z }, { x: 13.9, y: 0.32, z: 0.32 }, yaw);
    const faceMat = textures.materialFor(`gantry-${exit.id}`, {
        title: `${exit.destinations?.split(';')[0]?.trim() || exit.name || 'Austin'}`,
        subtitle: exit.name ?? '',
        destinations: `EXIT ${exit.ref}`
    });
    // Panel over the right-hand lanes; shield on the left side.
    geom.addBox(
        faceMat,
        { x: base.x + right.x * 4.4 * cos, y: 6.1, z: base.z + right.z * 4.4 * cos },
        { x: 3.2, y: 1.6, z: 0.05 },
        yaw
    );
    geom.addBox(
        mats.interstateShield,
        { x: base.x - right.x * 4.4 * cos, y: 6.1, z: base.z - right.z * 4.4 * cos },
        { x: 0.95, y: 0.95, z: 0.05 },
        yaw
    );
    geom.addBox(mats.poleDark, { x: base.x, y: 6.1, z: base.z }, { x: 13.7, y: 1.7, z: 0.03 }, yaw);
}
