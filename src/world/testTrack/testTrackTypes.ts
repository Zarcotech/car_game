import type { Entity } from 'playcanvas';

import type { Vec3Tuple } from '../../gameplay/vehicle/vehicleSpec.ts';

export interface ResetPoint {
    position: Vec3Tuple;
    rotationDeg: Vec3Tuple;
}

/** Contract between the test-track world builder and the vehicle drive session. */
export interface TestTrackScene {
    root: Entity;
    camera: Entity;
    chassis: Entity;
    /** Visual wheel entities ordered [FL, FR, RL, RR], matching VEHICLE_SPEC.wheels. */
    wheels: Entity[];
    spawn: ResetPoint;
    resetPoints: ResetPoint[];
    entityNames: string[];
    dispose(): void;
}
