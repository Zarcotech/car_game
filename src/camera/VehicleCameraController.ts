import { Quat, Vec3 } from 'playcanvas';
import type { Entity } from 'playcanvas';

import type { CameraMode } from '../gameplay/vehicle/types.ts';
import type { VehicleCameraSpec } from '../gameplay/vehicle/vehicleSpec.ts';

/**
 * Chase and cockpit/hood cameras for the player vehicle.
 *
 * The camera is presentation only: it reads the chassis world transform each
 * frame and never drives physics. Chase mode follows behind the chassis (+Z
 * forward) with frame-rate-independent exponential smoothing; cockpit mode is
 * rigidly attached at the chassis-local cockpit offset. Field of view widens
 * from baseFovDeg to maxFovDeg as speed approaches fovSpeedKmh.
 */

/** Chassis-local forward (+Z). */
const LOCAL_FORWARD = new Vec3(0, 0, 1);
const LOOK_TARGET_HEIGHT_M = 0.3;
const COCKPIT_LOOK_DISTANCE_M = 10;
const COCKPIT_LOOK_UP_M = 0.45;
const MAX_DT = 0.1;
const FOV_EPSILON = 0.01;

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

export class VehicleCameraController {
    private readonly cameraEntity: Entity;
    private readonly spec: VehicleCameraSpec;
    private readonly cockpitOffsetLocal: Vec3;
    private currentMode: CameraMode = 'chase';
    private hasSmoothPosition = false;
    private lastAppliedFov = Number.NaN;
    private disposed = false;

    // Reusable scratch objects (no per-frame allocations).
    private readonly carPos = new Vec3();
    private readonly chassisRotation = new Quat();
    private readonly forward = new Vec3();
    private readonly flatForward = new Vec3();
    private readonly desiredPos = new Vec3();
    private readonly lookTarget = new Vec3();
    private readonly smoothPos = new Vec3();
    private readonly cockpitPos = new Vec3();
    private readonly cockpitLookTarget = new Vec3();
    private readonly cockpitOffsetWorld = new Vec3();

    constructor(cameraEntity: Entity, spec: VehicleCameraSpec) {
        this.cameraEntity = cameraEntity;
        this.spec = spec;
        this.cockpitOffsetLocal = new Vec3(spec.cockpitOffset[0], spec.cockpitOffset[1], spec.cockpitOffset[2]);
    }

    get mode(): CameraMode {
        return this.currentMode;
    }

    setMode(mode: CameraMode): void {
        if (mode === this.currentMode) {
            return;
        }
        this.currentMode = mode;
        // Snap the chase anchor when re-entering chase so the camera does not
        // fly through the world from the cockpit position.
        this.hasSmoothPosition = false;
    }

    toggle(): CameraMode {
        this.setMode(this.currentMode === 'chase' ? 'cockpit' : 'chase');
        return this.currentMode;
    }

    /** Instantly places the camera for the current mode (reset / spawn). */
    snap(chassis: Entity): void {
        if (this.disposed) {
            return;
        }
        this.readChassis(chassis);
        this.computeChaseDesired();
        this.smoothPos.copy(this.desiredPos);
        this.hasSmoothPosition = true;
        this.lastAppliedFov = Number.NaN;
        this.applyCamera(this.spec.baseFovDeg);
    }

    update(dt: number, chassis: Entity, speedKmh: number): void {
        if (this.disposed) {
            return;
        }
        const step = Number.isFinite(dt) ? clamp(dt, 0, MAX_DT) : 0;
        this.readChassis(chassis);
        this.computeChaseDesired();

        if (!this.hasSmoothPosition) {
            this.smoothPos.copy(this.desiredPos);
            this.hasSmoothPosition = true;
        } else {
            // Frame-rate-independent exponential smoothing.
            const alpha = 1 - Math.exp(-this.spec.chaseSmoothing * step);
            this.smoothPos.lerp(this.smoothPos, this.desiredPos, alpha);
        }

        const speedFraction = this.spec.fovSpeedKmh > 0 ? clamp(Math.abs(speedKmh) / this.spec.fovSpeedKmh, 0, 1) : 0;
        const fov = this.spec.baseFovDeg + (this.spec.maxFovDeg - this.spec.baseFovDeg) * speedFraction;
        this.applyCamera(fov);
    }

    dispose(): void {
        this.disposed = true;
        this.hasSmoothPosition = false;
    }

    private readChassis(chassis: Entity): void {
        this.carPos.copy(chassis.getPosition());
        this.chassisRotation.copy(chassis.getRotation());
        this.chassisRotation.transformVector(LOCAL_FORWARD, this.forward);
        this.flatForward.set(this.forward.x, 0, this.forward.z);
        if (this.flatForward.lengthSq() < 1e-6) {
            // Chassis pointing straight up/down: heading is undefined, fall back to +Z.
            this.flatForward.set(0, 0, 1);
        } else {
            this.flatForward.normalize();
        }
    }

    private computeChaseDesired(): void {
        const { chaseDistanceM, chaseHeightM, lookAheadM } = this.spec;
        this.desiredPos.copy(this.carPos);
        this.desiredPos.x -= this.flatForward.x * chaseDistanceM;
        this.desiredPos.y += chaseHeightM;
        this.desiredPos.z -= this.flatForward.z * chaseDistanceM;

        this.lookTarget.copy(this.carPos);
        this.lookTarget.x += this.flatForward.x * lookAheadM;
        this.lookTarget.y += LOOK_TARGET_HEIGHT_M;
        this.lookTarget.z += this.flatForward.z * lookAheadM;
    }

    private applyCamera(fov: number): void {
        if (this.currentMode === 'chase') {
            const pos = this.smoothPos;
            this.cameraEntity.setPosition(pos.x, pos.y, pos.z);
            this.cameraEntity.lookAt(this.lookTarget);
        } else {
            this.chassisRotation.transformVector(this.cockpitOffsetLocal, this.cockpitOffsetWorld);
            this.cockpitPos.copy(this.carPos).add(this.cockpitOffsetWorld);

            this.cockpitLookTarget.copy(this.cockpitPos);
            this.cockpitLookTarget.x += this.forward.x * COCKPIT_LOOK_DISTANCE_M;
            this.cockpitLookTarget.y += this.forward.y * COCKPIT_LOOK_DISTANCE_M + COCKPIT_LOOK_UP_M;
            this.cockpitLookTarget.z += this.forward.z * COCKPIT_LOOK_DISTANCE_M;

            this.cameraEntity.setPosition(this.cockpitPos.x, this.cockpitPos.y, this.cockpitPos.z);
            this.cameraEntity.lookAt(this.cockpitLookTarget);
        }

        if (!Number.isFinite(fov)) {
            return;
        }
        if (!Number.isFinite(this.lastAppliedFov) || Math.abs(fov - this.lastAppliedFov) > FOV_EPSILON) {
            const cameraComponent = this.cameraEntity.camera;
            if (cameraComponent) {
                cameraComponent.fov = fov;
                this.lastAppliedFov = fov;
            }
        }
    }
}
