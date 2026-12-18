import { Vec3 } from 'playcanvas';
import type { AppBase, GraphNode, RigidBodyComponent } from 'playcanvas';

import { VehicleCameraController } from '../../camera/VehicleCameraController.ts';
import { InputManager } from '../../input/InputManager.ts';
import { AmmoVehicle } from '../../physics/vehicle/ammoVehicle.ts';
import type { TestTrackScene } from '../../world/testTrack/testTrackTypes.ts';

import type { VehicleSnapshot } from './types.ts';
import { VehicleController } from './vehicleController.ts';
import { VEHICLE_SPEC } from './vehicleSpec.ts';
import type { Vec3Tuple } from './vehicleSpec.ts';

/**
 * Owns one driving session on the M1 test track: input polling, control
 * mapping, Ammo vehicle simulation, wheel visual sync, camera updates and the
 * HUD snapshot. PlayCanvas advances the physics world (fixed 60 Hz, max 10
 * substeps) before the app update callback that drives `update(dt)`.
 */

const FIXED_TIME_STEP = 1 / 60;
const MAX_SUB_STEPS = 10;
const MAX_FRAME_DT = 0.1;
const AUTO_RESET_Y = -5;
const COLLISION_COOLDOWN_S = 0.2;
const RESET_SETTLE_S = 0.25;
const RAD_TO_DEG = 180 / Math.PI;
const FORWARD_LOCAL = new Vec3(0, 0, 1);

export interface DriveSessionOptions {
    app: AppBase;
    scene: TestTrackScene;
}

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

export class DriveSession {
    private readonly app: AppBase;
    private readonly scene: TestTrackScene;
    private readonly input: InputManager;
    private readonly controller: VehicleController;
    private readonly vehicle: AmmoVehicle;
    private readonly camera: VehicleCameraController;
    private readonly steeringWheel: GraphNode | null;
    private isPaused = false;

    private collisionRigidbody: RigidBodyComponent | null = null;
    private collisionCount = 0;
    private resetCount = 0;
    private elapsedS = 0;
    private lastCollisionS = Number.NEGATIVE_INFINITY;
    private ignoreCollisionsUntilS = RESET_SETTLE_S;
    private disposed = false;

    // Scratch for snapshot computation.
    private readonly forward = new Vec3();

    private lastSnapshot: VehicleSnapshot;

    constructor(options: DriveSessionOptions) {
        this.app = options.app;
        this.scene = options.scene;

        const physics = this.app.systems.rigidbody;
        if (physics) {
            physics.fixedTimeStep = FIXED_TIME_STEP;
            physics.maxSubSteps = MAX_SUB_STEPS;
        }

        this.input = new InputManager();
        this.controller = new VehicleController(VEHICLE_SPEC.tuning);
        this.vehicle = new AmmoVehicle({
            app: this.app,
            chassis: this.scene.chassis,
            wheels: this.scene.wheels,
            spec: VEHICLE_SPEC
        });
        this.camera = new VehicleCameraController(this.scene.camera, VEHICLE_SPEC.camera);
        this.steeringWheel = this.scene.chassis.findByName('SteeringWheel');

        this.ensureCollisionListener();
        this.camera.snap(this.scene.chassis);
        this.lastSnapshot = this.freshSnapshot(false);
    }

    /** Advances the session for one render frame (dt clamped to 0.1 s). */
    setPaused(paused: boolean): void {
        this.isPaused = paused;
        this.lastSnapshot = { ...this.lastSnapshot, paused };
    }

    get paused(): boolean {
        return this.isPaused;
    }

    update(dt: number): VehicleSnapshot {
        if (this.disposed || this.isPaused) {
            return this.lastSnapshot;
        }
        const step = Number.isFinite(dt) ? clamp(dt, 0, MAX_FRAME_DT) : 0;
        this.elapsedS += step;
        this.ensureCollisionListener();

        this.input.poll();
        if (this.input.consumePressed('camera')) {
            this.camera.toggle();
        }
        const resetPressed = this.input.consumePressed('reset');
        if (resetPressed) {
            this.reset();
        }

        const ready = this.vehicle.sync();
        if (ready) {
            const y = this.scene.chassis.getPosition().y;
            if (!Number.isFinite(y) || y < AUTO_RESET_Y) {
                this.reset();
                this.vehicle.sync();
            }
        }

        const inputState = this.input.state;
        const vehicleState = this.vehicle.readState();
        const controls = this.controller.update(
            step,
            {
                throttle: inputState.throttle,
                brake: inputState.brake,
                steer: inputState.steer,
                handbrake: inputState.handbrake
            },
            {
                forwardSpeedMs: vehicleState.forwardSpeedMs,
                speedKmh: vehicleState.speedKmh
            }
        );

        this.updateSteeringWheel(controls.steerAngleRad);
        if (this.vehicle.ready) {
            this.vehicle.applyControls(controls);
            this.vehicle.syncWheelVisuals();
        }

        this.camera.update(step, this.scene.chassis, vehicleState.speedKmh);

        const chassis = this.scene.chassis;
        const position = chassis.getPosition();
        const euler = chassis.getEulerAngles();
        chassis.getRotation().transformVector(FORWARD_LOCAL, this.forward);
        const headingDeg = Math.atan2(this.forward.x, this.forward.z) * RAD_TO_DEG;

        this.lastSnapshot = {
            ready: this.vehicle.ready,
            paused: this.isPaused,
            speedKmh: vehicleState.speedKmh,
            speedMs: vehicleState.speedMs,
            forwardSpeedMs: vehicleState.forwardSpeedMs,
            gear: controls.gear,
            throttle: controls.throttle,
            brake: controls.brake,
            steer: controls.steer,
            handbrake: inputState.handbrake,
            cameraMode: this.camera.mode,
            position: [position.x, position.y, position.z],
            rotationDeg: [euler.x, euler.y, euler.z],
            headingDeg,
            steerAngleRad: controls.steerAngleRad,
            engineForceN: controls.engineForceN,
            resetCount: this.resetCount,
            collisionCount: this.collisionCount,
            inputSource: this.input.source,
            wheelContactCount: vehicleState.wheelContactCount
        };
        return this.lastSnapshot;
    }

    /**
     * Teleports the chassis to the scene spawn, zeroes motion, clears controls
     * and snaps the camera. Safe before the native vehicle is ready.
     */
    reset(): void {
        if (this.disposed) {
            return;
        }
        this.resetCount += 1;
        const spawn = this.scene.spawn;
        const position = new Vec3(spawn.position[0], spawn.position[1], spawn.position[2]);
        const angles = new Vec3(spawn.rotationDeg[0], spawn.rotationDeg[1], spawn.rotationDeg[2]);
        const rigidbody = this.scene.chassis.rigidbody;
        if (rigidbody) {
            rigidbody.teleport(position, angles);
            rigidbody.linearVelocity = Vec3.ZERO;
            rigidbody.angularVelocity = Vec3.ZERO;
            rigidbody.activate();
        } else {
            this.scene.chassis.setPosition(position.x, position.y, position.z);
            this.scene.chassis.setEulerAngles(angles.x, angles.y, angles.z);
        }

        this.vehicle.reset();
        this.controller.reset();
        this.input.clear();
        this.lastCollisionS = Number.NEGATIVE_INFINITY;
        this.ignoreCollisionsUntilS = this.elapsedS + RESET_SETTLE_S;

        this.camera.snap(this.scene.chassis);
        this.vehicle.syncWheelVisuals();
        this.updateSteeringWheel(0);
        this.lastSnapshot = this.freshSnapshot(this.vehicle.ready);
    }

    /**
     * Restores a persisted pose (e.g. from the location cookie) without
     * incrementing the reset counter or firing reset UI semantics.
     */
    restorePose(pose: { position: Vec3Tuple; headingDeg: number }): void {
        if (this.disposed) {
            return;
        }
        const [x, y, z] = pose.position;
        const position = new Vec3(x, y, z);
        const angles = new Vec3(0, Number.isFinite(pose.headingDeg) ? pose.headingDeg : 0, 0);
        const rigidbody = this.scene.chassis.rigidbody;
        if (rigidbody) {
            rigidbody.teleport(position, angles);
            rigidbody.linearVelocity = Vec3.ZERO;
            rigidbody.angularVelocity = Vec3.ZERO;
            rigidbody.activate();
        } else {
            this.scene.chassis.setPosition(position.x, position.y, position.z);
            this.scene.chassis.setEulerAngles(angles.x, angles.y, angles.z);
        }
        this.vehicle.sync();
        this.vehicle.reset();
        this.controller.reset();
        this.input.clear();
        this.lastCollisionS = Number.NEGATIVE_INFINITY;
        this.ignoreCollisionsUntilS = this.elapsedS + RESET_SETTLE_S;
        this.camera.snap(this.scene.chassis);
        this.vehicle.syncWheelVisuals();
        this.updateSteeringWheel(0);
        this.lastSnapshot = this.freshSnapshot(this.vehicle.ready);
    }

    /**
     * Floating-origin rebase helper: shifts the chassis by (-dx, -dz) in local
     * coordinates while preserving velocities, wheel visuals and camera
     * continuity. Callers shift the rendered world by (+dx, +dz) so the scene
     * looks unchanged in the new local frame.
     */
    shiftWorld(dx: number, dz: number): void {
        if (this.disposed || (dx === 0 && dz === 0)) {
            return;
        }
        const chassis = this.scene.chassis;
        const pos = chassis.getPosition();
        const target = new Vec3(pos.x - dx, pos.y, pos.z - dz);
        const rigidbody = chassis.rigidbody;
        if (rigidbody) {
            const linear = new Vec3().copy(rigidbody.linearVelocity);
            const angular = new Vec3().copy(rigidbody.angularVelocity);
            rigidbody.teleport(target, chassis.getRotation());
            rigidbody.linearVelocity = linear;
            rigidbody.angularVelocity = angular;
            rigidbody.activate();
        } else {
            chassis.setPosition(target.x, target.y, target.z);
        }
        this.camera.snap(chassis);
        this.vehicle.syncWheelVisuals();
        const euler = chassis.getEulerAngles();
        this.lastSnapshot = {
            ...this.lastSnapshot,
            position: [target.x, target.y, target.z] as Vec3Tuple,
            rotationDeg: [euler.x, euler.y, euler.z] as Vec3Tuple
        };
    }

    getSnapshot(): VehicleSnapshot {
        return this.lastSnapshot;
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        if (this.collisionRigidbody) {
            this.collisionRigidbody.off('collisionstart', this.onCollisionStart, this);
            this.collisionRigidbody = null;
        }
        this.input.dispose();
        this.vehicle.dispose();
        this.camera.dispose();
    }

    private ensureCollisionListener(): void {
        const rigidbody = this.scene.chassis.rigidbody ?? null;
        if (rigidbody === this.collisionRigidbody) {
            return;
        }
        if (this.collisionRigidbody) {
            this.collisionRigidbody.off('collisionstart', this.onCollisionStart, this);
        }
        this.collisionRigidbody = rigidbody;
        if (rigidbody) {
            rigidbody.on('collisionstart', this.onCollisionStart, this);
        }
    }

    private readonly onCollisionStart = (): void => {
        if (this.disposed) {
            return;
        }
        if (this.elapsedS < this.ignoreCollisionsUntilS) {
            return;
        }
        if (this.elapsedS - this.lastCollisionS < COLLISION_COOLDOWN_S) {
            return;
        }
        this.lastCollisionS = this.elapsedS;
        this.collisionCount += 1;
    };

    private updateSteeringWheel(steerAngleRad: number): void {
        if (!this.steeringWheel) {
            return;
        }
        const ratio = 6;
        const degrees = Number.isFinite(steerAngleRad) ? steerAngleRad * RAD_TO_DEG * ratio : 0;
        // Wheel geometry faces the driver; positive Z rotation is clockwise = right turn.
        this.steeringWheel.setLocalEulerAngles(-18, 0, degrees);
    }

    private freshSnapshot(ready: boolean): VehicleSnapshot {
        const chassis = this.scene.chassis;
        const position = chassis.getPosition();
        const euler = chassis.getEulerAngles();
        chassis.getRotation().transformVector(FORWARD_LOCAL, this.forward);
        const headingDeg = Math.atan2(this.forward.x, this.forward.z) * RAD_TO_DEG;
        return {
            ready,
            paused: this.isPaused,
            speedKmh: 0,
            speedMs: 0,
            forwardSpeedMs: 0,
            gear: 'N',
            throttle: 0,
            brake: 0,
            steer: 0,
            handbrake: false,
            cameraMode: this.camera.mode,
            position: [position.x, position.y, position.z] as Vec3Tuple,
            rotationDeg: [euler.x, euler.y, euler.z] as Vec3Tuple,
            headingDeg,
            steerAngleRad: 0,
            engineForceN: 0,
            resetCount: this.resetCount,
            collisionCount: this.collisionCount,
            inputSource: 'none',
            wheelContactCount: 0
        };
    }
}
