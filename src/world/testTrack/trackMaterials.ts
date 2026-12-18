import { BLEND_NORMAL, CULLFACE_NONE, Color, StandardMaterial, Vec2 } from 'playcanvas';
import type { GraphicsDevice, Texture } from 'playcanvas';

import { createProceduralTextures } from '../../rendering/proceduralTextures.ts';

/**
 * Shared material palette for the M1 Texas highway corridor. Materials are
 * created once and reused across the whole scene (shared-materials budget),
 * backed by a small set of procedural canvas textures. `destroy()` releases
 * both materials and textures.
 */

interface MatOptions {
    /** Specular glossiness (0..1). */
    gloss?: number;
    /** Metallic workflow metalness (0..1); enables the metalness workflow. */
    metalness?: number;
    /** Optional emissive tint; multiplies any emissive map. */
    emissive?: [number, number, number];
    emissiveIntensity?: number;
    /** Optional diffuse map. */
    diffuseMap?: Texture;
    /** Optional emissive map (unlit contribution). */
    emissiveMap?: Texture;
    /** Optional opacity mask (alpha-tested when alphaTest is set). */
    opacityMap?: Texture;
    alphaTest?: number;
    /** Tiling applied to the diffuse map. */
    tiling?: [number, number];
    /** Disables lighting (unlit surface). */
    unlit?: boolean;
    /** Disables backface culling. */
    doubleSided?: boolean;
    /** Optional translucency 0..1 (enables normal alpha blending when set). */
    opacity?: number;
}

function makeMaterial(diffuse: [number, number, number], options: MatOptions = {}): StandardMaterial {
    const m = new StandardMaterial();
    m.diffuse = new Color(diffuse[0], diffuse[1], diffuse[2]);
    if (options.diffuseMap) {
        m.diffuseMap = options.diffuseMap;
    }
    if (options.tiling) {
        m.diffuseMapTiling = new Vec2(options.tiling[0], options.tiling[1]);
    }
    if (options.emissiveMap) {
        m.emissiveMap = options.emissiveMap;
        m.emissive = new Color(1, 1, 1);
    }
    if (options.opacityMap) {
        m.opacityMap = options.opacityMap;
    }
    if (options.alphaTest !== undefined) {
        m.alphaTest = options.alphaTest;
    }
    if (options.gloss !== undefined) {
        m.gloss = options.gloss;
    }
    if (options.metalness !== undefined) {
        m.useMetalness = true;
        m.metalness = options.metalness;
    }
    if (options.emissive) {
        m.emissive = new Color(options.emissive[0], options.emissive[1], options.emissive[2]);
    }
    if (options.emissiveIntensity !== undefined) {
        m.emissiveIntensity = options.emissiveIntensity;
    }
    if (options.unlit) {
        m.useLighting = false;
        m.useFog = false;
    }
    if (options.doubleSided) {
        m.cull = CULLFACE_NONE;
        m.twoSidedLighting = true;
    }
    if (options.opacity !== undefined) {
        m.opacity = options.opacity;
        m.blendType = BLEND_NORMAL;
        m.depthWrite = false;
    }
    m.update();
    return m;
}

export interface TrackMaterials {
    // Road and surfaces.
    asphalt: StandardMaterial;
    shoulder: StandardMaterial;
    grass: StandardMaterial;
    concrete: StandardMaterial;
    guardrail: StandardMaterial;
    rumble: StandardMaterial;
    laneDash: StandardMaterial;
    lineWhite: StandardMaterial;
    lineAmber: StandardMaterial;
    hazardChevron: StandardMaterial;
    goreChevron: StandardMaterial;
    sky: StandardMaterial;
    // Signs and billboards.
    signExit: StandardMaterial;
    signFrontage: StandardMaterial;
    signDestination: StandardMaterial;
    signRoadEnds: StandardMaterial;
    interstateShield: StandardMaterial;
    billboardInn: StandardMaterial;
    billboardGas: StandardMaterial;
    // Buildings and furniture.
    facadeMotel: StandardMaterial;
    facadeWarehouse: StandardMaterial;
    facadeRetail: StandardMaterial;
    gasFascia: StandardMaterial;
    gasPrice: StandardMaterial;
    roofDark: StandardMaterial;
    poleDark: StandardMaterial;
    lampGlow: StandardMaterial;
    treeTrunk: StandardMaterial;
    treeFoliage: StandardMaterial;
    scrub: StandardMaterial;
    mesa: StandardMaterial;
    // Vehicle.
    tyre: StandardMaterial;
    rim: StandardMaterial;
    bodyPaint: StandardMaterial;
    cladding: StandardMaterial;
    wheelWell: StandardMaterial;
    skidPlate: StandardMaterial;
    glass: StandardMaterial;
    bumper: StandardMaterial;
    headlight: StandardMaterial;
    drl: StandardMaterial;
    taillight: StandardMaterial;
    grille: StandardMaterial;
    licensePlate: StandardMaterial;
    screen: StandardMaterial;

    all: StandardMaterial[];
    destroy(): void;
}

/** Builds the full shared material + texture palette. */
export function createTrackMaterials(device: GraphicsDevice): TrackMaterials {
    const tex = createProceduralTextures(device);

    const asphalt = makeMaterial([1, 1, 1], {
        diffuseMap: tex.asphalt,
        tiling: [2.5, 72],
        gloss: 0.32,
        metalness: 0.04
    });
    const shoulder = makeMaterial([1, 1, 1], { diffuseMap: tex.shoulder, tiling: [2.5, 72], gloss: 0.25 });
    const grass = makeMaterial([1, 1, 1], { diffuseMap: tex.grass, tiling: [22, 80], gloss: 0.08 });
    const concrete = makeMaterial([1, 1, 1], { diffuseMap: tex.concrete, tiling: [1, 1], gloss: 0.12 });
    const guardrail = makeMaterial([1, 1, 1], {
        diffuseMap: tex.guardrail,
        tiling: [1, 150],
        gloss: 0.55,
        metalness: 0.85
    });
    const rumble = makeMaterial([1, 1, 1], { diffuseMap: tex.rumble, tiling: [1, 220], gloss: 0.2 });
    const laneDash = makeMaterial([1, 1, 1], { opacityMap: tex.laneDash, alphaTest: 0.5, tiling: [1, 22], gloss: 0.2 });
    const lineWhite = makeMaterial([0.86, 0.87, 0.9], { emissive: [0.2, 0.21, 0.24], gloss: 0.3 });
    const lineAmber = makeMaterial([0.82, 0.6, 0.16], { emissive: [0.22, 0.15, 0.02], gloss: 0.3 });
    const hazardChevron = makeMaterial([1, 1, 1], { diffuseMap: tex.hazardChevron, tiling: [3, 1], gloss: 0.2 });
    const goreChevron = makeMaterial([1, 1, 1], { diffuseMap: tex.goreChevron, tiling: [2, 1], gloss: 0.2 });
    const sky = makeMaterial([1, 1, 1], { diffuseMap: tex.sky, unlit: true, doubleSided: true });

    const signExit = makeMaterial([1, 1, 1], { diffuseMap: tex.signExit, emissive: [0.5, 0.5, 0.5], gloss: 0.3 });
    const signFrontage = makeMaterial([1, 1, 1], {
        diffuseMap: tex.signFrontage,
        emissive: [0.5, 0.5, 0.5],
        gloss: 0.3
    });
    const signDestination = makeMaterial([1, 1, 1], {
        diffuseMap: tex.signDestination,
        emissive: [0.5, 0.5, 0.5],
        gloss: 0.3
    });
    const signRoadEnds = makeMaterial([1, 1, 1], {
        diffuseMap: tex.signRoadEnds,
        emissive: [0.45, 0.45, 0.45],
        gloss: 0.3
    });
    const interstateShield = makeMaterial([1, 1, 1], {
        diffuseMap: tex.interstateShield,
        emissive: [0.4, 0.4, 0.4],
        gloss: 0.4
    });
    const billboardInn = makeMaterial([1, 1, 1], { diffuseMap: tex.billboardInn, gloss: 0.25 });
    const billboardGas = makeMaterial([1, 1, 1], { diffuseMap: tex.billboardGas, gloss: 0.25 });

    const facadeMotel = makeMaterial([1, 1, 1], { diffuseMap: tex.facadeMotel, gloss: 0.2 });
    const facadeWarehouse = makeMaterial([1, 1, 1], { diffuseMap: tex.facadeWarehouse, gloss: 0.25, metalness: 0.15 });
    const facadeRetail = makeMaterial([1, 1, 1], { diffuseMap: tex.facadeRetail, gloss: 0.25 });
    const gasFascia = makeMaterial([1, 1, 1], { diffuseMap: tex.gasFascia, emissive: [0.35, 0.35, 0.35], gloss: 0.3 });
    const gasPrice = makeMaterial([1, 1, 1], { diffuseMap: tex.gasPrice, emissive: [0.4, 0.4, 0.4], gloss: 0.3 });
    const roofDark = makeMaterial([0.16, 0.16, 0.18], { gloss: 0.3, metalness: 0.3 });
    const poleDark = makeMaterial([0.11, 0.11, 0.13], { gloss: 0.4, metalness: 0.6 });
    const lampGlow = makeMaterial([0.2, 0.2, 0.2], { emissive: [1.0, 0.85, 0.6], emissiveIntensity: 2.2 });
    const treeTrunk = makeMaterial([0.34, 0.24, 0.16], { gloss: 0.15 });
    const treeFoliage = makeMaterial([0.28, 0.42, 0.2], { gloss: 0.1 });
    const scrub = makeMaterial([0.4, 0.45, 0.28], { gloss: 0.08 });
    const mesa = makeMaterial([0.48, 0.32, 0.22], { gloss: 0.05 });

    const tyre = makeMaterial([1, 1, 1], { diffuseMap: tex.tread, gloss: 0.3, doubleSided: true });
    const rim = makeMaterial([0.78, 0.79, 0.82], { gloss: 0.9, metalness: 0.95, doubleSided: true });
    // Deep graphite-blue metallic paint over dark lower cladding for contrast.
    const bodyPaint = makeMaterial([0.11, 0.21, 0.44], { gloss: 0.9, metalness: 0.68 });
    const cladding = makeMaterial([0.08, 0.08, 0.1], { gloss: 0.3 });
    const wheelWell = makeMaterial([0.03, 0.03, 0.045], { gloss: 0.1 });
    const skidPlate = makeMaterial([0.58, 0.6, 0.63], { gloss: 0.6, metalness: 0.9 });
    const glass = makeMaterial([0.22, 0.3, 0.38], { gloss: 0.95, metalness: 0.1, doubleSided: true, opacity: 0.24 });
    const bumper = makeMaterial([0.07, 0.07, 0.08], { gloss: 0.35 });
    const headlight = makeMaterial([0.1, 0.1, 0.1], { emissive: [1.0, 0.92, 0.72], emissiveIntensity: 3.0 });
    const drl = makeMaterial([0.05, 0.05, 0.05], { emissive: [0.75, 0.9, 1.0], emissiveIntensity: 2.6 });
    const taillight = makeMaterial([0.1, 0.02, 0.02], { emissive: [1.0, 0.1, 0.06], emissiveIntensity: 2.6 });
    const grille = makeMaterial([0.05, 0.05, 0.06], { gloss: 0.5, metalness: 0.5 });
    const licensePlate = makeMaterial([1, 1, 1], { diffuseMap: tex.licensePlate, gloss: 0.4 });
    const screen = makeMaterial([0.03, 0.05, 0.07], {
        gloss: 0.7,
        emissive: [0.1, 0.22, 0.3],
        emissiveIntensity: 0.9
    });

    const all = [
        asphalt,
        shoulder,
        grass,
        concrete,
        guardrail,
        rumble,
        laneDash,
        lineWhite,
        lineAmber,
        hazardChevron,
        goreChevron,
        sky,
        signExit,
        signFrontage,
        signDestination,
        signRoadEnds,
        interstateShield,
        billboardInn,
        billboardGas,
        facadeMotel,
        facadeWarehouse,
        facadeRetail,
        gasFascia,
        gasPrice,
        roofDark,
        poleDark,
        lampGlow,
        treeTrunk,
        treeFoliage,
        scrub,
        mesa,
        tyre,
        rim,
        bodyPaint,
        cladding,
        wheelWell,
        skidPlate,
        glass,
        bumper,
        headlight,
        drl,
        taillight,
        grille,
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
        lineWhite,
        lineAmber,
        hazardChevron,
        goreChevron,
        sky,
        signExit,
        signFrontage,
        signDestination,
        signRoadEnds,
        interstateShield,
        billboardInn,
        billboardGas,
        facadeMotel,
        facadeWarehouse,
        facadeRetail,
        gasFascia,
        gasPrice,
        roofDark,
        poleDark,
        lampGlow,
        treeTrunk,
        treeFoliage,
        scrub,
        mesa,
        tyre,
        rim,
        bodyPaint,
        cladding,
        wheelWell,
        skidPlate,
        glass,
        bumper,
        headlight,
        drl,
        taillight,
        grille,
        licensePlate,
        screen,
        all,
        destroy(): void {
            for (const m of all) {
                m.destroy();
            }
            tex.destroy();
        }
    };
}
