import { MeshInstance, Vec3, Entity } from 'playcanvas';
import type { AppBase, GraphicsDevice, StandardMaterial } from 'playcanvas';

import { VEHICLE_SPEC } from '../../gameplay/vehicle/vehicleSpec.ts';
import type { Vec3Tuple } from '../../gameplay/vehicle/vehicleSpec.ts';
import { buildRimMesh, buildTyreMesh } from '../../rendering/proceduralMesh.ts';

/**
 * Graphite crossover rig for the Austin corridor, matching the M1.5 quality
 * bar: painted body with cladding/arches/tinted glass, full cockpit interior
 * (dashboard, screens, seats, SteeringWheel child that DriveSession rotates),
 * large 0.88 m tyre/rim meshes and dynamic-physics chassis box.
 */

interface PartSpec {
    name: string;
    material: StandardMaterial;
    position: Vec3Tuple;
    scale: Vec3Tuple;
    castShadows?: boolean;
    euler?: Vec3Tuple;
}

function addBox(
    parent: Entity,
    name: string,
    material: StandardMaterial,
    position: Vec3Tuple,
    scale: Vec3Tuple,
    options: { castShadows?: boolean; receiveShadows?: boolean; euler?: Vec3Tuple } = {}
): void {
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
}

export interface AustinVehicleRig {
    chassis: Entity;
    wheels: Entity[];
}

export function buildAustinVehicleRig(
    app: AppBase,
    root: Entity,
    mats: {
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
    },
    spawn: Vec3Tuple,
    yawDeg: number
): AustinVehicleRig {
    const device: GraphicsDevice = app.graphicsDevice;
    const [spawnX, spawnY, spawnZ] = spawn;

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
    chassis.setLocalEulerAngles(0, yawDeg, 0);
    root.addChild(chassis);

    const wheelSpec = VEHICLE_SPEC.wheels[0];
    const trackX = Math.abs(wheelSpec.localPosition[0]);
    const axleZ = Math.abs(wheelSpec.localPosition[2]);
    const bodyHalf = 0.78;
    const bumperHalf = 0.86;

    const parts: PartSpec[] = [
        { name: 'Underbody', material: mats.wheelWell, position: [0, -0.34, 0], scale: [1.62, 0.14, 3.7] },
        {
            name: 'BodyLower',
            material: mats.bodyPaint,
            position: [0, -0.02, 0],
            scale: [bodyHalf * 2, 0.52, 4.2],
            castShadows: true
        },
        {
            name: 'Hood',
            material: mats.bodyPaint,
            position: [0, 0.34, 1.55],
            scale: [1.5, 0.14, 1.0],
            castShadows: true,
            euler: [4, 0, 0]
        },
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
        {
            name: 'Tailgate',
            material: mats.bodyPaint,
            position: [0, 0.34, -2.06],
            scale: [1.48, 0.62, 0.18],
            castShadows: true
        },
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
        { name: 'SkidFront', material: mats.skidPlate, position: [0, -0.22, 2.12], scale: [1.4, 0.05, 0.26] },
        { name: 'SkidRear', material: mats.skidPlate, position: [0, -0.22, -2.12], scale: [1.4, 0.05, 0.26] },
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
        { name: 'RockerWest', material: mats.cladding, position: [-0.78, -0.22, 0], scale: [0.06, 0.16, 2.3] },
        { name: 'RockerEast', material: mats.cladding, position: [0.78, -0.22, 0], scale: [0.06, 0.16, 2.3] },
        { name: 'BeltlineWest', material: mats.cladding, position: [-0.76, 0.62, -0.4], scale: [0.03, 0.05, 1.9] },
        { name: 'BeltlineEast', material: mats.cladding, position: [0.76, 0.62, -0.4], scale: [0.03, 0.05, 1.9] },
        { name: 'RoofSpoiler', material: mats.bodyPaint, position: [0, 0.99, -1.38], scale: [1.38, 0.05, 0.24] },
        { name: 'RoofRailWest', material: mats.cladding, position: [-0.52, 1.0, -0.35], scale: [0.05, 0.05, 1.6] },
        { name: 'RoofRailEast', material: mats.cladding, position: [0.52, 1.0, -0.35], scale: [0.05, 0.05, 1.6] },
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
        { name: 'HeadlightWest', material: mats.headlight, position: [-0.52, 0.3, 2.14], scale: [0.44, 0.12, 0.06] },
        { name: 'HeadlightEast', material: mats.headlight, position: [0.52, 0.3, 2.14], scale: [0.44, 0.12, 0.06] },
        { name: 'DrlWest', material: mats.drl, position: [-0.52, 0.15, 2.14], scale: [0.4, 0.04, 0.04] },
        { name: 'DrlEast', material: mats.drl, position: [0.52, 0.15, 2.14], scale: [0.4, 0.04, 0.04] },
        { name: 'TaillightWest', material: mats.taillight, position: [-0.7, 0.4, -2.16], scale: [0.26, 0.13, 0.06] },
        { name: 'TaillightEast', material: mats.taillight, position: [0.7, 0.4, -2.16], scale: [0.26, 0.13, 0.06] },
        { name: 'TailLightBar', material: mats.taillight, position: [0, 0.56, -2.16], scale: [1.3, 0.06, 0.04] },
        { name: 'Grille', material: mats.grille, position: [0, 0.32, 2.18], scale: [0.9, 0.28, 0.05] },
        { name: 'GrilleSlat1', material: mats.grille, position: [0, 0.4, 2.2], scale: [0.9, 0.03, 0.02] },
        { name: 'GrilleSlat2', material: mats.grille, position: [0, 0.32, 2.2], scale: [0.9, 0.03, 0.02] },
        { name: 'GrilleSlat3', material: mats.grille, position: [0, 0.24, 2.2], scale: [0.9, 0.03, 0.02] },
        { name: 'PlateFront', material: mats.licensePlate, position: [0, 0.08, 2.2], scale: [0.4, 0.2, 0.02] },
        { name: 'PlateRear', material: mats.licensePlate, position: [0, 0.32, -2.18], scale: [0.4, 0.2, 0.02] },
        { name: 'ExhaustWest', material: mats.rim, position: [-0.32, -0.26, -2.18], scale: [0.12, 0.12, 0.08] },
        { name: 'ExhaustEast', material: mats.rim, position: [0.32, -0.26, -2.18], scale: [0.12, 0.12, 0.08] },
        // Cockpit interior.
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

    // Steering wheel (DriveSession rotates this child around local Z).
    const steeringWheel = new Entity('SteeringWheel');
    steeringWheel.setLocalPosition(0.34, 0.55, 0.24);
    steeringWheel.setLocalEulerAngles(-18, 0, 0);
    chassis.addChild(steeringWheel);
    const wheelRadius = 0.16;
    const ringSegments = 20;
    for (let i = 0; i < ringSegments; i++) {
        const angle = (i / ringSegments) * Math.PI * 2;
        addBox(
            steeringWheel,
            `SteeringWheelRim${i + 1}`,
            mats.cladding,
            [Math.cos(angle) * wheelRadius, Math.sin(angle) * wheelRadius, 0],
            [0.062, 0.028, 0.036],
            { euler: [0, 0, (angle * 180) / Math.PI + 90], receiveShadows: false }
        );
    }
    addBox(steeringWheel, 'SteeringWheelSpokeLeft', mats.rim, [-0.075, 0, 0.004], [0.13, 0.034, 0.028], {
        receiveShadows: false
    });
    addBox(steeringWheel, 'SteeringWheelSpokeRight', mats.rim, [0.075, 0, 0.004], [0.13, 0.034, 0.028], {
        receiveShadows: false
    });
    addBox(steeringWheel, 'SteeringWheelSpokeDown', mats.rim, [0, -0.075, 0.004], [0.034, 0.12, 0.028], {
        receiveShadows: false
    });
    addBox(steeringWheel, 'SteeringWheelHub', mats.rim, [0, 0, 0.008], [0.085, 0.085, 0.045], {
        receiveShadows: false
    });
    addBox(steeringWheel, 'SteeringWheelMarker', mats.rim, [0, 0.16, 0.024], [0.04, 0.022, 0.018], {
        receiveShadows: false
    });

    // Wheels as root-level entities (gameplay sets world transforms).
    const tyreMesh = buildTyreMesh(device, wheelSpec.radiusM, wheelSpec.widthM);
    const rimMesh = buildRimMesh(device, wheelSpec.radiusM, wheelSpec.widthM);
    const wheels: Entity[] = [];
    for (const wheel of VEHICLE_SPEC.wheels) {
        const parent = new Entity(wheel.name);
        parent.setLocalPosition(
            spawnX + wheel.localPosition[0],
            spawnY + wheel.localPosition[1],
            spawnZ + wheel.localPosition[2]
        );
        root.addChild(parent);
        wheels.push(parent);

        for (const [name, mesh, material] of [
            [`${wheel.name}-tyre`, tyreMesh, mats.tyre],
            [`${wheel.name}-rim`, rimMesh, mats.rim]
        ] as const) {
            const entity = new Entity(name);
            const instance = new MeshInstance(mesh, material);
            instance.castShadows = name.endsWith('-tyre');
            entity.addComponent('render', {
                meshInstances: [instance],
                castShadows: instance.castShadows,
                receiveShadows: name.endsWith('-tyre')
            });
            parent.addChild(entity);
        }
    }
    return { chassis, wheels };
}
