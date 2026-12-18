import { Color, StandardMaterial } from 'playcanvas';

/**
 * Shared material palette for the M1 dusk test-track facility.
 * Every material is created once and reused across the whole scene to keep
 * shader variants and state changes minimal on Chromebook-class hardware.
 */
export interface TrackMaterials {
    asphalt: StandardMaterial;
    grass: StandardMaterial;
    lineAmber: StandardMaterial;
    lineWhite: StandardMaterial;
    concrete: StandardMaterial;
    hazardRed: StandardMaterial;
    signBlue: StandardMaterial;
    signWhite: StandardMaterial;
    coneOrange: StandardMaterial;
    poleDark: StandardMaterial;
    lampGlow: StandardMaterial;
    mesa: StandardMaterial;
    building: StandardMaterial;
    rampYellow: StandardMaterial;
    tyre: StandardMaterial;
    rim: StandardMaterial;
    bodyPaint: StandardMaterial;
    glass: StandardMaterial;
    bumper: StandardMaterial;
    headlight: StandardMaterial;
    taillight: StandardMaterial;
    /** All created materials, for disposal. */
    all: StandardMaterial[];
    destroy(): void;
}

const mat = (
    diffuse: [number, number, number],
    options: {
        gloss?: number;
        metalness?: number;
        emissive?: [number, number, number];
        emissiveIntensity?: number;
    } = {}
): StandardMaterial => {
    const m = new StandardMaterial();
    m.diffuse = new Color(diffuse[0], diffuse[1], diffuse[2]);
    if (options.gloss !== undefined) {
        m.gloss = options.gloss;
    }
    if (options.metalness !== undefined) {
        m.metalness = options.metalness;
    }
    if (options.emissive) {
        m.emissive = new Color(options.emissive[0], options.emissive[1], options.emissive[2]);
    }
    if (options.emissiveIntensity !== undefined) {
        m.emissiveIntensity = options.emissiveIntensity;
    }
    m.update();
    return m;
};

/** Builds the full shared material palette for the test track and vehicle rig. */
export function createTrackMaterials(): TrackMaterials {
    const asphalt = mat([0.075, 0.078, 0.085], { gloss: 0.42, metalness: 0.05 });
    const grass = mat([0.12, 0.18, 0.09], { gloss: 0.1 });
    const lineAmber = mat([0.8, 0.55, 0.1], { emissive: [0.25, 0.16, 0.02] });
    const lineWhite = mat([0.82, 0.83, 0.86], { emissive: [0.22, 0.23, 0.26] });
    const concrete = mat([0.62, 0.61, 0.58], { gloss: 0.15 });
    const hazardRed = mat([0.55, 0.1, 0.09], { emissive: [0.14, 0.02, 0.02] });
    const signBlue = mat([0.07, 0.15, 0.38], { emissive: [0.02, 0.05, 0.14] });
    const signWhite = mat([0.9, 0.91, 0.94], { emissive: [0.45, 0.47, 0.5] });
    const coneOrange = mat([0.85, 0.32, 0.04], { emissive: [0.2, 0.07, 0.01] });
    const poleDark = mat([0.1, 0.1, 0.12], { gloss: 0.3, metalness: 0.4 });
    const lampGlow = mat([0.2, 0.2, 0.2], { emissive: [1.0, 0.85, 0.6], emissiveIntensity: 2.0 });
    const mesa = mat([0.42, 0.26, 0.18], { gloss: 0.05 });
    const building = mat([0.13, 0.14, 0.19], { gloss: 0.25, metalness: 0.2 });
    const rampYellow = mat([0.8, 0.62, 0.08], { emissive: [0.2, 0.15, 0.01] });
    const tyre = mat([0.045, 0.045, 0.05], { gloss: 0.25 });
    const rim = mat([0.55, 0.55, 0.58], { gloss: 0.8, metalness: 0.85 });
    const bodyPaint = mat([0.52, 0.07, 0.07], { gloss: 0.7, metalness: 0.35 });
    const glass = mat([0.04, 0.05, 0.08], { gloss: 0.95, metalness: 0.15 });
    const bumper = mat([0.06, 0.06, 0.07], { gloss: 0.35 });
    const headlight = mat([0.1, 0.1, 0.1], {
        emissive: [1.0, 0.92, 0.72],
        emissiveIntensity: 3.0
    });
    const taillight = mat([0.1, 0.02, 0.02], {
        emissive: [1.0, 0.1, 0.06],
        emissiveIntensity: 2.4
    });

    const all = [
        asphalt,
        grass,
        lineAmber,
        lineWhite,
        concrete,
        hazardRed,
        signBlue,
        signWhite,
        coneOrange,
        poleDark,
        lampGlow,
        mesa,
        building,
        rampYellow,
        tyre,
        rim,
        bodyPaint,
        glass,
        bumper,
        headlight,
        taillight
    ];

    return {
        asphalt,
        grass,
        lineAmber,
        lineWhite,
        concrete,
        hazardRed,
        signBlue,
        signWhite,
        coneOrange,
        poleDark,
        lampGlow,
        mesa,
        building,
        rampYellow,
        tyre,
        rim,
        bodyPaint,
        glass,
        bumper,
        headlight,
        taillight,
        all,
        destroy(): void {
            for (const m of all) {
                m.destroy();
            }
        }
    };
}
