import { Color, Entity, FOG_LINEAR, FogParams, Quat, Vec3 } from 'playcanvas';
import type { AppBase, StandardMaterial } from 'playcanvas';

import { VEHICLE_SPEC } from '../../gameplay/vehicle/vehicleSpec.ts';
import type { Vec3Tuple } from '../../gameplay/vehicle/vehicleSpec.ts';

import type { ResetPoint, TestTrackScene } from './testTrackTypes.ts';
import { createTrackMaterials } from './trackMaterials.ts';
import type { TrackMaterials } from './trackMaterials.ts';

/**
 * AmeriDrive M1 test-track facility. A stylized golden-hour driving test
 * facility built entirely from procedural PlayCanvas primitives: a 580 m
 * runway with markings, gantry, marker boards, cone slalom, real colliders
 * (ground, barriers, ramp, tyre stack), outside-barrier scenery, and the
 * vehicle rig (chassis + 4 wheel parents + chase camera) wired to
 * VEHICLE_SPEC so the drive session can take over per-frame updates.
 */

/** Runway extents: drivable surface x in [-8, 8], z in [-260, 320]. */
const RUNWAY_CENTER_Z = 30;
const RUNWAY_LENGTH = 580;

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

function buildTrackSurface(root: Entity, mats: TrackMaterials): void {
    // Dark asphalt runway, top face at y = 0.
    addBox(root, 'TrackAsphalt', mats.asphalt, [0, -0.1, RUNWAY_CENTER_Z], [16, 0.2, RUNWAY_LENGTH], {
        receiveShadows: true
    });
    // Grass aprons left/right (1 cm below the asphalt top to avoid z-fighting).
    addBox(root, 'TrackGrassWest', mats.grass, [-78, -0.11, RUNWAY_CENTER_Z], [140, 0.2, 660]);
    addBox(root, 'TrackGrassEast', mats.grass, [78, -0.11, RUNWAY_CENTER_Z], [140, 0.2, 660]);

    // One invisible static ground collider: x in [-80, 80], z in [-330, 390], top at y = 0.
    addStaticBox(root, 'TrackGroundCollider', {
        halfExtents: [80, 2, 360],
        position: [0, -2, RUNWAY_CENTER_Z],
        friction: 0.9,
        restitution: 0.05
    });
}

function buildBarriers(root: Entity, mats: TrackMaterials): void {
    // Continuous side barriers at x = +/-9.3 spanning z = -288 .. 328.
    for (const side of [-1, 1] as const) {
        const name = side < 0 ? 'West' : 'East';
        addStaticBox(root, `Barrier${name}`, {
            halfExtents: [0.4, 0.55, 308],
            position: [9.3 * side, 0.55, 20],
            material: mats.concrete,
            castShadows: true,
            friction: 0.4,
            restitution: 0.3
        });
        // Hazard-red cap stripe (visual only).
        addBox(root, `BarrierCap${name}`, mats.hazardRed, [9.3 * side, 1.17, 20], [0.86, 0.14, 616], {
            castShadows: false
        });
    }
    // End barrier past z = +325 and back barrier behind the spawn area.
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

function buildMarkings(root: Entity, mats: TrackMaterials): void {
    // Solid edge lines.
    addBox(root, 'MarkEdgeWest', mats.lineWhite, [-7.35, 0.012, RUNWAY_CENTER_Z], [0.18, 0.02, 578]);
    addBox(root, 'MarkEdgeEast', mats.lineWhite, [7.35, 0.012, RUNWAY_CENTER_Z], [0.18, 0.02, 578]);
    // Dashed amber center line: 8 m dashes on a 24 m pitch from z = -248 to z = +304.
    for (let i = 0; i < 24; i++) {
        addBox(root, `MarkCenterDash${i + 1}`, mats.lineAmber, [0, 0.012, -248 + i * 24], [0.16, 0.02, 8]);
    }
}

function buildGantry(root: Entity, mats: TrackMaterials): void {
    const z = -212;
    addStaticBox(root, 'GantryColumnWest', {
        halfExtents: [0.25, 3.25, 0.25],
        position: [-8.7, 3.25, z],
        material: mats.poleDark,
        castShadows: true
    });
    addStaticBox(root, 'GantryColumnEast', {
        halfExtents: [0.25, 3.25, 0.25],
        position: [8.7, 3.25, z],
        material: mats.poleDark,
        castShadows: true
    });
    addStaticBox(root, 'GantryBeam', {
        halfExtents: [9.25, 0.3, 0.3],
        position: [0, 6.8, z],
        material: mats.poleDark,
        castShadows: true
    });
    // Bold abstract signage (no third-party branding): blue panel + white blocks + amber underline.
    addBox(root, 'GantrySignPanel', mats.signBlue, [0, 5.5, z - 0.4], [11, 2.0, 0.35], {
        castShadows: false
    });
    addBox(root, 'GantrySignBlockA', mats.signWhite, [-3.4, 5.5, z - 0.62], [3.2, 1.1, 0.12], {
        castShadows: false
    });
    addBox(root, 'GantrySignBlockB', mats.signWhite, [0.2, 5.5, z - 0.62], [1.2, 1.1, 0.12], {
        castShadows: false
    });
    addBox(root, 'GantrySignBlockC', mats.signWhite, [3.6, 5.5, z - 0.62], [3.2, 1.1, 0.12], {
        castShadows: false
    });
    addBox(root, 'GantrySignUnderline', mats.rampYellow, [0, 4.8, z - 0.62], [7.6, 0.18, 0.1], {
        castShadows: false
    });
}

function buildMarkerBoards(root: Entity, mats: TrackMaterials): void {
    const boards: [number, number][] = [
        [-140, 1],
        [60, -1],
        [260, 1]
    ];
    let index = 1;
    for (const [z, side] of boards) {
        addBox(root, `BoardPole${index}`, mats.poleDark, [8.6 * side, 0.85, z], [0.12, 1.7, 0.12]);
        addBox(root, `BoardPanel${index}`, mats.signBlue, [8.6 * side, 2.1, z], [1.7, 1.05, 0.16]);
        addBox(root, `BoardStripe${index}`, mats.lineWhite, [8.6 * side, 2.1, z - 0.11], [1.3, 0.24, 0.06]);
        index += 1;
    }
}

function buildObstacles(root: Entity, mats: TrackMaterials): void {
    // Cone slalom, right lane, visual only (z = -88 .. -32).
    for (let i = 0; i < 9; i++) {
        const z = -88 + i * 7;
        const cone = new Entity(`Cone${i + 1}`);
        cone.addComponent('render', {
            type: 'cone',
            material: mats.coneOrange,
            castShadows: true,
            receiveShadows: true
        });
        cone.setLocalPosition(3.6, 0.36, z);
        cone.setLocalScale(0.5, 0.72, 0.5);
        root.addChild(cone);
    }

    // Launch ramp, left lane: rises 0.03 -> 0.53 m across z = 116 .. 124.
    addStaticBox(root, 'ObstacleRamp', {
        halfExtents: [2.6, 0.16, 4.2],
        position: [-3.5, 0.12, 120],
        euler: [-3.4, 0, 0],
        material: mats.rampYellow,
        castShadows: true,
        friction: 0.8,
        restitution: 0.1
    });

    // Tyre stack, right lane: one static collider + three visual tyres.
    addStaticBox(root, 'ObstacleTyreStack', {
        halfExtents: [1.05, 0.75, 1.05],
        position: [3.5, 0.75, 40],
        friction: 0.6,
        restitution: 0.35
    });
    for (let i = 0; i < 3; i++) {
        const tyre = new Entity(`ObstacleTyre${i + 1}`);
        tyre.addComponent('render', {
            type: 'cylinder',
            material: mats.tyre,
            castShadows: true,
            receiveShadows: true
        });
        tyre.setLocalPosition(3.5, 0.22 + i * 0.44, 40);
        tyre.setLocalScale(2.0, 0.44, 2.0);
        root.addChild(tyre);
    }
}

function buildScenery(root: Entity, mats: TrackMaterials): void {
    // Low-poly mesas (cylinders) and hills (cones) outside the barriers.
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

    // Dusk-lit structures beyond the barriers.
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

    // Light poles just outside the barriers (alternating sides) for speed sensation.
    const poles: [number, number][] = [
        [-180, -1],
        [-60, 1],
        [60, -1],
        [180, 1]
    ];
    index = 1;
    for (const [z, side] of poles) {
        addBox(root, `LightPole${index}`, mats.poleDark, [11 * side, 4.5, z], [0.24, 9, 0.24]);
        addBox(root, `LightPoleHead${index}`, mats.lampGlow, [10.4 * side, 8.9, z], [0.9, 0.18, 0.4]);
        index += 1;
    }
}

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

    // Sporty sedan shell, car forward = +Z, aligned to the collision box at the entity origin.
    // [name, material, position, scale, castShadows, eulerX?]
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
            position: [0, 0.06, 0],
            scale: [1.82, 0.5, 4.35],
            castShadows: true
        },
        {
            name: 'Hood',
            material: mats.bodyPaint,
            position: [0, 0.3, 1.55],
            scale: [1.7, 0.2, 1.15],
            castShadows: true
        },
        {
            name: 'Trunk',
            material: mats.bodyPaint,
            position: [0, 0.3, -1.55],
            scale: [1.7, 0.22, 0.95],
            castShadows: true
        },
        {
            name: 'Cabin',
            material: mats.bodyPaint,
            position: [0, 0.56, -0.2],
            scale: [1.58, 0.52, 1.85],
            castShadows: true
        },
        {
            name: 'Windshield',
            material: mats.glass,
            position: [0, 0.58, 0.72],
            scale: [1.5, 0.44, 0.16],
            euler: [26, 0, 0]
        },
        {
            name: 'RearGlass',
            material: mats.glass,
            position: [0, 0.58, -1.18],
            scale: [1.5, 0.42, 0.16],
            euler: [-26, 0, 0]
        },
        { name: 'SideGlassWest', material: mats.glass, position: [-0.8, 0.58, -0.2], scale: [0.05, 0.38, 1.45] },
        { name: 'SideGlassEast', material: mats.glass, position: [0.8, 0.58, -0.2], scale: [0.05, 0.38, 1.45] },
        {
            name: 'BumperFront',
            material: mats.bumper,
            position: [0, -0.1, 2.08],
            scale: [1.88, 0.3, 0.32],
            castShadows: true
        },
        {
            name: 'BumperRear',
            material: mats.bumper,
            position: [0, -0.1, -2.08],
            scale: [1.88, 0.3, 0.32],
            castShadows: true
        },
        { name: 'SkirtWest', material: mats.bumper, position: [-0.9, -0.08, 0], scale: [0.1, 0.16, 2.7] },
        { name: 'SkirtEast', material: mats.bumper, position: [0.9, -0.08, 0], scale: [0.1, 0.16, 2.7] },
        {
            name: 'Spoiler',
            material: mats.bodyPaint,
            position: [0, 0.5, -1.98],
            scale: [1.5, 0.07, 0.42],
            castShadows: true
        },
        { name: 'MirrorWest', material: mats.bumper, position: [-1.0, 0.44, 0.8], scale: [0.18, 0.12, 0.1] },
        { name: 'MirrorEast', material: mats.bumper, position: [1.0, 0.44, 0.8], scale: [0.18, 0.12, 0.1] },
        { name: 'HeadlightWest', material: mats.headlight, position: [-0.52, 0.2, 2.2], scale: [0.4, 0.13, 0.08] },
        { name: 'HeadlightEast', material: mats.headlight, position: [0.52, 0.2, 2.2], scale: [0.4, 0.13, 0.08] },
        { name: 'TaillightWest', material: mats.taillight, position: [-0.52, 0.22, -2.2], scale: [0.44, 0.13, 0.08] },
        { name: 'TaillightEast', material: mats.taillight, position: [0.52, 0.22, -2.2], scale: [0.44, 0.13, 0.08] },
        { name: 'Grille', material: mats.bumper, position: [0, 0.08, 2.19], scale: [0.85, 0.16, 0.06] }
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
        rim.setLocalScale(wheelSpec.widthM * 1.08, wheelSpec.radiusM * 1.2, wheelSpec.widthM * 1.08);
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

    // Golden-hour linear fog on the camera for depth at the long runway.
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
    // stretch ahead-right across the runway during dusk.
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
 * Builds the complete M1 test-track scene: facility, colliders, vehicle rig,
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
    buildTrackSurface(root, mats);
    buildBarriers(root, mats);
    buildMarkings(root, mats);
    buildGantry(root, mats);
    buildMarkerBoards(root, mats);
    buildObstacles(root, mats);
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
            { position: [0, 0.72, 60], rotationDeg: [0, 0, 0] },
            { position: [0, 0.72, 300], rotationDeg: [0, 0, 0] }
        ],
        entityNames: root.children.map((child) => child.name),
        dispose(): void {
            root.destroy();
            mats.destroy();
        }
    };
}
