import { Color, Entity, FOG_LINEAR, FogParams, MeshInstance, Quat, Vec3 } from 'playcanvas';
import type { AppBase, GraphicsDevice, Mesh, StandardMaterial } from 'playcanvas';

import { VEHICLE_SPEC } from '../../gameplay/vehicle/vehicleSpec.ts';
import type { Vec3Tuple } from '../../gameplay/vehicle/vehicleSpec.ts';
import { buildRimMesh, buildSkyDomeMesh, buildTyreMesh } from '../../rendering/proceduralMesh.ts';

import type { ResetPoint, TestTrackScene } from './testTrackTypes.ts';
import { createTrackMaterials } from './trackMaterials.ts';
import type { TrackMaterials } from './trackMaterials.ts';

/**
 * AmeriDrive M1 realistic Texas highway corridor. A golden-hour interstate
 * outskirts scene built entirely from procedural PlayCanvas geometry and
 * canvas textures (no external assets): a three-lane one-way carriageway with
 * worn markings and W-beam guardrails, a signed highway exit ("EXIT 238A")
 * diverging to a frontage-road service area, an overpass bridge, roadside
 * buildings (gas station, motel, warehouse), billboards, trees and distant
 * hill-country mesas, plus a detailed SUV rig and chase camera.
 *
 * Colliders are intentionally minimal and never intrude into the drivable
 * lanes: ground, guardrails and the visible end barriers are the only physics
 * objects. Every roadside prop is visual-only.
 */

// --- Corridor layout (metres). Carriageway x in [-8, 8]; +Z is forward. ---
const ROAD_START_Z = -288;
const ROAD_END_Z = 520;
const GUARDRAIL_X = 9.3;
const EXIT_GORE_Z = 110;
const EXIT_POST_Z = 205;

interface BoxOptions {
    castShadows?: boolean;
    receiveShadows?: boolean;
    euler?: Vec3Tuple;
}

function addBox(
    parent: Entity,
    name: string,
    material: StandardMaterial,
    position: Vec3Tuple,
    scale: Vec3Tuple,
    options: BoxOptions = {}
): Entity {
    const entity = new Entity(name);
    entity.addComponent('render', {
        type: 'box',
        material,
        castShadows: options.castShadows ?? false,
        receiveShadows: options.receiveShadows ?? true
    });
    entity.setLocalPosition(position[0], position[1], position[2]);
    if (options.euler) {
        entity.setLocalEulerAngles(options.euler[0], options.euler[1], options.euler[2]);
    }
    entity.setLocalScale(scale[0], scale[1], scale[2]);
    parent.addChild(entity);
    return entity;
}

function addPrimitive(
    parent: Entity,
    name: string,
    type: 'cylinder' | 'sphere' | 'cone' | 'capsule' | 'plane',
    material: StandardMaterial,
    position: Vec3Tuple,
    scale: Vec3Tuple,
    options: BoxOptions = {}
): Entity {
    const entity = new Entity(name);
    entity.addComponent('render', {
        type,
        material,
        castShadows: options.castShadows ?? false,
        receiveShadows: options.receiveShadows ?? true
    });
    entity.setLocalPosition(position[0], position[1], position[2]);
    if (options.euler) {
        entity.setLocalEulerAngles(options.euler[0], options.euler[1], options.euler[2]);
    }
    entity.setLocalScale(scale[0], scale[1], scale[2]);
    parent.addChild(entity);
    return entity;
}

/** Attaches a pre-built custom mesh (tyre/rim/sky) to a new entity. */
function addCustomMesh(
    parent: Entity,
    name: string,
    mesh: Mesh,
    material: StandardMaterial,
    castShadows = false,
    receiveShadows = true
): Entity {
    const entity = new Entity(name);
    const instance = new MeshInstance(mesh, material);
    instance.castShadows = castShadows;
    entity.addComponent('render', {
        meshInstances: [instance],
        castShadows,
        receiveShadows
    });
    parent.addChild(entity);
    return entity;
}

/** A thin box sign face carrying a canvas texture (readable text/shield). */
function addSign(
    parent: Entity,
    name: string,
    material: StandardMaterial,
    position: Vec3Tuple,
    width: number,
    height: number,
    euler: Vec3Tuple = [0, 0, 0]
): Entity {
    return addBox(parent, name, material, position, [width, height, 0.06], { euler, castShadows: false });
}

interface StaticBoxOptions extends BoxOptions {
    position: Vec3Tuple;
    halfExtents: Vec3Tuple;
    friction?: number;
    restitution?: number;
    /** When set, a visual box (scaled to the collider) is attached to the same entity. */
    material?: StandardMaterial;
}

function addStaticBox(parent: Entity, name: string, options: StaticBoxOptions): Entity {
    const entity = new Entity(name);
    if (options.material) {
        const he = options.halfExtents;
        entity.addComponent('render', {
            type: 'box',
            material: options.material,
            castShadows: options.castShadows ?? false,
            receiveShadows: options.receiveShadows ?? true
        });
        entity.setLocalScale(he[0] * 2, he[1] * 2, he[2] * 2);
        entity.setLocalPosition(options.position[0], options.position[1], options.position[2]);
        if (options.euler) {
            entity.setLocalEulerAngles(options.euler[0], options.euler[1], options.euler[2]);
        }
    }
    entity.addComponent('collision', {
        type: 'box',
        halfExtents: new Vec3(options.halfExtents[0], options.halfExtents[1], options.halfExtents[2])
    });
    entity.addComponent('rigidbody', {
        type: 'static',
        friction: options.friction ?? 0.7,
        restitution: options.restitution ?? 0.2
    });
    if (!options.material) {
        entity.setLocalPosition(options.position[0], options.position[1], options.position[2]);
        if (options.euler) {
            entity.setLocalEulerAngles(options.euler[0], options.euler[1], options.euler[2]);
        }
    }
    parent.addChild(entity);
    return entity;
}

function buildRoadSurface(root: Entity, mats: TrackMaterials): void {
    // Textured asphalt carriageway, top face at y = 0.
    addBox(
        root,
        'RoadAsphalt',
        mats.asphalt,
        [0, -0.1, (ROAD_START_Z + ROAD_END_Z) / 2],
        [16, 0.2, ROAD_END_Z - ROAD_START_Z],
        { receiveShadows: true }
    );
    // Paved shoulders (rumble strips sit on top of these).
    addBox(
        root,
        'RoadShoulderWest',
        mats.shoulder,
        [-8.7, -0.08, (ROAD_START_Z + ROAD_END_Z) / 2],
        [1.4, 0.16, ROAD_END_Z - ROAD_START_Z]
    );
    addBox(
        root,
        'RoadShoulderEast',
        mats.shoulder,
        [8.7, -0.08, (ROAD_START_Z + ROAD_END_Z) / 2],
        [1.4, 0.16, ROAD_END_Z - ROAD_START_Z]
    );
    // Grass verges beyond the shoulders.
    addBox(
        root,
        'RoadGrassWest',
        mats.grass,
        [-78, -0.11, (ROAD_START_Z + ROAD_END_Z) / 2],
        [140, 0.2, ROAD_END_Z - ROAD_START_Z + 120]
    );
    addBox(
        root,
        'RoadGrassEast',
        mats.grass,
        [78, -0.11, (ROAD_START_Z + ROAD_END_Z) / 2],
        [140, 0.2, ROAD_END_Z - ROAD_START_Z + 120]
    );

    // Ground colliders: overlapping 2 m-thick slabs, top at y = 0. Splitting
    // keeps Bullet raycasts stable (no single very-large thin box).
    const slabLength = 180;
    const slabZ = [-150, 30, 210, 390];
    let index = 0;
    for (const z of slabZ) {
        addStaticBox(root, `RoadGroundCollider${++index}`, {
            halfExtents: [80, 2, slabLength],
            position: [0, -2, z],
            friction: 0.9,
            restitution: 0.05
        });
    }
}

/**
 * W-beam guardrails along both shoulders. The west (left, -X) rail opens for
 * the highway exit on the driver's right: a solid run to the gore, then a
 * resumed run after the ramp mouth. Physics uses the same verified barrier
 * collider boxes (x = +/-9.3) as before.
 */
function buildGuardrails(root: Entity, mats: TrackMaterials): void {
    // East rail: continuous full length (no exit on this side).
    addStaticBox(root, 'GuardrailColliderEast', {
        halfExtents: [0.4, 0.55, 400],
        position: [GUARDRAIL_X, 0.55, 105],
        friction: 0.4,
        restitution: 0.3
    });
    addBox(root, 'GuardrailBeamEast', mats.guardrail, [GUARDRAIL_X, 0.78, 105], [0.09, 0.34, 800]);

    // West rail: solid up to the exit gore, then resumed after the ramp mouth.
    addStaticBox(root, 'GuardrailColliderWest', {
        halfExtents: [0.4, 0.55, (EXIT_GORE_Z - ROAD_START_Z) / 2],
        position: [-GUARDRAIL_X, 0.55, (ROAD_START_Z + EXIT_GORE_Z) / 2],
        friction: 0.4,
        restitution: 0.3
    });
    addStaticBox(root, 'GuardrailColliderWestPost', {
        halfExtents: [0.4, 0.55, (ROAD_END_Z - EXIT_POST_Z) / 2 + 5],
        position: [-GUARDRAIL_X, 0.55, (EXIT_POST_Z + ROAD_END_Z) / 2],
        friction: 0.4,
        restitution: 0.3
    });
    addBox(
        root,
        'GuardrailBeamWest',
        mats.guardrail,
        [-GUARDRAIL_X, 0.78, (ROAD_START_Z + EXIT_GORE_Z) / 2],
        [0.09, 0.34, EXIT_GORE_Z - ROAD_START_Z]
    );
    addBox(
        root,
        'GuardrailBeamWestPost',
        mats.guardrail,
        [-GUARDRAIL_X, 0.78, (EXIT_POST_Z + ROAD_END_Z) / 2],
        [0.09, 0.34, ROAD_END_Z - EXIT_POST_Z]
    );

    // Galvanized posts every ~90 m on both sides.
    for (const side of [-1, 1] as const) {
        const name = side < 0 ? 'West' : 'East';
        for (let i = 0; i < 9; i++) {
            const z = ROAD_START_Z + 40 + i * 90;
            addBox(
                root,
                `GuardrailPost${name}${i + 1}`,
                mats.poleDark,
                [GUARDRAIL_X * side, 0.42, z],
                [0.14, 0.84, 0.14]
            );
        }
    }
}

/** Visible, signed end treatments at both ends of the corridor. */
function buildEndBarriers(root: Entity, mats: TrackMaterials): void {
    // Rear barrier behind the spawn (out of view, stops reverse travel).
    addStaticBox(root, 'BarrierBack', {
        halfExtents: [10, 0.8, 0.5],
        position: [0, 0.8, ROAD_START_Z],
        material: mats.concrete,
        castShadows: true,
        friction: 0.4,
        restitution: 0.3
    });
    addBox(root, 'BarrierBackCap', mats.hazardChevron, [0, 1.69, ROAD_START_Z], [20.2, 0.18, 1.04]);

    // Far end: a wide, chevron-faced jersey barrier clearly visible well before
    // the fog takes over, preceded by a "ROAD ENDS" warning sign.
    addStaticBox(root, 'BarrierEnd', {
        halfExtents: [10, 0.6, 0.6],
        position: [0, 0.6, ROAD_END_Z],
        material: mats.concrete,
        castShadows: true,
        friction: 0.4,
        restitution: 0.3
    });
    addBox(root, 'BarrierEndCap', mats.hazardChevron, [0, 1.25, ROAD_END_Z - 0.32], [20.2, 0.85, 0.06]);
    addSign(root, 'RoadEndsSign', mats.signRoadEnds, [10.5, 6.2, ROAD_END_Z - 130], 6, 3, [0, 180, 0]);
    addBox(root, 'RoadEndsSignPost', mats.poleDark, [10.5, 4.0, ROAD_END_Z - 130], [0.25, 8, 0.25], {
        castShadows: true
    });
}

/** Edge lines, rumble strips and dashed lane dividers (single tiled plane). */
function buildMarkings(root: Entity, mats: TrackMaterials): void {
    const midZ = (ROAD_START_Z + ROAD_END_Z) / 2;
    const length = ROAD_END_Z - ROAD_START_Z;
    addBox(root, 'MarkEdgeWest', mats.lineAmber, [-7.5, 0.012, midZ], [0.18, 0.02, length]);
    addBox(root, 'MarkEdgeEast', mats.lineWhite, [7.5, 0.012, midZ], [0.18, 0.02, length]);
    // Shoulder rumble strips.
    addBox(root, 'MarkRumbleWest', mats.rumble, [-7.9, 0.008, midZ], [0.24, 0.02, length]);
    addBox(root, 'MarkRumbleEast', mats.rumble, [7.9, 0.008, midZ], [0.24, 0.02, length]);
    // Dashed lane dividers: one alpha-tested plane per divider row (x = +/-2.5).
    addBox(root, 'MarkLaneDashWest', mats.laneDash, [-2.5, 0.012, midZ], [0.16, 0.02, length]);
    addBox(root, 'MarkLaneDashEast', mats.laneDash, [2.5, 0.012, midZ], [0.16, 0.02, length]);
}

/** Overhead guide-sign gantry near the spawn with columns beyond the shoulder. */
function buildGuideSignGantry(root: Entity, mats: TrackMaterials): void {
    const z = -212;
    addBox(root, 'GantryColumnWest', mats.poleDark, [-11.5, 3.5, z], [0.35, 7, 0.35], { castShadows: true });
    addBox(root, 'GantryColumnEast', mats.poleDark, [11.5, 3.5, z], [0.35, 7, 0.35], { castShadows: true });
    addBox(root, 'GantryBeam', mats.poleDark, [0, 7.15, z], [12.4, 0.32, 0.32], { castShadows: true });
    // Green destination panel and Interstate shield (face oncoming traffic).
    addSign(root, 'GantrySignDestination', mats.signDestination, [2.4, 6.1, z - 0.4], 6.4, 3.2, [0, 180, 0]);
    addSign(root, 'GantrySignShield', mats.interstateShield, [-6.6, 6.1, z - 0.4], 1.9, 1.9, [0, 180, 0]);
    addBox(root, 'GantrySignBack', mats.poleDark, [0, 6.1, z + 0.1], [12.4, 2.1, 0.04]);
}

/**
 * Signed highway exit diverging to the driver's right (US right-hand traffic:
 * -X while driving +Z): advance exit sign, gore chevron island, off-ramp and a
 * frontage road / service area. The centre lanes stay clear; the west
 * guardrail opens only for the ramp mouth.
 */
function buildExit(root: Entity, mats: TrackMaterials): void {
    // Advance exit sign on the right shoulder before the gore.
    addSign(root, 'ExitAdvanceSign', mats.signExit, [-12.5, 6.0, 70], 5.4, 2.7, [0, 180, 0]);
    addBox(root, 'ExitAdvanceSignPost', mats.poleDark, [-12.2, 3.0, 70], [0.22, 6, 0.22], { castShadows: true });

    // Gore chevron island at the divergence point.
    addBox(root, 'GoreIsland', mats.goreChevron, [-9.9, 0.015, 109], [1.7, 0.03, 14]);

    // Off-ramp: an angled asphalt band peeling off to the frontage road.
    addBox(root, 'OffRamp', mats.asphalt, [-21.5, -0.06, 160], [7, 0.12, 92], { euler: [0, -13, 0] });
    // Frontage road (service road) running parallel to the highway.
    addBox(root, 'FrontageRoad', mats.asphalt, [-35, -0.05, 260], [6, 0.1, 220]);

    // Exit direction sign for the ramp.
    addSign(root, 'ExitDirectionSign', mats.signFrontage, [-13.5, 6.0, 130], 5.6, 2.8, [0, 180, 0]);
    addBox(root, 'ExitDirectionSignPost', mats.poleDark, [-13.2, 3.0, 130], [0.22, 6, 0.22], { castShadows: true });
}

/** Concrete overpass crossing the highway; piers sit beyond the shoulders. */
function buildOverpass(root: Entity, mats: TrackMaterials): void {
    const z = -70;
    for (const side of [-1, 1] as const) {
        // Pier columns.
        addBox(root, `OverpassPier${side < 0 ? 'West' : 'East'}`, mats.concrete, [14 * side, 3.3, z], [0.9, 6.6, 2.2], {
            castShadows: true
        });
        // Abutment slope (visual).
        addBox(
            root,
            `OverpassAbutment${side < 0 ? 'West' : 'East'}`,
            mats.concrete,
            [14 * side, 0.5, z],
            [1.4, 1.0, 3.0]
        );
    }
    // Deck slab and girders.
    addBox(root, 'OverpassDeck', mats.concrete, [0, 7.1, z], [30, 0.6, 14], { castShadows: true });
    addBox(root, 'OverpassGirderWest', mats.concrete, [-3, 6.4, z], [0.5, 0.8, 14]);
    addBox(root, 'OverpassGirderEast', mats.concrete, [3, 6.4, z], [0.5, 0.8, 14]);
    // Parapet railings.
    addBox(root, 'OverpassRailNorth', mats.concrete, [0, 7.9, z - 6.8], [30, 1.0, 0.4]);
    addBox(root, 'OverpassRailSouth', mats.concrete, [0, 7.9, z + 6.8], [30, 1.0, 0.4]);
}

/** Gas station with canopy, pumps, convenience store and signs (west side). */
function buildGasStation(root: Entity, mats: TrackMaterials): void {
    const x = -26;
    const z = 230;
    // Canopy roof.
    addBox(root, 'GasCanopy', mats.roofDark, [x, 4.6, z], [8, 0.4, 7], { castShadows: true });
    addBox(root, 'GasCanopyFascia', mats.roofDark, [x, 4.35, z + 3.6], [8.4, 0.7, 0.1]);
    // Canopy columns.
    let columnIndex = 0;
    for (const [cx, cz] of [
        [x - 3.5, z - 3],
        [x + 3.5, z - 3],
        [x - 3.5, z + 3],
        [x + 3.5, z + 3]
    ] as const) {
        addBox(root, `GasColumn${++columnIndex}`, mats.poleDark, [cx, 2.3, cz], [0.35, 4.6, 0.35]);
    }
    // Pump islands.
    addBox(root, 'GasPump1', mats.cladding, [x - 2.5, 0.8, z - 1.5], [0.7, 1.6, 2.6]);
    addBox(root, 'GasPump2', mats.cladding, [x + 2.5, 0.8, z - 1.5], [0.7, 1.6, 2.6]);
    addBox(root, 'GasPumpBase', mats.concrete, [x, 0.06, z - 1.5], [6, 0.12, 4]);
    // Convenience store behind the pumps.
    addBox(root, 'GasStore', mats.facadeRetail, [x, 2.5, z + 7], [8, 5, 5], { castShadows: true });
    addBox(root, 'GasStoreRoof', mats.roofDark, [x, 5.1, z + 7], [8.4, 0.4, 5.4]);
    // Tall roadside sign + price board facing the highway (east).
    addSign(root, 'GasSign', mats.gasFascia, [x, 8.4, z + 13], 8, 2, [0, 90, 0]);
    addBox(root, 'GasSignPole', mats.poleDark, [x, 4.4, z + 13], [0.3, 8.8, 0.3], { castShadows: true });
    addSign(root, 'GasPriceSign', mats.gasPrice, [x - 6, 3.4, z + 13], 3.4, 1.7, [0, 90, 0]);
    addBox(root, 'GasPricePole', mats.poleDark, [x - 6, 1.7, z + 13], [0.2, 3.4, 0.2]);
}

/** Roadside motel, warehouse and billboards with real presence. */
function buildBuildings(root: Entity, mats: TrackMaterials): void {
    // Motel (west side, visible early from the corridor).
    addBox(root, 'MotelBody', mats.facadeMotel, [-26, 3.6, 60], [14, 7.2, 6], { castShadows: true });
    addBox(root, 'MotelRoof', mats.roofDark, [-26, 7.3, 60], [14.4, 0.4, 6.4]);
    // Ground-floor awning facing the road.
    addBox(root, 'MotelAwning', mats.roofDark, [-26, 2.5, 64.6], [14, 0.2, 1.2]);
    addSign(root, 'MotelSign', mats.billboardInn, [-26, 5.0, 76], 7, 3.5, [0, 90, 0]);

    // Warehouse / industrial (east side, balancing the exit-side services).
    addBox(root, 'WarehouseBody', mats.facadeWarehouse, [34, 4.5, 260], [20, 9, 12], { castShadows: true });
    addBox(root, 'WarehouseRoof', mats.roofDark, [34, 9.1, 260], [20.4, 0.4, 12.4]);

    // Billboard pair framing the highway.
    addSign(root, 'BillboardGas', mats.billboardGas, [-19, 5.5, 160], 10, 5, [0, 90, 0]);
    addBox(root, 'BillboardGasPole', mats.poleDark, [-19, 2.6, 160], [0.3, 5.2, 0.3]);
    addSign(root, 'BillboardInn', mats.billboardInn, [19, 5.5, 300], 10, 5, [0, -90, 0]);
    addBox(root, 'BillboardInnPole', mats.poleDark, [19, 2.6, 300], [0.3, 5.2, 0.3]);
}

/** Low-poly juniper/oak trees, bushes and scrub along the verges. */
function buildVegetation(root: Entity, mats: TrackMaterials): void {
    const trees: [number, number, number][] = [
        [-13, -180, 1],
        [-14, -80, 0.8],
        [13, -120, 1.1],
        [-12.5, 20, 0.9],
        [13.5, 40, 1],
        [-46, 150, 0.8],
        [14, 200, 1.2],
        [-12, 260, 0.9],
        [13, 340, 1],
        [-13.5, 420, 0.8],
        [20, 260, 0.7],
        [44, 300, 0.9],
        [-20, 90, 0.8],
        [18, -40, 1]
    ];
    let index = 0;
    for (const [x, z, s] of trees) {
        addPrimitive(
            root,
            `Tree${++index}Trunk`,
            'cylinder',
            mats.treeTrunk,
            [x, 1.4 * s, z],
            [0.28 * s, 2.8 * s, 0.28 * s]
        );
        addPrimitive(
            root,
            `Tree${index}Crown`,
            'sphere',
            mats.treeFoliage,
            [x, 3.6 * s, z],
            [2.4 * s, 2.2 * s, 2.4 * s],
            {
                castShadows: true
            }
        );
    }
    // Low scrub bushes.
    const bushes: [number, number][] = [
        [-11, -150],
        [11, -90],
        [-11, 90],
        [11, 170],
        [-11, 320],
        [11, 460],
        [15, 230],
        [-15, 30]
    ];
    for (const [x, z] of bushes) {
        addPrimitive(root, `Bush${x}${z}`, 'sphere', mats.scrub, [x, 0.5, z], [1.6, 1.0, 1.6]);
    }
}

/** Highway light poles with mast arms over the shoulder. */
function buildStreetlights(root: Entity, mats: TrackMaterials): void {
    const poles: [number, number][] = [
        [-180, -1],
        [-60, 1],
        [60, -1],
        [180, 1],
        [300, -1],
        [420, 1]
    ];
    let index = 0;
    for (const [z, side] of poles) {
        addBox(root, `LightPole${++index}`, mats.poleDark, [12.5 * side, 5, z], [0.24, 10, 0.24]);
        addBox(root, `LightPoleArm${index}`, mats.poleDark, [11.6 * side, 9.9, z], [1.9, 0.14, 0.14]);
        addBox(root, `LightPoleHead${index}`, mats.lampGlow, [10.9 * side, 9.78, z], [0.75, 0.16, 0.4]);
    }
}

/** Distant Texas hill-country mesas and rolling hills. */
function buildScenery(root: Entity, mats: TrackMaterials): void {
    const mesas: [number, number, number, number, number][] = [
        [-80, 9, -160, 80, 18],
        [-95, 11, 90, 100, 22],
        [85, 8, -290, 80, 16],
        [100, 13, 230, 120, 26],
        [90, 10, 480, 110, 20]
    ];
    let index = 0;
    for (const [x, y, z, sx, sy] of mesas) {
        addPrimitive(root, `Mesa${++index}`, 'cylinder', mats.mesa, [x, y, z], [sx, sy, sx]);
    }
    const hills: [number, number, number, number, number][] = [
        [60, 6, -130, 70, 12],
        [-60, 7, 300, 80, 14],
        [70, 5, 360, 60, 10]
    ];
    index = 0;
    for (const [x, y, z, sx, sy] of hills) {
        addPrimitive(root, `Hill${++index}`, 'cone', mats.mesa, [x, y, z], [sx, sy, sx]);
    }
}

/**
 * Crossover SUV shell sized from `VEHICLE_SPEC` wheels (radius/width read from
 * `wheels[0]`). Car forward = +Z; children align with the collision box. The
 * painted body sits narrower than the wheel track with dark cladding and
 * flared arches, so the large tyres protrude clearly on both sides and read
 * from the default chase camera.
 */
function buildVehicleRig(
    root: Entity,
    mats: TrackMaterials,
    device: GraphicsDevice
): { chassis: Entity; wheels: Entity[] } {
    const [spawnX, spawnY, spawnZ] = VEHICLE_SPEC.spawn.position;

    const chassis = new Entity('VehicleChassis');
    chassis.addComponent('collision', {
        type: 'box',
        halfExtents: new Vec3(...VEHICLE_SPEC.chassisHalfExtents)
    });
    chassis.addComponent('rigidbody', {
        type: 'dynamic',
        mass: VEHICLE_SPEC.massKg,
        linearDamping: VEHICLE_SPEC.linearDamping,
        angularDamping: VEHICLE_SPEC.angularDamping,
        friction: 0.4,
        restitution: 0.15
    });
    chassis.setLocalPosition(spawnX, spawnY, spawnZ);
    chassis.setLocalEulerAngles(
        VEHICLE_SPEC.spawn.rotationDeg[0],
        VEHICLE_SPEC.spawn.rotationDeg[1],
        VEHICLE_SPEC.spawn.rotationDeg[2]
    );
    root.addChild(chassis);

    // Wheel dimensions and stance, sourced from the spec so the visual always
    // tracks the physics wheel (radius 0.44 m, width 0.31 m, track 0.94 m).
    const wheelSpec = VEHICLE_SPEC.wheels[0];
    const trackX = Math.abs(wheelSpec.localPosition[0]);
    const axleZ = Math.abs(wheelSpec.localPosition[2]);
    const bodyHalf = 0.78;
    const bumperHalf = 0.86;

    const parts: {
        name: string;
        material: StandardMaterial;
        position: Vec3Tuple;
        scale: Vec3Tuple;
        castShadows?: boolean;
        euler?: Vec3Tuple;
    }[] = [
        // Dark underbody / wheel-well recesses for contrast behind the tyres.
        { name: 'Underbody', material: mats.wheelWell, position: [0, -0.34, 0], scale: [1.62, 0.14, 3.7] },
        // Lower body tub (narrower than the wheel track).
        {
            name: 'BodyLower',
            material: mats.bodyPaint,
            position: [0, -0.02, 0],
            scale: [bodyHalf * 2, 0.52, 4.2],
            castShadows: true
        },
        // Hood (slightly raked).
        {
            name: 'Hood',
            material: mats.bodyPaint,
            position: [0, 0.34, 1.55],
            scale: [1.5, 0.14, 1.0],
            castShadows: true,
            euler: [4, 0, 0]
        },
        // Cabin (beltline + doors) and roof (raked roofline).
        {
            name: 'Cabin',
            material: mats.bodyPaint,
            position: [0, 0.64, -0.35],
            scale: [1.5, 0.5, 1.9],
            castShadows: true
        },
        {
            name: 'Roof',
            material: mats.bodyPaint,
            position: [0, 0.93, -0.4],
            scale: [1.42, 0.07, 1.7],
            castShadows: true,
            euler: [2, 0, 0]
        },
        // Glasshouse (raked windshield and rear glass).
        {
            name: 'Windshield',
            material: mats.glass,
            position: [0, 0.73, 0.68],
            scale: [1.38, 0.52, 0.1],
            euler: [34, 0, 0]
        },
        {
            name: 'RearGlass',
            material: mats.glass,
            position: [0, 0.71, -1.28],
            scale: [1.36, 0.44, 0.1],
            euler: [-28, 0, 0]
        },
        { name: 'SideGlassWest', material: mats.glass, position: [-0.73, 0.71, -0.4], scale: [0.04, 0.34, 1.5] },
        { name: 'SideGlassEast', material: mats.glass, position: [0.73, 0.71, -0.4], scale: [0.04, 0.34, 1.5] },
        // Tailgate (narrow so the rear tyres protrude visibly from behind).
        {
            name: 'Tailgate',
            material: mats.bodyPaint,
            position: [0, 0.34, -2.06],
            scale: [1.48, 0.62, 0.18],
            castShadows: true
        },
        // Bumpers with dark cladding.
        {
            name: 'BumperFront',
            material: mats.cladding,
            position: [0, -0.12, 2.1],
            scale: [bumperHalf * 2, 0.3, 0.26],
            castShadows: true
        },
        {
            name: 'BumperRear',
            material: mats.cladding,
            position: [0, -0.12, -2.1],
            scale: [bumperHalf * 2, 0.3, 0.26],
            castShadows: true
        },
        // Silver skid plates under each bumper.
        { name: 'SkidFront', material: mats.skidPlate, position: [0, -0.22, 2.12], scale: [1.4, 0.05, 0.26] },
        { name: 'SkidRear', material: mats.skidPlate, position: [0, -0.22, -2.12], scale: [1.4, 0.05, 0.26] },
        // Flared wheel-arch lips over each wheel (thin, above the tyre).
        {
            name: 'ArchFrontWest',
            material: mats.cladding,
            position: [-trackX, 0.46, axleZ],
            scale: [0.4, 0.1, 0.82],
            castShadows: true
        },
        {
            name: 'ArchFrontEast',
            material: mats.cladding,
            position: [trackX, 0.46, axleZ],
            scale: [0.4, 0.1, 0.82],
            castShadows: true
        },
        {
            name: 'ArchRearWest',
            material: mats.cladding,
            position: [-trackX, 0.46, -axleZ],
            scale: [0.4, 0.1, 0.82],
            castShadows: true
        },
        {
            name: 'ArchRearEast',
            material: mats.cladding,
            position: [trackX, 0.46, -axleZ],
            scale: [0.4, 0.1, 0.82],
            castShadows: true
        },
        // Rocker cladding (side skirts).
        { name: 'RockerWest', material: mats.cladding, position: [-0.78, -0.22, 0], scale: [0.06, 0.16, 2.3] },
        { name: 'RockerEast', material: mats.cladding, position: [0.78, -0.22, 0], scale: [0.06, 0.16, 2.3] },
        // Beltline trim.
        { name: 'BeltlineWest', material: mats.cladding, position: [-0.76, 0.62, -0.4], scale: [0.03, 0.05, 1.9] },
        { name: 'BeltlineEast', material: mats.cladding, position: [0.76, 0.62, -0.4], scale: [0.03, 0.05, 1.9] },
        // Roof spoiler and rails.
        { name: 'RoofSpoiler', material: mats.bodyPaint, position: [0, 0.99, -1.38], scale: [1.38, 0.05, 0.24] },
        { name: 'RoofRailWest', material: mats.cladding, position: [-0.52, 1.0, -0.35], scale: [0.05, 0.05, 1.6] },
        { name: 'RoofRailEast', material: mats.cladding, position: [0.52, 1.0, -0.35], scale: [0.05, 0.05, 1.6] },
        // Mirrors.
        {
            name: 'MirrorWest',
            material: mats.bodyPaint,
            position: [-1.02, 0.62, 0.78],
            scale: [0.2, 0.12, 0.14],
            castShadows: true
        },
        {
            name: 'MirrorEast',
            material: mats.bodyPaint,
            position: [1.02, 0.62, 0.78],
            scale: [0.2, 0.12, 0.14],
            castShadows: true
        },
        // Front lighting: headlights + daytime running lights.
        { name: 'HeadlightWest', material: mats.headlight, position: [-0.52, 0.3, 2.14], scale: [0.44, 0.12, 0.06] },
        { name: 'HeadlightEast', material: mats.headlight, position: [0.52, 0.3, 2.14], scale: [0.44, 0.12, 0.06] },
        { name: 'DrlWest', material: mats.drl, position: [-0.52, 0.15, 2.14], scale: [0.4, 0.04, 0.04] },
        { name: 'DrlEast', material: mats.drl, position: [0.52, 0.15, 2.14], scale: [0.4, 0.04, 0.04] },
        // Rear lighting: outboard lamps + full-width light bar.
        { name: 'TaillightWest', material: mats.taillight, position: [-0.7, 0.4, -2.16], scale: [0.26, 0.13, 0.06] },
        { name: 'TaillightEast', material: mats.taillight, position: [0.7, 0.4, -2.16], scale: [0.26, 0.13, 0.06] },
        { name: 'TailLightBar', material: mats.taillight, position: [0, 0.56, -2.16], scale: [1.3, 0.06, 0.04] },
        // Grille and trim.
        { name: 'Grille', material: mats.grille, position: [0, 0.32, 2.18], scale: [0.9, 0.28, 0.05] },
        { name: 'GrilleSlat1', material: mats.grille, position: [0, 0.4, 2.2], scale: [0.9, 0.03, 0.02] },
        { name: 'GrilleSlat2', material: mats.grille, position: [0, 0.32, 2.2], scale: [0.9, 0.03, 0.02] },
        { name: 'GrilleSlat3', material: mats.grille, position: [0, 0.24, 2.2], scale: [0.9, 0.03, 0.02] },
        // License plates.
        { name: 'PlateFront', material: mats.licensePlate, position: [0, 0.08, 2.2], scale: [0.4, 0.2, 0.02] },
        { name: 'PlateRear', material: mats.licensePlate, position: [0, 0.32, -2.18], scale: [0.4, 0.2, 0.02] },
        // Exhaust tips.
        { name: 'ExhaustWest', material: mats.rim, position: [-0.32, -0.26, -2.18], scale: [0.12, 0.12, 0.08] },
        { name: 'ExhaustEast', material: mats.rim, position: [0.32, -0.26, -2.18], scale: [0.12, 0.12, 0.08] },
        // --- Cockpit interior (visible through the tinted glass from the cockpit camera). ---
        { name: 'Headliner', material: mats.wheelWell, position: [0, 0.855, -0.35], scale: [1.36, 0.035, 1.72] },
        { name: 'DashboardMain', material: mats.cladding, position: [0, 0.5, 0.44], scale: [1.34, 0.22, 0.3] },
        { name: 'DashboardTop', material: mats.wheelWell, position: [0, 0.62, 0.48], scale: [1.36, 0.06, 0.28] },
        {
            name: 'CenterScreen',
            material: mats.screen,
            position: [0, 0.63, 0.315],
            scale: [0.32, 0.17, 0.025],
            euler: [-12, 0, 0]
        },
        { name: 'CenterConsole', material: mats.cladding, position: [0, 0.28, 0.02], scale: [0.28, 0.24, 0.7] },
        { name: 'ClusterHood', material: mats.wheelWell, position: [0.34, 0.655, 0.4], scale: [0.4, 0.05, 0.24] },
        {
            name: 'InstrumentPanel',
            material: mats.screen,
            position: [0.34, 0.64, 0.335],
            scale: [0.32, 0.12, 0.025],
            euler: [-14, 0, 0]
        },
        { name: 'SeatDriverBase', material: mats.cladding, position: [0.34, -0.02, -0.38], scale: [0.5, 0.16, 0.55] },
        {
            name: 'SeatDriverBack',
            material: mats.cladding,
            position: [0.34, 0.34, -0.69],
            scale: [0.5, 0.66, 0.14],
            euler: [8, 0, 0]
        },
        {
            name: 'SeatDriverHeadrest',
            material: mats.cladding,
            position: [0.34, 0.75, -0.73],
            scale: [0.28, 0.2, 0.12],
            euler: [8, 0, 0]
        },
        {
            name: 'SeatPassengerBase',
            material: mats.cladding,
            position: [-0.34, -0.02, -0.38],
            scale: [0.5, 0.16, 0.55]
        },
        {
            name: 'SeatPassengerBack',
            material: mats.cladding,
            position: [-0.34, 0.34, -0.69],
            scale: [0.5, 0.66, 0.14],
            euler: [8, 0, 0]
        },
        {
            name: 'SeatPassengerHeadrest',
            material: mats.cladding,
            position: [-0.34, 0.75, -0.73],
            scale: [0.28, 0.2, 0.12],
            euler: [8, 0, 0]
        },
        { name: 'DoorTrimWest', material: mats.cladding, position: [0.7, 0.52, -0.3], scale: [0.05, 0.42, 1.65] },
        { name: 'DoorTrimEast', material: mats.cladding, position: [-0.7, 0.52, -0.3], scale: [0.05, 0.42, 1.65] }
    ];
    for (const part of parts) {
        addBox(chassis, part.name, part.material, part.position, part.scale, {
            castShadows: part.castShadows ?? false,
            receiveShadows: false,
            euler: part.euler
        });
    }

    // --- Steering wheel: direct child of chassis at the driver's seat (local +X = left).
    // DriveSession rotates it around local Z with steering input; base euler tilts the column.
    const steeringWheel = new Entity('SteeringWheel');
    steeringWheel.setLocalPosition(0.34, 0.55, 0.24);
    steeringWheel.setLocalEulerAngles(-18, 0, 0);
    chassis.addChild(steeringWheel);
    const wheelRadius = 0.16;
    const ringSegments = 20;
    for (let i = 0; i < ringSegments; i++) {
        const angle = (i / ringSegments) * Math.PI * 2;
        const segment = addBox(
            steeringWheel,
            `SteeringWheelRim${i + 1}`,
            mats.cladding,
            [Math.cos(angle) * wheelRadius, Math.sin(angle) * wheelRadius, 0],
            [0.062, 0.028, 0.036],
            { euler: [0, 0, (angle * 180) / Math.PI + 90] }
        );
        segment.setLocalPosition(Math.cos(angle) * wheelRadius, Math.sin(angle) * wheelRadius, 0);
    }
    addBox(steeringWheel, 'SteeringWheelSpokeLeft', mats.rim, [-0.075, 0, 0.004], [0.13, 0.034, 0.028]);
    addBox(steeringWheel, 'SteeringWheelSpokeRight', mats.rim, [0.075, 0, 0.004], [0.13, 0.034, 0.028]);
    addBox(steeringWheel, 'SteeringWheelSpokeDown', mats.rim, [0, -0.075, 0.004], [0.034, 0.12, 0.028]);
    addBox(steeringWheel, 'SteeringWheelHub', mats.rim, [0, 0, 0.008], [0.085, 0.085, 0.045]);
    addBox(steeringWheel, 'SteeringWheelMarker', mats.rim, [0, 0.16, 0.024], [0.04, 0.022, 0.018]);

    // --- Wheels: parent entities under root; gameplay sets world transforms.
    const tyreMesh = buildTyreMesh(device, wheelSpec.radiusM, wheelSpec.widthM);
    const rimMesh = buildRimMesh(device, wheelSpec.radiusM, wheelSpec.widthM);

    const wheels: Entity[] = [];
    for (const wheelSpec of VEHICLE_SPEC.wheels) {
        const parent = new Entity(wheelSpec.name);
        parent.setLocalPosition(
            spawnX + wheelSpec.localPosition[0],
            spawnY + wheelSpec.localPosition[1],
            spawnZ + wheelSpec.localPosition[2]
        );
        root.addChild(parent);
        wheels.push(parent);

        // Tyre and rim meshes are built axis-aligned to local X (the axle);
        // the parent's gameplay-controlled transform provides roll + steer.
        addCustomMesh(parent, `${wheelSpec.name}-tyre`, tyreMesh, mats.tyre, true, true);
        addCustomMesh(parent, `${wheelSpec.name}-rim`, rimMesh, mats.rim, false, false);
    }

    return { chassis, wheels };
}

function buildSky(root: Entity, mats: TrackMaterials, device: GraphicsDevice): Entity {
    const sky = new Entity('SkyDome');
    const mesh = buildSkyDomeMesh(device, 850, 48, 16);
    sky.addComponent('render', {
        meshInstances: [new MeshInstance(mesh, mats.sky)],
        castShadows: false,
        receiveShadows: false
    });
    root.addChild(sky);
    return sky;
}

function buildCamera(root: Entity): Entity {
    const camera = new Entity('MainCamera');
    camera.addComponent('camera', {
        clearColor: new Color(0.35, 0.24, 0.2),
        fov: VEHICLE_SPEC.camera.baseFovDeg,
        nearClip: 0.1,
        farClip: 1400
    });
    camera.setLocalPosition(
        VEHICLE_SPEC.spawn.position[0],
        VEHICLE_SPEC.spawn.position[1] + VEHICLE_SPEC.camera.chaseHeightM,
        VEHICLE_SPEC.spawn.position[2] - VEHICLE_SPEC.camera.chaseDistanceM
    );
    camera.lookAt(
        VEHICLE_SPEC.spawn.position[0],
        VEHICLE_SPEC.spawn.position[1] + 0.3,
        VEHICLE_SPEC.spawn.position[2] + VEHICLE_SPEC.camera.lookAheadM
    );
    root.addChild(camera);

    // Golden-hour warm haze, fading the horizon into the sky gradient.
    const fog = new FogParams();
    fog.type = FOG_LINEAR;
    fog.color = new Color(0.56, 0.4, 0.3);
    fog.start = 120;
    fog.end = 900;
    const cameraComponent = camera.camera;
    if (cameraComponent) {
        cameraComponent.fog = fog;
    }
    return camera;
}

function buildLighting(root: Entity): void {
    // Low warm western sun with long shadows.
    const sun = new Entity('SunLight');
    sun.addComponent('light', {
        type: 'directional',
        color: new Color(1.0, 0.74, 0.52),
        intensity: 2.3,
        castShadows: true,
        shadowResolution: 2048,
        shadowDistance: 140
    });
    const sunDirection = new Vec3(-0.55, -0.78, 0.3).normalize();
    sun.setRotation(new Quat().setFromDirections(Vec3.DOWN, sunDirection));
    root.addChild(sun);

    // Cool sky fill so shadowed faces stay readable.
    const fill = new Entity('FillLight');
    fill.addComponent('light', {
        type: 'directional',
        color: new Color(0.5, 0.6, 0.85),
        intensity: 0.35,
        castShadows: false
    });
    fill.setRotation(new Quat().setFromDirections(Vec3.DOWN, new Vec3(0.2, -0.6, -0.3).normalize()));
    root.addChild(fill);
}

/**
 * Builds the complete M1 Texas highway corridor: road, markings, guardrails,
 * guide-sign gantry, signed exit, overpass, roadside buildings, vegetation,
 * streetlights, scenery, sky, vehicle rig, chase camera and dusk lighting.
 */
export function createTestTrackScene(app: AppBase): TestTrackScene {
    const root = new Entity('AmeriDriveTestTrack');
    app.root.addChild(root);

    const device = app.graphicsDevice;
    const mats = createTrackMaterials(device);

    // Warm dusk ambient fill.
    app.scene.ambientLight = new Color(0.26, 0.2, 0.22);

    buildLighting(root);
    buildSky(root, mats, device);
    buildRoadSurface(root, mats);
    buildGuardrails(root, mats);
    buildEndBarriers(root, mats);
    buildMarkings(root, mats);
    buildGuideSignGantry(root, mats);
    buildExit(root, mats);
    buildOverpass(root, mats);
    buildGasStation(root, mats);
    buildBuildings(root, mats);
    buildVegetation(root, mats);
    buildStreetlights(root, mats);
    buildScenery(root, mats);
    const { chassis, wheels } = buildVehicleRig(root, mats, device);
    const camera = buildCamera(root);

    const spawn: ResetPoint = {
        position: [...VEHICLE_SPEC.spawn.position] as Vec3Tuple,
        rotationDeg: [...VEHICLE_SPEC.spawn.rotationDeg] as Vec3Tuple
    };

    return {
        root,
        camera,
        chassis,
        wheels: [wheels[0], wheels[1], wheels[2], wheels[3]],
        spawn,
        resetPoints: [
            spawn,
            { position: [0, 0.95, 60], rotationDeg: [0, 0, 0] },
            { position: [0, 0.95, 300], rotationDeg: [0, 0, 0] }
        ],
        entityNames: root.children.map((child) => child.name),
        dispose(): void {
            root.destroy();
            mats.destroy();
        }
    };
}
