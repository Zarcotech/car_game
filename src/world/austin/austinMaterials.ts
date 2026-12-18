import { BLEND_NORMAL, CULLFACE_NONE, Color, StandardMaterial, Vec2 } from 'playcanvas';
import type { GraphicsDevice, Texture } from 'playcanvas';

import { createProceduralTextures } from '../../rendering/proceduralTextures.ts';

/**
 * Shared material palette for the M2 Austin corridor. One set of materials and
 * procedural textures backs the whole streamed world (chunks merge their static
 * geometry per material), plus the vehicle rig. `destroy()` releases both.
 */

interface MatOptions {
    gloss?: number;
    metalness?: number;
    emissive?: [number, number, number];
    emissiveIntensity?: number;
    diffuseMap?: Texture;
    emissiveMap?: Texture;
    opacityMap?: Texture;
    alphaTest?: number;
    tiling?: [number, number];
    unlit?: boolean;
    doubleSided?: boolean;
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

export interface AustinMaterials {
    // Road surfaces and markings (UVs in metres; tiling is per-metre).
    asphalt: StandardMaterial;
    shoulder: StandardMaterial;
    grass: StandardMaterial;
    concrete: StandardMaterial;
    guardrail: StandardMaterial;
    laneDash: StandardMaterial;
    lineWhite: StandardMaterial;
    lineAmber: StandardMaterial;
    // Structures and furniture.
    roofDark: StandardMaterial;
    poleDark: StandardMaterial;
    lampGlow: StandardMaterial;
    facadeRetail: StandardMaterial;
    facadeMotel: StandardMaterial;
    facadeWarehouse: StandardMaterial;
    gasFascia: StandardMaterial;
    gasPrice: StandardMaterial;
    window: StandardMaterial;
    // Nature.
    treeTrunk: StandardMaterial;
    treeFoliage: StandardMaterial;
    scrub: StandardMaterial;
    mesa: StandardMaterial;
    // Signs.
    interstateShield: StandardMaterial;
    // Vehicle rig.
    tyre: StandardMaterial;
    rim: StandardMaterial;
    bodyPaint: StandardMaterial;
    cladding: StandardMaterial;
    wheelWell: StandardMaterial;
    skidPlate: StandardMaterial;
    glass: StandardMaterial;
    headlight: StandardMaterial;
    drl: StandardMaterial;
    taillight: StandardMaterial;
    grille: StandardMaterial;
    licensePlate: StandardMaterial;
    screen: StandardMaterial;
    // Sky.
    sky: StandardMaterial;

    all: StandardMaterial[];
    destroy(): void;
}

export function createAustinMaterials(device: GraphicsDevice): AustinMaterials {
    const tex = createProceduralTextures(device);

    const asphalt = makeMaterial([1, 1, 1], {
        diffuseMap: tex.asphalt,
        tiling: [1 / 12, 1 / 12],
        gloss: 0.32,
        metalness: 0.04
    });
    const shoulder = makeMaterial([1, 1, 1], { diffuseMap: tex.shoulder, tiling: [1 / 9, 1 / 9], gloss: 0.25 });
    const grass = makeMaterial([1, 1, 1], { diffuseMap: tex.grass, tiling: [24, 24], gloss: 0.08 });
    const concrete = makeMaterial([1, 1, 1], { diffuseMap: tex.concrete, tiling: [1 / 4, 1 / 4], gloss: 0.12 });
    const guardrail = makeMaterial([1, 1, 1], {
        diffuseMap: tex.guardrail,
        tiling: [1 / 2.6, 1],
        gloss: 0.55,
        metalness: 0.85,
        doubleSided: true
    });
    const laneDash = makeMaterial([1, 1, 1], {
        opacityMap: tex.laneDash,
        alphaTest: 0.5,
        tiling: [1, 1 / 12],
        gloss: 0.2
    });
    const lineWhite = makeMaterial([0.86, 0.87, 0.9], { emissive: [0.2, 0.21, 0.24], gloss: 0.3 });
    const lineAmber = makeMaterial([0.82, 0.6, 0.16], { emissive: [0.22, 0.15, 0.02], gloss: 0.3 });

    const roofDark = makeMaterial([0.16, 0.16, 0.18], { gloss: 0.3, metalness: 0.3 });
    const poleDark = makeMaterial([0.11, 0.11, 0.13], { gloss: 0.4, metalness: 0.6 });
    const lampGlow = makeMaterial([0.2, 0.2, 0.2], { emissive: [1.0, 0.85, 0.6], emissiveIntensity: 2.2 });
    const facadeRetail = makeMaterial([1, 1, 1], { diffuseMap: tex.facadeRetail, gloss: 0.25 });
    const facadeMotel = makeMaterial([1, 1, 1], { diffuseMap: tex.facadeMotel, gloss: 0.2 });
    const facadeWarehouse = makeMaterial([1, 1, 1], {
        diffuseMap: tex.facadeWarehouse,
        gloss: 0.25,
        metalness: 0.15
    });
    const gasFascia = makeMaterial([1, 1, 1], { diffuseMap: tex.gasFascia, emissive: [0.35, 0.35, 0.35], gloss: 0.3 });
    const gasPrice = makeMaterial([1, 1, 1], { diffuseMap: tex.gasPrice, emissive: [0.4, 0.4, 0.4], gloss: 0.3 });
    const window = makeMaterial([0.2, 0.28, 0.36], { gloss: 0.8, metalness: 0.2, opacity: 0.55 });

    const treeTrunk = makeMaterial([0.34, 0.24, 0.16], { gloss: 0.15 });
    const treeFoliage = makeMaterial([0.28, 0.42, 0.2], { gloss: 0.1 });
    const scrub = makeMaterial([0.4, 0.45, 0.28], { gloss: 0.08 });
    const mesa = makeMaterial([0.48, 0.32, 0.22], { gloss: 0.05 });

    const interstateShield = makeMaterial([1, 1, 1], {
        diffuseMap: tex.interstateShield,
        emissive: [0.4, 0.4, 0.4],
        gloss: 0.4
    });

    const tyre = makeMaterial([1, 1, 1], { diffuseMap: tex.tread, gloss: 0.3, doubleSided: true });
    const rim = makeMaterial([0.78, 0.79, 0.82], { gloss: 0.9, metalness: 0.95, doubleSided: true });
    const bodyPaint = makeMaterial([0.11, 0.21, 0.44], { gloss: 0.9, metalness: 0.68 });
    const cladding = makeMaterial([0.08, 0.08, 0.1], { gloss: 0.3 });
    const wheelWell = makeMaterial([0.03, 0.03, 0.045], { gloss: 0.1 });
    const skidPlate = makeMaterial([0.58, 0.6, 0.63], { gloss: 0.6, metalness: 0.9 });
    const glass = makeMaterial([0.22, 0.3, 0.38], { gloss: 0.95, metalness: 0.1, doubleSided: true, opacity: 0.24 });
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

    const sky = makeMaterial([1, 1, 1], { diffuseMap: tex.sky, unlit: true, doubleSided: true });

    const all = [
        asphalt,
        shoulder,
        grass,
        concrete,
        guardrail,
        laneDash,
        lineWhite,
        lineAmber,
        roofDark,
        poleDark,
        lampGlow,
        facadeRetail,
        facadeMotel,
        facadeWarehouse,
        gasFascia,
        gasPrice,
        window,
        treeTrunk,
        treeFoliage,
        scrub,
        mesa,
        interstateShield,
        tyre,
        rim,
        bodyPaint,
        cladding,
        wheelWell,
        skidPlate,
        glass,
        headlight,
        drl,
        taillight,
        grille,
        licensePlate,
        screen,
        sky
    ];

    return {
        asphalt,
        shoulder,
        grass,
        concrete,
        guardrail,
        laneDash,
        lineWhite,
        lineAmber,
        roofDark,
        poleDark,
        lampGlow,
        facadeRetail,
        facadeMotel,
        facadeWarehouse,
        gasFascia,
        gasPrice,
        window,
        treeTrunk,
        treeFoliage,
        scrub,
        mesa,
        interstateShield,
        tyre,
        rim,
        bodyPaint,
        cladding,
        wheelWell,
        skidPlate,
        glass,
        headlight,
        drl,
        taillight,
        grille,
        licensePlate,
        screen,
        sky,
        all,
        destroy(): void {
            for (const m of all) {
                m.destroy();
            }
            tex.destroy();
        }
    };
}
