import type { AppBase, Entity } from 'playcanvas';

import { VEHICLE_SPEC } from '../../gameplay/vehicle/vehicleSpec.ts';
import type { VehicleSpec, VehicleTuning } from '../../gameplay/vehicle/vehicleSpec.ts';

/**
 * Vehicle-simulation port wrapping Ammo/Bullet's btRaycastVehicle.
 *
 * The port owns only the native vehicle, its raycaster and a small set of
 * reusable scratch vectors. The chassis rigid body and physics world stay
 * owned by PlayCanvas; the chassis transform is never teleported or faked
 * here (DriveSession resets it through the rigidbody component).
 *
 * Conventions:
 * - Chassis forward is local +Z, up is +Y, right axis index 0 / up 1 / forward 2.
 * - `applyControls().steerAngleRad` is positive for a right turn. Bullet's
 *   steering sign is the opposite (positive Bullet steering turns toward +X,
 *   which is the left side of a chassis facing +Z), so it is negated here.
 */

type AmmoRigidBody = {
    setActivationState(state: number): void;
    activate?(): void;
    clearForces?(): void;
    setLinearVelocity(velocity: AmmoVector3): void;
    setAngularVelocity(velocity: AmmoVector3): void;
    getLinearVelocity(): AmmoVector3;
    getCenterOfMassTransform(): AmmoTransform;
};

type AmmoVector3 = {
    x(): number;
    y(): number;
    z(): number;
    setValue(x: number, y: number, z: number): void;
};

type AmmoQuaternion = {
    x(): number;
    y(): number;
    z(): number;
    w(): number;
};

type AmmoTransform = {
    getOrigin(): AmmoVector3;
    getRotation(): AmmoQuaternion;
};

type AmmoRaycastInfo = {
    m_isInContact: boolean;
};

type AmmoWheelInfo = {
    set_m_suspensionStiffness(value: number): void;
    set_m_wheelsDampingRelaxation(value: number): void;
    set_m_wheelsDampingCompression(value: number): void;
    set_m_frictionSlip(value: number): void;
    set_m_rollInfluence(value: number): void;
    get_m_raycastInfo(): AmmoRaycastInfo;
};

type AmmoTuning = {
    suspensionStiffness: number;
    suspensionCompression: number;
    suspensionDamping: number;
    suspensionRestLength: number;
    frictionSlipFront: number;
    frictionSlipRear: number;
    rollInfluence: number;
};

type AmmoVehicleRaycaster = object;

type AmmoRaycastVehicle = {
    setCoordinateSystem(right: number, up: number, forward: number): void;
    addWheel(
        connectionPointCs: AmmoVector3,
        wheelDirectionCs: AmmoVector3,
        wheelAxleCs: AmmoVector3,
        suspensionRestLength: number,
        wheelRadius: number,
        tuning: AmmoTuning,
        isFrontWheel: boolean
    ): AmmoWheelInfo;
    getWheelInfo(index: number): AmmoWheelInfo;
    getNumWheels(): number;
    applyEngineForce(force: number, wheel: number): void;
    setBrake(brake: number, wheel: number): void;
    setSteeringValue(steering: number, wheel: number): void;
    updateWheelTransform(wheelIndex: number, interpolatedTransform: boolean): void;
    getWheelTransformWS(wheelIndex: number): AmmoTransform;
    resetSuspension(): void;
};

type AmmoModule = {
    btVector3: new (x?: number, y?: number, z?: number) => AmmoVector3;
    btVehicleTuning: new () => AmmoTuning;
    btDefaultVehicleRaycaster: new (world: unknown) => AmmoVehicleRaycaster;
    btRaycastVehicle: new (
        tuning: AmmoTuning,
        chassis: AmmoRigidBody,
        raycaster: AmmoVehicleRaycaster
    ) => AmmoRaycastVehicle;
    destroy(object: unknown): void;
};

type RigidBodyInternals = {
    _simulationEnabled?: boolean;
};

type ScratchVectors = {
    connectionPoint: AmmoVector3;
    wheelDirection: AmmoVector3;
    wheelAxle: AmmoVector3;
    zero: AmmoVector3;
};

const DISABLE_DEACTIVATION = 4;
/** Bullet positive steering rotates toward +X (left when facing +Z). */
const BULLET_STEER_SIGN = -1;

/**
 * Bundled Ammo builds cannot destroy btVehicleTuning, so share one per Ammo
 * runtime (same approach as the official PlayCanvas vehicle script).
 */
const sharedTuning = new WeakMap<object, AmmoTuning>();

function getSharedTuning(ammo: AmmoModule): AmmoTuning {
    const key = ammo as unknown as object;
    let tuning = sharedTuning.get(key);
    if (!tuning) {
        tuning = new ammo.btVehicleTuning();
        sharedTuning.set(key, tuning);
    }
    return tuning;
}

function resolveAmmo(): AmmoModule {
    const scope = globalThis as unknown as { Ammo?: AmmoModule };
    const ammo = scope.Ammo;
    if (!ammo || typeof ammo.btRaycastVehicle !== 'function' || typeof ammo.btVector3 !== 'function') {
        throw new Error('Ammo vehicle APIs are not available on globalThis.Ammo');
    }
    return ammo;
}

function isRigidBodySimulating(rigidbody: { _simulationEnabled?: boolean }): boolean {
    return rigidbody._simulationEnabled !== false;
}

function sanitize(value: number): number {
    return Number.isFinite(value) ? value : 0;
}

export interface VehicleControls {
    /** Drive force per driven (rear) wheel, newtons. Negative drives in reverse (-Z). */
    engineForceN: number;
    /** Service brake force applied to every wheel. */
    brakeForceN: number;
    /** Additional handbrake force applied to the rear wheels only. */
    handbrakeForceN: number;
    /** Front wheel steering angle, positive = right turn. */
    steerAngleRad: number;
}

export interface AmmoVehicleState {
    /** Planar speed magnitude, km/h. */
    speedKmh: number;
    /** Planar speed magnitude, m/s. */
    speedMs: number;
    /** Signed velocity along chassis +Z, m/s. */
    forwardSpeedMs: number;
    wheelContactCount: number;
    steerAngleRad: number;
    engineForceN: number;
}

export interface AmmoVehicleOptions {
    app: AppBase;
    chassis: Entity;
    wheels: Entity[];
    spec?: VehicleSpec;
}

export class AmmoVehicle {
    private readonly app: AppBase;
    private readonly chassis: Entity;
    private readonly wheels: Entity[];
    private readonly spec: VehicleSpec;

    private ammo: AmmoModule | null = null;
    private scratch: ScratchVectors | null = null;

    private vehicle: AmmoRaycastVehicle | null = null;
    private raycaster: AmmoVehicleRaycaster | null = null;
    private body: AmmoRigidBody | null = null;
    private world: unknown = null;
    private actionRegistered = false;
    private wheelInfos: AmmoWheelInfo[] = [];
    private raycastInfos: AmmoRaycastInfo[] = [];
    private frontFlags: boolean[] = [];

    private steerAngleRad = 0;
    private engineForceN = 0;
    private disposed = false;

    constructor(options: AmmoVehicleOptions) {
        this.app = options.app;
        this.chassis = options.chassis;
        this.wheels = options.wheels;
        this.spec = options.spec ?? VEHICLE_SPEC;
    }

    /** True once a live Bullet vehicle is registered with the dynamics world. */
    get ready(): boolean {
        return this.vehicle !== null && this.actionRegistered;
    }

    /**
     * Lazily creates the native vehicle when the chassis body and dynamics
     * world exist, and rebuilds it if either identity changes.
     */
    sync(): boolean {
        if (this.disposed) {
            return false;
        }
        const rigidbody = this.chassis.rigidbody;
        const simulationEnabled = rigidbody ? isRigidBodySimulating(rigidbody as unknown as RigidBodyInternals) : false;
        const body = rigidbody && simulationEnabled ? (rigidbody.body as unknown as AmmoRigidBody | null) : null;
        const world = this.app.systems.rigidbody?.dynamicsWorld ?? null;

        if (this.vehicle && (body !== this.body || world !== this.world)) {
            this.destroyVehicle();
        }
        if (!body || !world) {
            return false;
        }
        if (!this.vehicle) {
            this.createVehicle(body, world);
        }
        this.body?.setActivationState(DISABLE_DEACTIVATION);
        return true;
    }

    applyControls(controls: VehicleControls): void {
        if (!this.sync() || !this.vehicle) {
            return;
        }
        const vehicle = this.vehicle;
        const steerAngleRad = sanitize(controls.steerAngleRad);
        const engineForceN = sanitize(controls.engineForceN);
        const brakeForceN = Math.max(0, sanitize(controls.brakeForceN));
        const handbrakeForceN = Math.max(0, sanitize(controls.handbrakeForceN));
        this.steerAngleRad = steerAngleRad;
        this.engineForceN = engineForceN;

        const bulletSteer = BULLET_STEER_SIGN * steerAngleRad;
        const wheelCount = this.wheelInfos.length;
        for (let i = 0; i < wheelCount; i++) {
            const isFront = this.frontFlags[i];
            vehicle.setSteeringValue(isFront ? bulletSteer : 0, i);
            vehicle.applyEngineForce(isFront ? 0 : engineForceN, i);
            vehicle.setBrake(brakeForceN + (isFront ? 0 : handbrakeForceN), i);
        }
        this.body?.setActivationState(DISABLE_DEACTIVATION);
    }

    /** Updates wheel entity world transforms from Bullet's wheel transforms. */
    syncWheelVisuals(): void {
        if (!this.vehicle) {
            return;
        }
        const vehicle = this.vehicle;
        const count = Math.min(this.wheels.length, this.wheelInfos.length);
        for (let i = 0; i < count; i++) {
            vehicle.updateWheelTransform(i, true);
            const transform = vehicle.getWheelTransformWS(i);
            const origin = transform.getOrigin();
            const rotation = transform.getRotation();
            const wheel = this.wheels[i];
            wheel.setPosition(origin.x(), origin.y(), origin.z());
            wheel.setRotation(rotation.x(), rotation.y(), rotation.z(), rotation.w());
        }
    }

    readState(): AmmoVehicleState {
        if (!this.vehicle || !this.body) {
            return {
                speedKmh: 0,
                speedMs: 0,
                forwardSpeedMs: 0,
                wheelContactCount: 0,
                steerAngleRad: this.steerAngleRad,
                engineForceN: this.engineForceN
            };
        }

        let wheelContactCount = 0;
        for (const info of this.raycastInfos) {
            if (info.m_isInContact) {
                wheelContactCount++;
            }
        }

        const velocity = this.body.getLinearVelocity();
        const vx = velocity.x();
        const vy = velocity.y();
        const vz = velocity.z();
        const speedMs = Math.hypot(vx, vz);
        const rotation = this.body.getCenterOfMassTransform().getRotation();
        const qx = rotation.x();
        const qy = rotation.y();
        const qz = rotation.z();
        const qw = rotation.w();
        // Chassis +Z in world space (rotate (0, 0, 1) by the body quaternion).
        const fx = 2 * (qx * qz + qw * qy);
        const fy = 2 * (qy * qz - qw * qx);
        const fz = 1 - 2 * (qx * qx + qy * qy);
        const forwardSpeedMs = vx * fx + vy * fy + vz * fz;

        return {
            speedKmh: speedMs * 3.6,
            speedMs,
            forwardSpeedMs,
            wheelContactCount,
            steerAngleRad: this.steerAngleRad,
            engineForceN: this.engineForceN
        };
    }

    /** Clears applied controls, suspension state and chassis motion. */
    reset(): void {
        this.steerAngleRad = 0;
        this.engineForceN = 0;
        if (this.vehicle) {
            const vehicle = this.vehicle;
            vehicle.resetSuspension();
            for (let i = 0; i < this.wheelInfos.length; i++) {
                vehicle.setSteeringValue(0, i);
                vehicle.applyEngineForce(0, i);
                vehicle.setBrake(0, i);
            }
        }
        if (this.body) {
            this.ensureScratch();
            const zero = this.scratch!.zero;
            zero.setValue(0, 0, 0);
            this.body.setLinearVelocity(zero);
            this.body.setAngularVelocity(zero);
            this.body.clearForces?.();
            this.body.activate?.();
            this.body.setActivationState(DISABLE_DEACTIVATION);
        }
    }

    /** Removes and destroys all native resources owned by this port. Idempotent. */
    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.destroyVehicle();
        if (this.ammo && this.scratch) {
            const ammo = this.ammo;
            ammo.destroy(this.scratch.connectionPoint);
            ammo.destroy(this.scratch.wheelDirection);
            ammo.destroy(this.scratch.wheelAxle);
            ammo.destroy(this.scratch.zero);
        }
        this.scratch = null;
        this.ammo = null;
    }

    private ensureScratch(): ScratchVectors {
        if (!this.scratch) {
            const ammo = resolveAmmo();
            this.ammo = ammo;
            this.scratch = {
                connectionPoint: new ammo.btVector3(0, 0, 0),
                wheelDirection: new ammo.btVector3(0, -1, 0),
                wheelAxle: new ammo.btVector3(-1, 0, 0),
                zero: new ammo.btVector3(0, 0, 0)
            };
        }
        return this.scratch;
    }

    private createVehicle(body: AmmoRigidBody, world: unknown): void {
        const ammo = resolveAmmo();
        this.ammo = ammo;
        const scratch = this.ensureScratch();
        const tuning = getSharedTuning(ammo);
        const specTuning = this.spec.tuning;

        const raycaster = new ammo.btDefaultVehicleRaycaster(world);
        const vehicle = new ammo.btRaycastVehicle(tuning, body, raycaster);
        vehicle.setCoordinateSystem(0, 1, 2);
        body.setActivationState(DISABLE_DEACTIVATION);

        scratch.wheelDirection.setValue(0, -1, 0);
        scratch.wheelAxle.setValue(-1, 0, 0);
        for (const wheel of this.spec.wheels) {
            const [x, y, z] = wheel.localPosition;
            scratch.connectionPoint.setValue(x, y, z);
            vehicle.addWheel(
                scratch.connectionPoint,
                scratch.wheelDirection,
                scratch.wheelAxle,
                specTuning.suspensionRestLength,
                wheel.radiusM,
                tuning,
                wheel.isFront
            );
        }

        // addWheel returns references into a growing native array; earlier
        // references are invalidated when later wheels are appended. Fetch
        // every wheel info only after all wheels have been added.
        const wheelInfos: AmmoWheelInfo[] = [];
        const raycastInfos: AmmoRaycastInfo[] = [];
        const frontFlags: boolean[] = [];
        const count = Math.min(vehicle.getNumWheels(), this.spec.wheels.length);
        for (let i = 0; i < count; i++) {
            const info = vehicle.getWheelInfo(i);
            const front = this.spec.wheels[i].isFront;
            applyWheelTuning(info, specTuning, front);
            wheelInfos.push(info);
            raycastInfos.push(info.get_m_raycastInfo());
            frontFlags.push(front);
        }

        addVehicleAction(world, vehicle);
        this.vehicle = vehicle;
        this.raycaster = raycaster;
        this.body = body;
        this.world = world;
        this.actionRegistered = true;
        this.wheelInfos = wheelInfos;
        this.raycastInfos = raycastInfos;
        this.frontFlags = frontFlags;
        this.steerAngleRad = 0;
        this.engineForceN = 0;
    }

    private destroyVehicle(): void {
        if (!this.vehicle) {
            return;
        }
        const vehicle = this.vehicle;
        const raycaster = this.raycaster;
        if (this.actionRegistered && this.world && this.ammo) {
            removeVehicleAction(this.world, vehicle);
        }
        if (this.ammo) {
            this.ammo.destroy(vehicle);
            if (raycaster) {
                this.ammo.destroy(raycaster);
            }
        }
        this.vehicle = null;
        this.raycaster = null;
        this.body = null;
        this.world = null;
        this.actionRegistered = false;
        this.wheelInfos = [];
        this.raycastInfos = [];
        this.frontFlags = [];
    }
}

function applyWheelTuning(info: AmmoWheelInfo, tuning: VehicleTuning, isFront: boolean): void {
    info.set_m_suspensionStiffness(tuning.suspensionStiffness);
    info.set_m_wheelsDampingRelaxation(tuning.suspensionDamping);
    info.set_m_wheelsDampingCompression(tuning.suspensionCompression);
    info.set_m_frictionSlip(isFront ? tuning.frictionSlipFront : tuning.frictionSlipRear);
    info.set_m_rollInfluence(tuning.rollInfluence);
}

type ActionWorld = {
    addAction(action: unknown): void;
    removeAction(action: unknown): void;
};

function addVehicleAction(world: unknown, vehicle: AmmoRaycastVehicle): void {
    (world as ActionWorld).addAction(vehicle);
}

function removeVehicleAction(world: unknown, vehicle: AmmoRaycastVehicle): void {
    (world as ActionWorld).removeAction(vehicle);
}
