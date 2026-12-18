import type { Vec3Tuple } from './vehicleSpec.ts';

export type CameraMode = 'chase' | 'cockpit';
export type Gear = 'D' | 'R' | 'N';
export type InputSource = 'keyboard' | 'gamepad' | 'none';

export interface VehicleSnapshot {
    ready: boolean;
    paused: boolean;
    speedKmh: number;
    speedMs: number;
    /** Positive moving forward, negative reversing. */
    forwardSpeedMs: number;
    gear: Gear;
    throttle: number;
    brake: number;
    steer: number;
    handbrake: boolean;
    cameraMode: CameraMode;
    position: Vec3Tuple;
    rotationDeg: Vec3Tuple;
    headingDeg: number;
    steerAngleRad: number;
    engineForceN: number;
    resetCount: number;
    collisionCount: number;
    inputSource: InputSource;
    wheelContactCount: number;
}
