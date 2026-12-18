/** Shared M1 vehicle dimensions, tuning defaults and camera contract. */

export type Vec3Tuple = [number, number, number];

export interface WheelSpec {
    name: string;
    /** Connection point in chassis local space (+Z = vehicle forward). */
    localPosition: Vec3Tuple;
    isFront: boolean;
    radiusM: number;
    widthM: number;
}

export interface VehicleTuning {
    suspensionStiffness: number;
    suspensionCompression: number;
    suspensionDamping: number;
    suspensionRestLength: number;
    rollInfluence: number;
    frictionSlipFront: number;
    frictionSlipRear: number;
    /** Engine force per driven (rear) wheel, newtons. */
    maxEngineForceN: number;
    /** Service brake force applied per wheel. */
    maxBrakeForceN: number;
    /** Handbrake force applied to rear wheels. */
    handbrakeForceN: number;
    /** Idle creep/rolling brake force when no throttle or brake is applied. */
    idleBrakeForceN: number;
    maxSteerRad: number;
    /** Fraction of max steering retained at and above lowSpeedSteerThresholdKmh. */
    highSpeedSteerFactor: number;
    lowSpeedSteerThresholdKmh: number;
    /** Fraction of forward drive force available in reverse. */
    reverseFactor: number;
}

export interface VehicleCameraSpec {
    chaseDistanceM: number;
    chaseHeightM: number;
    lookAheadM: number;
    /** Camera smoothing rate (higher = snappier). */
    chaseSmoothing: number;
    /** Cockpit/hood camera offset in chassis local space. */
    cockpitOffset: Vec3Tuple;
    baseFovDeg: number;
    maxFovDeg: number;
    fovSpeedKmh: number;
}

export interface VehicleSpec {
    massKg: number;
    chassisHalfExtents: Vec3Tuple;
    linearDamping: number;
    angularDamping: number;
    wheels: WheelSpec[];
    tuning: VehicleTuning;
    spawn: { position: Vec3Tuple; rotationDeg: Vec3Tuple };
    camera: VehicleCameraSpec;
}

/** Vehicle faces +Z in chassis local space. Wheel order is [FL, FR, RL, RR]. */
export const VEHICLE_SPEC: VehicleSpec = {
    massKg: 1280,
    chassisHalfExtents: [0.94, 0.36, 2.2],
    linearDamping: 0.05,
    angularDamping: 0.4,
    wheels: [
        { name: 'wheel-fl', localPosition: [-0.94, 0, 1.42], isFront: true, radiusM: 0.44, widthM: 0.31 },
        { name: 'wheel-fr', localPosition: [0.94, 0, 1.42], isFront: true, radiusM: 0.44, widthM: 0.31 },
        { name: 'wheel-rl', localPosition: [-0.94, 0, -1.42], isFront: false, radiusM: 0.44, widthM: 0.31 },
        { name: 'wheel-rr', localPosition: [0.94, 0, -1.42], isFront: false, radiusM: 0.44, widthM: 0.31 }
    ],
    tuning: {
        suspensionStiffness: 34,
        suspensionCompression: 4.4,
        suspensionDamping: 2.3,
        suspensionRestLength: 0.3,
        rollInfluence: 0.05,
        frictionSlipFront: 3.2,
        frictionSlipRear: 3.4,
        maxEngineForceN: 3600,
        maxBrakeForceN: 60,
        handbrakeForceN: 90,
        idleBrakeForceN: 4,
        maxSteerRad: 0.52,
        highSpeedSteerFactor: 0.55,
        lowSpeedSteerThresholdKmh: 70,
        reverseFactor: 0.65
    },
    spawn: {
        position: [0, 0.95, -230],
        rotationDeg: [0, 0, 0]
    },
    camera: {
        chaseDistanceM: 7.2,
        chaseHeightM: 3.05,
        lookAheadM: 3,
        chaseSmoothing: 7,
        cockpitOffset: [0.34, 0.78, -0.36],
        baseFovDeg: 58,
        maxFovDeg: 74,
        fovSpeedKmh: 150
    }
};
