import { Color, Entity, FOG_LINEAR, FogParams, Quat, Vec3 } from 'playcanvas';
import type { AppBase, StandardMaterial } from 'playcanvas';

import { VEHICLE_SPEC } from '../../gameplay/vehicle/vehicleSpec.ts';
import type { Vec3Tuple } from '../../gameplay/vehicle/vehicleSpec.ts';

import type { ResetPoint, TestTrackScene } from './testTrackTypes.ts';
import { createTrackMaterials } from './trackMaterials.ts';
import type { TrackMaterials } from './trackMaterials.ts';

/**
 * AmeriDrive M1 realistic Texas highway test corridor. A believable golden-hour
 * highway corridor built entirely from procedural PlayCanvas primitives: a
 * 580 m three-lane one-way carriageway with realistic markings (yellow left
 * edge, white right edge, dashed lane dividers, rumble strips), W-beam
 * guardrails on both sides, end/back impact barriers, an overhead guide-sign
 * gantry (generic green + Interstate-style blue panels), delineator posts,
 * highway light poles, distant hill-country mesas/hills and sparse buildings,
 * plus the vehicle rig (chassis + 4 wheel parents + chase camera) wired to
 * VEHICLE_SPEC so the drive session can take over per-frame updates.
 *
 * No arcade props: all physics interaction comes from realistic road
 * boundaries (ground, guardrails, end/back barriers).
 */

/** Carriageway extents: drivable surface x in [-8, 8], z in [-260, 320]. */
const ROAD_CENTER_Z = 30;
const ROAD_LENGTH = 580;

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
    // Dark asphalt carriageway, top face at y = 0.
    addBox(root, 'RoadAsphalt', mats.asphalt, [0, -0.1, ROAD_CENTER_Z], [16, 0.2, ROAD_LENGTH], {
        receiveShadows: true
    });
    // Grass verges left/right (1 cm below the asphalt top to avoid z-fighting).
    addBox(root, 'RoadGrassWest', mats.grass, [-78, -0.11, ROAD_CENTER_Z], [140, 0.2, 660]);
    addBox(root, 'RoadGrassEast', mats.grass, [78, -0.11, ROAD_CENTER_Z], [140, 0.2, 660]);

    // One invisible static ground collider: x in [-80, 80], z in [-330, 390], top at y = 0.
    addStaticBox(root, 'RoadGroundCollider', {
        halfExtents: [80, 2, 360],
        position: [0, -2, ROAD_CENTER_Z],
        friction: 0.9,
        restitution: 0.05
    });
}

/**
 * Realistic W-beam guardrail along both sides of the carriageway. Physics uses
 * the same verified barrier collider boxes (x ~ +/-9.3); the rails/posts are
 * visual detail aligned with those colliders.
 */
function buildGuardrails(root: Entity, mats: TrackMaterials): void {
    for (const side of [-1, 1] as const) {
        const name = side < 0 ? 'West' : 'East';
        addStaticBox(root, `GuardrailCollider${name}`, {
            halfExtents: [0.4, 0.55, 308],
            position: [9.3 * side, 0.55, 20],
            friction: 0.4,
            restitution: 0.3
        });
        // W-beam rail: two corrugated bands spanning the whole corridor.
        addBox(root, `GuardrailBeamTop${name}`, mats.guardrail, [9.3 * side, 0.78, 20], [0.09, 0.17, 616]);
        addBox(root, `GuardrailBeamBottom${name}`, mats.guardrail, [9.3 * side, 0.58, 20], [0.09, 0.17, 616]);
        // Galvanized posts every ~110 m.
        for (let i = 0; i < 6; i++) {
            addBox(
                root,
                `GuardrailPost${name}${i + 1}`,
                mats.poleDark,
                [9.44 * side, 0.45, -275 + i * 110],
                [0.14, 0.9, 0.14]
            );
        }
    }
}

/** Concrete end treatment behind the corridor and at the far end of the run. */
function buildEndBarriers(root: Entity, mats: TrackMaterials): void {
    addStaticBox(root, 'BarrierEnd', {
        halfExtents: [10, 0.8, 0.5],
        position: [0, 0.8, 326.5],
        material: mats.concrete,
        castShadows: true,
        friction: 0.4,
        restitution: 0.3
    });
    addBox(root, 'BarrierEndCap', mats.hazardRed, [0, 1.69, 326.5], [20.2, 0.18, 1.04]);
    addStaticBox(root, 'BarrierBack', {
        halfExtents: [10, 0.8, 0.5],
        position: [0, 0.8, -288],
        material: mats.concrete,
        castShadows: true,
        friction: 0.4,
        restitution: 0.3
    });
    addBox(root, 'BarrierBackCap', mats.hazardRed, [0, 1.69, -288], [20.2, 0.18, 1.04]);
}

/**
 * Realistic US highway markings for a one-way carriageway: solid yellow left
 * edge line, solid white right edge line, dashed white lane dividers (x = +/-2.5,
 * three ~5 m lanes) and rumble-strip bands along the paved shoulders.
 */
function buildMarkings(root: Entity, mats: TrackMaterials): void {
    addBox(root, 'MarkEdgeWest', mats.lineAmber, [-7.5, 0.012, ROAD_CENTER_Z], [0.18, 0.02, 578]);
    addBox(root, 'MarkEdgeEast', mats.lineWhite, [7.5, 0.012, ROAD_CENTER_Z], [0.18, 0.02, 578]);
    // Shoulder rumble strips.
    addBox(root, 'MarkRumbleWest', mats.concrete, [-7.9, 0.008, ROAD_CENTER_Z], [0.24, 0.02, 578]);
    addBox(root, 'MarkRumbleEast', mats.concrete, [7.9, 0.008, ROAD_CENTER_Z], [0.24, 0.02, 578]);
    // Dashed lane divider lines: 9 m dashes on a 36 m pitch from z = -250 to z = +306.
    for (const laneX of [-2.5, 2.5]) {
        for (let i = 0; i < 17; i++) {
            addBox(
                root,
                `MarkLaneDash${laneX < 0 ? 'West' : 'East'}${i + 1}`,
                mats.lineWhite,
                [laneX, 0.012, -250 + i * 36],
                [0.15, 0.02, 9]
            );
        }
    }
}

/**
 * Overhead guide-sign gantry near the spawn: galvanized columns and truss beam
 * carrying a generic green destination panel and a blue Interstate-style
 * route panel built from block shapes (no copyrighted logos).
 */
function buildGuideSignGantry(root: Entity, mats: TrackMaterials): void {
    const z = -212;
    addStaticBox(root, 'GantryColumnWest', {
        halfExtents: [0.25, 3.5, 0.25],
        position: [-8.8, 3.5, z],
        material: mats.poleDark,
        castShadows: true
    });
    addStaticBox(root, 'GantryColumnEast', {
        halfExtents: [0.25, 3.5, 0.25],
        position: [8.8, 3.5, z],
        material: mats.poleDark,
        castShadows: true
    });
    addStaticBox(root, 'GantryBeam', {
        halfExtents: [9.45, 0.3, 0.3],
        position: [0, 7.25, z],
        material: mats.poleDark,
        castShadows: true
    });
    // Green destination panel with readable-ish white text bars ("SAN ANTONIO" impression).
    addBox(root, 'GantrySignGreen', mats.signGreen, [2.6, 6.1, z - 0.4], [10.4, 2.0, 0.3], {
        castShadows: false
    });
    addBox(root, 'GantrySignGreenText1', mats.signWhite, [-0.4, 6.6, z - 0.6], [4.6, 0.34, 0.1], {
        castShadows: false
    });
    addBox(root, 'GantrySignGreenText2', mats.signWhite, [-0.4, 6.1, z - 0.6], [3.6, 0.34, 0.1], {
        castShadows: false
    });
    addBox(root, 'GantrySignGreenText3', mats.signWhite, [-0.4, 5.62, z - 0.6], [2.8, 0.34, 0.1], {
        castShadows: false
    });
    addBox(root, 'GantrySignGreenArrow', mats.signWhite, [6.4, 6.1, z - 0.6], [0.7, 1.0, 0.1], {
        castShadows: false
    });
    // Blue Interstate-style route panel ("I-35" impression) west of the green panel.
    addBox(root, 'GantrySignRoute', mats.signBlue, [-5.6, 6.1, z - 0.4], [2.2, 2.0, 0.3], {
        castShadows: false
    });
    addBox(root, 'GantrySignRouteText1', mats.signWhite, [-5.6, 6.45, z - 0.6], [1.3, 0.4, 0.1], {
        castShadows: false
    });
    addBox(root, 'GantrySignRouteText2', mats.signWhite, [-5.6, 5.75, z - 0.6], [1.0, 0.4, 0.1], {
        castShadows: false
    });
}

/** Delineator posts with amber reflectors along both shoulders. */
function buildDelineators(root: Entity, mats: TrackMaterials): void {
    const west = [-250, -150, -50, 50, 150];
    const east = [-200, -100, 0, 100, 200];
    let index = 1;
    for (const z of west) {
        addBox(root, `DelineatorPost${index}`, mats.signWhite, [-8.6, 0.5, z], [0.1, 1.0, 0.1]);
        addBox(root, `DelineatorReflector${index}`, mats.lineAmber, [-8.55, 0.85, z], [0.05, 0.14, 0.12]);
        index += 1;
    }
    for (const z of east) {
        addBox(root, `DelineatorPost${index}`, mats.signWhite, [8.6, 0.5, z], [0.1, 1.0, 0.1]);
        addBox(root, `DelineatorReflector${index}`, mats.lineAmber, [8.55, 0.85, z], [0.05, 0.14, 0.12]);
        index += 1;
    }
}

/** Highway light poles with mast arms reaching over the shoulder. */
function buildLightPoles(root: Entity, mats: TrackMaterials): void {
    const poles: [number, number][] = [
        [-180, -1],
        [-60, 1],
        [60, -1],
        [180, 1]
    ];
    let index = 1;
    for (const [z, side] of poles) {
        addBox(root, `LightPole${index}`, mats.poleDark, [11.5 * side, 5, z], [0.24, 10, 0.24]);
        addBox(root, `LightPoleArm${index}`, mats.poleDark, [10.7 * side, 9.9, z], [1.9, 0.14, 0.14]);
        addBox(root, `LightPoleHead${index}`, mats.lampGlow, [9.9 * side, 9.78, z], [0.75, 0.16, 0.4]);
        index += 1;
    }
}

/** Distant Texas hill-country scenery: mesas, hills and sparse low buildings. */
function buildScenery(root: Entity, mats: TrackMaterials): void {
    const mesas: [number, number, number, number, number][] = [
        [-70, 8, -150, 70, 16],
        [-85, 10, 80, 90, 20],
        [75, 7, -280, 70, 14],
        [90, 12, 220, 110, 24]
    ];
    let index = 1;
    for (const [x, y, z, sx, sy] of mesas) {
        const mesa = new Entity(`Mesa${index}`);
        mesa.addComponent('render', { type: 'cylinder', material: mats.mesa });
        mesa.setLocalPosition(x, y, z);
        mesa.setLocalScale(sx, sy, sx);
        root.addChild(mesa);
        index += 1;
    }
    const hills: [number, number, number, number, number][] = [
        [55, 5, -120, 60, 10],
        [-55, 6, 290, 70, 12]
    ];
    index = 1;
    for (const [x, y, z, sx, sy] of hills) {
        const hill = new Entity(`Hill${index}`);
        hill.addComponent('render', { type: 'cone', material: mats.mesa });
        hill.setLocalPosition(x, y, z);
        hill.setLocalScale(sx, sy, sx);
        root.addChild(hill);
        index += 1;
    }

    const buildings: [number, number, number, number, number, number][] = [
        [30, 5, -30, 12, 10, 14],
        [36, 4, 120, 10, 8, 10],
        [-32, 6, 40, 14, 12, 12]
    ];
    index = 1;
    for (const [x, y, z, sx, sy, sz] of buildings) {
        addBox(root, `Building${index}`, mats.building, [x, y, z], [sx, sy, sz], {
            castShadows: false
        });
        index += 1;
    }
}

/**
 * Rugged crossover SUV shell sized for the 0.4 m-radius / 0.28 m-wide wheels.
 * Car forward = +Z; children are aligned to the collision box [0.92, 0.34, 2.18]
 * centered at the entity origin, with body/bumpers raised and wheel-arch cladding
 * so the larger wheels read clearly outside the body.
 */
function buildVehicleRig(root: Entity, mats: TrackMaterials): { chassis: Entity; wheels: Entity[] } {
    const [spawnX, spawnY, spawnZ] = VEHICLE_SPEC.spawn.position;

    // --- Chassis: gameplay owns the rigidbody transform after spawn. ---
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

    const parts: {
        name: string;
        material: StandardMaterial;
        position: Vec3Tuple;
        scale: Vec3Tuple;
        castShadows?: boolean;
        euler?: Vec3Tuple;
    }[] = [
        {
            name: 'BodyLower',
            material: mats.bodyPaint,
            position: [0, -0.12, 0],
            scale: [1.78, 0.55, 4.3],
            castShadows: true
        },
        {
            name: 'Hood',
            material: mats.bodyPaint,
            position: [0, 0.18, 1.5],
            scale: [1.66, 0.2, 1.2],
            castShadows: true
        },
        {
            name: 'Tailgate',
            material: mats.bodyPaint,
            position: [0, 0.2, -2.05],
            scale: [1.7, 0.75, 0.18],
            castShadows: true
        },
        {
            name: 'Cabin',
            material: mats.bodyPaint,
            position: [0, 0.55, -0.35],
            scale: [1.6, 0.55, 2.0],
            castShadows: true
        },
        {
            name: 'Windshield',
            material: mats.glass,
            position: [0, 0.52, 0.75],
            scale: [1.5, 0.5, 0.16],
            euler: [28, 0, 0]
        },
        {
            name: 'RearGlass',
            material: mats.glass,
            position: [0, 0.55, -1.45],
            scale: [1.45, 0.4, 0.16],
            euler: [-24, 0, 0]
        },
        {
            name: 'SideGlassWest',
            material: mats.glass,
            position: [-0.8, 0.55, -0.35],
            scale: [0.05, 0.42, 1.7]
        },
        {
            name: 'SideGlassEast',
            material: mats.glass,
            position: [0.8, 0.55, -0.35],
            scale: [0.05, 0.42, 1.7]
        },
        {
            name: 'BumperFront',
            material: mats.bumper,
            position: [0, -0.18, 2.05],
            scale: [1.86, 0.32, 0.3],
            castShadows: true
        },
        {
            name: 'BumperRear',
            material: mats.bumper,
            position: [0, -0.18, -2.05],
            scale: [1.86, 0.32, 0.3],
            castShadows: true
        },
        {
            name: 'ArchFrontWest',
            material: mats.bumper,
            position: [-0.93, 0.38, 1.38],
            scale: [0.16, 0.3, 0.85]
        },
        {
            name: 'ArchFrontEast',
            material: mats.bumper,
            position: [0.93, 0.38, 1.38],
            scale: [0.16, 0.3, 0.85]
        },
        {
            name: 'ArchRearWest',
            material: mats.bumper,
            position: [-0.93, 0.38, -1.38],
            scale: [0.16, 0.3, 0.85]
        },
        {
            name: 'ArchRearEast',
            material: mats.bumper,
            position: [0.93, 0.38, -1.38],
            scale: [0.16, 0.3, 0.85]
        },
        {
            name: 'RockerWest',
            material: mats.bumper,
            position: [-0.9, -0.28, 0],
            scale: [0.08, 0.2, 2.0]
        },
        {
            name: 'RockerEast',
            material: mats.bumper,
            position: [0.9, -0.28, 0],
            scale: [0.08, 0.2, 2.0]
        },
        {
            name: 'RoofSpoiler',
            material: mats.bodyPaint,
            position: [0, 0.86, -1.28],
            scale: [1.4, 0.08, 0.3]
        },
        {
            name: 'MirrorWest',
            material: mats.bumper,
            position: [-1.0, 0.35, 0.85],
            scale: [0.2, 0.12, 0.12]
        },
        {
            name: 'MirrorEast',
            material: mats.bumper,
            position: [1.0, 0.35, 0.85],
            scale: [0.2, 0.12, 0.12]
        },
        {
            name: 'HeadlightWest',
            material: mats.headlight,
            position: [-0.55, 0.14, 2.2],
            scale: [0.42, 0.14, 0.08]
        },
        {
            name: 'HeadlightEast',
            material: mats.headlight,
            position: [0.55, 0.14, 2.2],
            scale: [0.42, 0.14, 0.08]
        },
        {
            name: 'TaillightWest',
            material: mats.taillight,
            position: [-0.75, 0.25, -2.16],
            scale: [0.14, 0.4, 0.08]
        },
        {
            name: 'TaillightEast',
            material: mats.taillight,
            position: [0.75, 0.25, -2.16],
            scale: [0.14, 0.4, 0.08]
        },
        {
            name: 'Grille',
            material: mats.bumper,
            position: [0, 0.12, 2.2],
            scale: [0.9, 0.2, 0.06]
        }
    ];
    for (const part of parts) {
        addBox(chassis, part.name, part.material, part.position, part.scale, {
            castShadows: part.castShadows ?? false,
            receiveShadows: false,
            euler: part.euler
        });
    }

    // --- Wheels: parent entities under root; gameplay sets world transforms from Bullet. ---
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

        // Tyre: cylinder axis rotated onto local X; parent transform is gameplay-owned.
        const tyre = new Entity(`${wheelSpec.name}-tyre`);
        tyre.addComponent('render', {
            type: 'cylinder',
            material: mats.tyre,
            castShadows: true,
            receiveShadows: true
        });
        tyre.setLocalEulerAngles(0, 0, 90);
        tyre.setLocalScale(wheelSpec.widthM, wheelSpec.radiusM * 2, wheelSpec.widthM);
        parent.addChild(tyre);

        const rim = new Entity(`${wheelSpec.name}-rim`);
        rim.addComponent('render', { type: 'cylinder', material: mats.rim, castShadows: false });
        rim.setLocalEulerAngles(0, 0, 90);
        rim.setLocalScale(wheelSpec.widthM * 1.15, wheelSpec.radiusM * 2 * 0.58, wheelSpec.widthM * 1.15);
        parent.addChild(rim);
    }

    return { chassis, wheels };
}

function buildCamera(root: Entity): Entity {
    const camera = new Entity('MainCamera');
    camera.addComponent('camera', {
        clearColor: new Color(0.06, 0.09, 0.19),
        fov: VEHICLE_SPEC.camera.baseFovDeg,
        nearClip: 0.1,
        farClip: 1200
    });
    // Initial chase position behind the spawn: spawn + [0, chaseHeight, -chaseDistance].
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

    // Golden-hour linear fog on the camera for depth along the highway corridor.
    const fog = new FogParams();
    fog.type = FOG_LINEAR;
    fog.color = new Color(0.1, 0.14, 0.26);
    fog.start = 150;
    fog.end = 950;
    const cameraComponent = camera.camera;
    if (cameraComponent) {
        cameraComponent.fog = fog;
    }

    return camera;
}

function buildLighting(root: Entity): void {
    // Low western sun: light travels along (-0.4, -0.85, 0.5) so long shadows
    // stretch ahead-right across the carriageway during dusk.
    const sun = new Entity('SunLight');
    sun.addComponent('light', {
        type: 'directional',
        color: new Color(1.0, 0.68, 0.45),
        intensity: 2.0,
        castShadows: true,
        shadowResolution: 2048,
        shadowDistance: 110
    });
    const sunDirection = new Vec3(-0.4, -0.85, 0.5).normalize();
    sun.setRotation(new Quat().setFromDirections(Vec3.DOWN, sunDirection));
    root.addChild(sun);
}

/**
 * Builds the complete M1 realistic highway test corridor: road, markings,
 * guardrails, guide-sign gantry, roadside furniture, scenery, vehicle rig,
 * chase camera and dusk lighting. The app must already be initialized with the
 * rigidbody/collision systems registered; all entities live under a single
 * identity-transform root added to app.root.
 */
export function createTestTrackScene(app: AppBase): TestTrackScene {
    const root = new Entity('AmeriDriveTestTrack');
    app.root.addChild(root);

    const mats = createTrackMaterials();

    // Dusk ambient fill via the scene's ambient light.
    app.scene.ambientLight = new Color(0.14, 0.18, 0.3);

    buildLighting(root);
    buildRoadSurface(root, mats);
    buildGuardrails(root, mats);
    buildEndBarriers(root, mats);
    buildMarkings(root, mats);
    buildGuideSignGantry(root, mats);
    buildDelineators(root, mats);
    buildLightPoles(root, mats);
    buildScenery(root, mats);
    const { chassis, wheels } = buildVehicleRig(root, mats);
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
            { position: [0, 0.86, 60], rotationDeg: [0, 0, 0] },
            { position: [0, 0.86, 300], rotationDeg: [0, 0, 0] }
        ],
        entityNames: root.children.map((child) => child.name),
        dispose(): void {
            root.destroy();
            mats.destroy();
        }
    };
}
