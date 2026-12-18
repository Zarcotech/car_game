import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import type { AppBase, Entity } from 'playcanvas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { VehicleController } from '../../src/gameplay/vehicle/vehicleController.ts';
import type { VehicleControllerInput } from '../../src/gameplay/vehicle/vehicleController.ts';
import { VEHICLE_SPEC } from '../../src/gameplay/vehicle/vehicleSpec.ts';
import type { Vec3Tuple } from '../../src/gameplay/vehicle/vehicleSpec.ts';
import { InputManager } from '../../src/input/InputManager.ts';
import { AmmoVehicle } from '../../src/physics/vehicle/ammoVehicle.ts';

/**
 * Pure Node Ammo lab for the M1 vehicle port: exercises the production
 * AmmoVehicle + VehicleController against the vendored Ammo WASM build with
 * the real VEHICLE_SPEC dimensions, tuning and spawn. Mirrors the test-track
 * ground collider (x in [-80, 80], z in [-330, 390], top at y = 0).
 */

const AMMO_DIR = fileURLToPath(new URL('../../public/ammo/', import.meta.url));
const FIXED_DT = 1 / 60;
const SPAWN_Z = VEHICLE_SPEC.spawn.position[2];

interface BtVector {
    x(): number;
    y(): number;
    z(): number;
    setValue(x: number, y: number, z: number): void;
}

interface BtQuat {
    x(): number;
    y(): number;
    z(): number;
    w(): number;
}

interface BtTransform {
    setIdentity(): void;
    setOrigin(origin: BtVector): void;
    getOrigin(): BtVector;
    getRotation(): BtQuat;
}

interface BtShape {
    calculateLocalInertia(mass: number, inertia: BtVector): void;
}

interface BtRigidBody {
    setDamping(linear: number, angular: number): void;
    setActivationState(state: number): void;
    activate(): void;
    getWorldTransform(): BtTransform;
    getCenterOfMassTransform(): BtTransform;
    getLinearVelocity(): BtVector;
    setLinearVelocity(velocity: BtVector): void;
    setAngularVelocity(velocity: BtVector): void;
}

interface BtWorld {
    setGravity(gravity: BtVector): void;
    addRigidBody(body: BtRigidBody): void;
    removeRigidBody(body: BtRigidBody): void;
    stepSimulation(dt: number, maxSubSteps: number, fixedTimeStep: number): void;
    addAction(action: unknown): void;
    removeAction(action: unknown): void;
}

interface AmmoApi {
    btVector3: new (x?: number, y?: number, z?: number) => BtVector;
    btTransform: new () => BtTransform;
    btBoxShape: new (halfExtents: BtVector) => BtShape;
    btDefaultCollisionConfiguration: new () => object;
    btCollisionDispatcher: new (config: object) => object;
    btDbvtBroadphase: new () => object;
    btSequentialImpulseConstraintSolver: new () => object;
    btDiscreteDynamicsWorld: new (dispatcher: object, broadphase: object, solver: object, config: object) => BtWorld;
    btDefaultMotionState: new (transform: BtTransform) => object;
    btRigidBodyConstructionInfo: new (mass: number, motionState: object, shape: BtShape, inertia: BtVector) => object;
    btRigidBody: new (info: object) => BtRigidBody;
    btRaycastVehicle: unknown;
    destroy(object: unknown): void;
}

let ammo: AmmoApi;

async function instantiateAmmo(): Promise<AmmoApi> {
    const glueText = readFileSync(resolve(AMMO_DIR, 'ammo.wasm.js'), 'utf8');
    const wasmBinary = readFileSync(resolve(AMMO_DIR, 'ammo.wasm.wasm'));
    const sandbox: Record<string, unknown> = {
        require: createRequire(import.meta.url),
        console,
        WebAssembly,
        process,
        Buffer,
        setTimeout,
        clearTimeout,
        __dirname: AMMO_DIR,
        __filename: resolve(AMMO_DIR, 'ammo.wasm.js')
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(glueText, sandbox, { filename: 'ammo.wasm.js' });
    const factory = sandbox.Ammo as (options: { wasmBinary: Uint8Array }) => Promise<unknown>;
    await factory({ wasmBinary });
    return sandbox.Ammo as AmmoApi;
}

interface FakeWheel {
    position: Vec3Tuple;
    rotation: [number, number, number, number];
    setPosition(x: number, y: number, z: number): void;
    setRotation(x: number, y: number, z: number, w: number): void;
}

interface LabFrameStats {
    minY: number;
    maxY: number;
    maxHeadingAbsDeg: number;
    maxSpeedKmh: number;
    maxZ: number;
    finite: boolean;
}

/**
 * One isolated Bullet world containing an AmmoVehicle bound to a chassis body
 * through a minimal structural stand-in for the PlayCanvas components.
 */
class VehicleLab {
    private readonly createdBodies: BtRigidBody[] = [];
    private readonly worldBodies = new Set<BtRigidBody>();
    private readonly createdShapes: BtShape[] = [];
    private readonly createdMotionStates: object[] = [];
    private readonly created: unknown[] = [];

    readonly world: BtWorld;
    readonly body: BtRigidBody;
    readonly rigidbodyState: { body: BtRigidBody; _simulationEnabled: boolean };
    readonly wheels: FakeWheel[];
    readonly controller = new VehicleController(VEHICLE_SPEC.tuning);
    readonly vehicle: AmmoVehicle;

    disposed = false;

    constructor() {
        const config = new ammo.btDefaultCollisionConfiguration();
        const dispatcher = new ammo.btCollisionDispatcher(config);
        const broadphase = new ammo.btDbvtBroadphase();
        const solver = new ammo.btSequentialImpulseConstraintSolver();
        this.created.push(config, dispatcher, broadphase, solver);
        this.world = new ammo.btDiscreteDynamicsWorld(dispatcher, broadphase, solver, config);
        this.applyGravity();

        // Same dimensions as the test-track ground collider.
        this.addStaticBox([80, 2, 360], [0, -2, 30]);

        this.body = this.createBody(VEHICLE_SPEC.chassisHalfExtents, VEHICLE_SPEC.massKg, VEHICLE_SPEC.spawn.position);
        this.body.setDamping(VEHICLE_SPEC.linearDamping, VEHICLE_SPEC.angularDamping);
        this.addBodyToWorld(this.body);

        this.rigidbodyState = { body: this.body, _simulationEnabled: true };
        this.wheels = VEHICLE_SPEC.wheels.map(() => {
            const wheel: FakeWheel = {
                position: [0, 0, 0],
                rotation: [0, 0, 0, 1],
                setPosition(x: number, y: number, z: number): void {
                    wheel.position = [x, y, z];
                },
                setRotation(x: number, y: number, z: number, w: number): void {
                    wheel.rotation = [x, y, z, w];
                }
            };
            return wheel;
        });

        const fakeApp = {
            systems: { rigidbody: { dynamicsWorld: this.world } }
        } as unknown as AppBase;
        const fakeChassis = { rigidbody: this.rigidbodyState } as unknown as Entity;
        this.vehicle = new AmmoVehicle({
            app: fakeApp,
            chassis: fakeChassis,
            wheels: this.wheels as unknown as Entity[],
            spec: VEHICLE_SPEC
        });
    }

    /** Adds a static obstacle box (e.g. a barrier) to the lab world. */
    addStaticBox(halfExtents: Vec3Tuple, position: Vec3Tuple): BtRigidBody {
        const body = this.createBody(halfExtents, 0, position);
        this.addBodyToWorld(body);
        return body;
    }

    /** Replaces the chassis body (to exercise AmmoVehicle rebuild handling). */
    replaceChassisBody(): BtRigidBody {
        const next = this.createBody(VEHICLE_SPEC.chassisHalfExtents, VEHICLE_SPEC.massKg, VEHICLE_SPEC.spawn.position);
        next.setDamping(VEHICLE_SPEC.linearDamping, VEHICLE_SPEC.angularDamping);
        // Retire the old chassis so the two bodies do not overlap at spawn.
        this.removeBodyFromWorld(this.body);
        this.addBodyToWorld(next);
        this.rigidbodyState.body = next;
        return next;
    }

    sync(): boolean {
        return this.vehicle.sync();
    }

    /** Runs one render frame: controls from controller, apply, step physics. */
    stepFrame(input: VehicleControllerInput, renderDt: number): void {
        const state = this.vehicle.readState();
        const controls = this.controller.update(renderDt, input, {
            forwardSpeedMs: state.forwardSpeedMs,
            speedKmh: state.speedKmh
        });
        this.vehicle.applyControls(controls);
        this.vehicle.syncWheelVisuals();
        this.world.stepSimulation(renderDt, 10, FIXED_DT);
    }

    /** Drives with constant input for the given simulated time, collecting stats. */
    drive(input: VehicleControllerInput, seconds: number, renderDt = FIXED_DT): LabFrameStats {
        const frames = Math.round(seconds / renderDt);
        const stats: LabFrameStats = {
            minY: Number.POSITIVE_INFINITY,
            maxY: Number.NEGATIVE_INFINITY,
            maxHeadingAbsDeg: 0,
            maxSpeedKmh: 0,
            maxZ: Number.NEGATIVE_INFINITY,
            finite: true
        };
        for (let i = 0; i < frames; i++) {
            this.stepFrame(input, renderDt);
            this.collect(stats);
        }
        return stats;
    }

    collect(stats: LabFrameStats): void {
        const state = this.vehicle.readState();
        const pos = this.position();
        const heading = this.headingDeg();
        stats.minY = Math.min(stats.minY, pos[1]);
        stats.maxY = Math.max(stats.maxY, pos[1]);
        stats.maxHeadingAbsDeg = Math.max(stats.maxHeadingAbsDeg, Math.abs(heading));
        stats.maxSpeedKmh = Math.max(stats.maxSpeedKmh, state.speedKmh);
        stats.maxZ = Math.max(stats.maxZ, pos[2]);
        if (
            !Number.isFinite(pos[0]) ||
            !Number.isFinite(pos[1]) ||
            !Number.isFinite(pos[2]) ||
            !Number.isFinite(state.speedKmh) ||
            !Number.isFinite(state.forwardSpeedMs) ||
            !Number.isFinite(heading)
        ) {
            stats.finite = false;
        }
    }

    state(): ReturnType<AmmoVehicle['readState']> {
        return this.vehicle.readState();
    }

    position(): Vec3Tuple {
        const p = this.body.getWorldTransform().getOrigin();
        return [p.x(), p.y(), p.z()];
    }

    velocity(): Vec3Tuple {
        const v = this.body.getLinearVelocity();
        return [v.x(), v.y(), v.z()];
    }

    forward(): Vec3Tuple {
        const q = this.body.getWorldTransform().getRotation();
        const x = q.x();
        const y = q.y();
        const z = q.z();
        const w = q.w();
        return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
    }

    headingDeg(): number {
        const f = this.forward();
        return (Math.atan2(f[0], f[2]) * 180) / Math.PI;
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.vehicle.dispose();
        for (const body of Array.from(this.worldBodies)) {
            this.removeBodyFromWorld(body);
        }
        for (const body of this.createdBodies) {
            ammo.destroy(body);
        }
        for (const motionState of this.createdMotionStates) {
            ammo.destroy(motionState);
        }
        for (const shape of this.createdShapes) {
            ammo.destroy(shape);
        }
        for (const item of this.created) {
            ammo.destroy(item);
        }
        this.createdBodies.length = 0;
        this.worldBodies.clear();
        this.createdShapes.length = 0;
        this.createdMotionStates.length = 0;
        this.created.length = 0;
    }

    private addBodyToWorld(body: BtRigidBody): void {
        this.world.addRigidBody(body);
        this.worldBodies.add(body);
        this.createdBodies.push(body);
    }

    private removeBodyFromWorld(body: BtRigidBody): void {
        if (this.worldBodies.delete(body)) {
            this.world.removeRigidBody(body);
        }
    }

    private applyGravity(): void {
        const gravity = new ammo.btVector3(0, -9.81, 0);
        this.world.setGravity(gravity);
        ammo.destroy(gravity);
    }

    private createBody(halfExtents: Vec3Tuple, mass: number, position: Vec3Tuple): BtRigidBody {
        const he = new ammo.btVector3(halfExtents[0], halfExtents[1], halfExtents[2]);
        const shape = new ammo.btBoxShape(he);
        ammo.destroy(he);
        this.createdShapes.push(shape);

        const transform = new ammo.btTransform();
        transform.setIdentity();
        const origin = new ammo.btVector3(position[0], position[1], position[2]);
        transform.setOrigin(origin);
        ammo.destroy(origin);

        const motionState = new ammo.btDefaultMotionState(transform);
        this.createdMotionStates.push(motionState);
        ammo.destroy(transform);

        const inertia = new ammo.btVector3(0, 0, 0);
        if (mass > 0) {
            shape.calculateLocalInertia(mass, inertia);
        }
        const info = new ammo.btRigidBodyConstructionInfo(mass, motionState, shape, inertia);
        const body = new ammo.btRigidBody(info);
        ammo.destroy(info);
        ammo.destroy(inertia);
        return body;
    }
}

const NO_INPUT: VehicleControllerInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

beforeAll(async () => {
    ammo = await instantiateAmmo();
    (globalThis as unknown as { Ammo?: AmmoApi }).Ammo = ammo;
});

afterAll(() => {
    delete (globalThis as unknown as { Ammo?: AmmoApi }).Ammo;
});

describe('VehicleController (pure control mapping)', () => {
    const tuning = VEHICLE_SPEC.tuning;

    it('maps throttle, braking, reverse with gear, handbrake and idle brake', () => {
        const controller = new VehicleController(tuning);

        const drive = controller.update(
            1 / 60,
            { throttle: 1, brake: 0, steer: 0, handbrake: false },
            { forwardSpeedMs: 0, speedKmh: 0 }
        );
        expect(drive.engineForceN).toBeCloseTo(tuning.maxEngineForceN);
        expect(drive.brakeForceN).toBe(0);
        expect(drive.gear).toBe('D');
        expect(drive.throttle).toBe(1);

        // Braking while moving forward: service brake, engine cut, still in D.
        const braking = controller.update(
            1 / 60,
            { throttle: 0, brake: 1, steer: 0, handbrake: false },
            { forwardSpeedMs: 20, speedKmh: 72 }
        );
        expect(braking.engineForceN).toBe(0);
        expect(braking.brakeForceN).toBeCloseTo(tuning.maxBrakeForceN);
        expect(braking.gear).toBe('D');

        // Holding brake at near standstill engages reverse.
        const reverse = controller.update(
            1 / 60,
            { throttle: 0, brake: 1, steer: 0, handbrake: false },
            { forwardSpeedMs: 0.5, speedKmh: 1.8 }
        );
        expect(reverse.gear).toBe('R');
        expect(reverse.engineForceN).toBeCloseTo(-tuning.maxEngineForceN * tuning.reverseFactor);
        expect(reverse.brakeForceN).toBe(0);
        expect(controller.driveDirection).toBe('R');

        // W brakes in reverse until near stop, then returns to drive.
        const reverseBrake = controller.update(
            1 / 60,
            { throttle: 1, brake: 0, steer: 0, handbrake: false },
            { forwardSpeedMs: -5, speedKmh: 18 }
        );
        expect(reverseBrake.brakeForceN).toBeCloseTo(tuning.maxBrakeForceN);
        expect(reverseBrake.engineForceN).toBe(0);
        expect(reverseBrake.gear).toBe('R');
        const backToDrive = controller.update(
            1 / 60,
            { throttle: 1, brake: 0, steer: 0, handbrake: false },
            { forwardSpeedMs: -0.3, speedKmh: 1.1 }
        );
        expect(backToDrive.gear).toBe('D');
        expect(backToDrive.engineForceN).toBeCloseTo(tuning.maxEngineForceN);

        // Handbrake applies to the rear wheels; idle brake holds when coasting.
        const handbrake = controller.update(
            1 / 60,
            { throttle: 0, brake: 0, steer: 0, handbrake: true },
            { forwardSpeedMs: 0, speedKmh: 0 }
        );
        expect(handbrake.handbrakeForceN).toBeCloseTo(tuning.handbrakeForceN);
        expect(handbrake.brakeForceN).toBeCloseTo(tuning.idleBrakeForceN);
        expect(handbrake.gear).toBe('N');
    });

    it('smooths steering frame-rate independently and reduces lock at speed', () => {
        const lowSpeed = new VehicleController(tuning);
        let leftAngle = 0;
        for (let i = 0; i < 60; i++) {
            leftAngle = lowSpeed.update(
                1 / 60,
                { throttle: 0, brake: 0, steer: -1, handbrake: false },
                { forwardSpeedMs: 0, speedKmh: 0 }
            ).steerAngleRad;
        }
        // Left input is negative under the +right convention.
        expect(leftAngle).toBeLessThan(0);
        expect(Math.abs(leftAngle)).toBeCloseTo(tuning.maxSteerRad, 4);

        const right = new VehicleController(tuning);
        let rightAngle = 0;
        for (let i = 0; i < 60; i++) {
            rightAngle = right.update(
                1 / 60,
                { throttle: 0, brake: 0, steer: 1, handbrake: false },
                { forwardSpeedMs: 0, speedKmh: 0 }
            ).steerAngleRad;
        }
        expect(rightAngle).toBeCloseTo(tuning.maxSteerRad, 4);

        // High-speed steering retains highSpeedSteerFactor of lock.
        const fast = new VehicleController(tuning);
        let fastAngle = 0;
        for (let i = 0; i < 60; i++) {
            fastAngle = fast.update(
                1 / 60,
                { throttle: 0, brake: 0, steer: 1, handbrake: false },
                { forwardSpeedMs: tuning.lowSpeedSteerThresholdKmh / 3.6, speedKmh: tuning.lowSpeedSteerThresholdKmh }
            ).steerAngleRad;
        }
        expect(fastAngle).toBeCloseTo(tuning.maxSteerRad * tuning.highSpeedSteerFactor, 4);

        // Same elapsed time at 1/30 and 1/120 gives the same steering ramp.
        const slowTick = new VehicleController(tuning);
        const fastTick = new VehicleController(tuning);
        let slowSteer = 0;
        let fastSteer = 0;
        for (let i = 0; i < 3; i++) {
            slowSteer = slowTick.update(
                1 / 30,
                { throttle: 0, brake: 0, steer: 1, handbrake: false },
                { forwardSpeedMs: 0, speedKmh: 0 }
            ).steer;
        }
        for (let i = 0; i < 12; i++) {
            fastSteer = fastTick.update(
                1 / 120,
                { throttle: 0, brake: 0, steer: 1, handbrake: false },
                { forwardSpeedMs: 0, speedKmh: 0 }
            ).steer;
        }
        expect(slowSteer).toBeCloseTo(fastSteer, 6);

        slowTick.reset();
        const idle = slowTick.update(1 / 60, NO_INPUT, { forwardSpeedMs: 0, speedKmh: 0 });
        expect(idle.steer).toBe(0);
        expect(idle.steerAngleRad).toBe(0);
        expect(idle.gear).toBe('N');
        expect(idle.brakeForceN).toBeCloseTo(tuning.idleBrakeForceN);
    });
});

describe('AmmoVehicle physics lab (VEHICLE_SPEC, vendored Ammo)', () => {
    it('accelerates to over 130 km/h and stays stable for 10 s', () => {
        const lab = new VehicleLab();
        try {
            expect(lab.sync()).toBe(true);
            const throttle: VehicleControllerInput = { ...NO_INPUT, throttle: 1 };
            const stats = lab.drive(throttle, 10);
            const state = lab.state();
            const pos = lab.position();

            expect(stats.finite).toBe(true);
            expect(state.speedKmh).toBeGreaterThanOrEqual(130);
            expect(state.forwardSpeedMs).toBeGreaterThan(36);
            expect(pos[1]).toBeGreaterThan(0.2);
            expect(stats.minY).toBeGreaterThan(0.2);
            expect(Math.abs(lab.headingDeg())).toBeLessThan(5);
            expect(stats.maxHeadingAbsDeg).toBeLessThan(5);
            expect(state.wheelContactCount).toBeGreaterThanOrEqual(3);
            expect(pos[2]).toBeGreaterThan(SPAWN_Z + 150);
            // Wheels were synced to believable world positions.
            for (const wheel of lab.wheels) {
                expect(wheel.position.every((value) => Number.isFinite(value))).toBe(true);
                expect(wheel.position[1]).toBeGreaterThan(0.05);
                expect(wheel.position[1]).toBeLessThan(1.2);
            }
        } finally {
            lab.dispose();
        }
    });

    it('brakes to a stop from speed', () => {
        const lab = new VehicleLab();
        try {
            const accelerate: VehicleControllerInput = { ...NO_INPUT, throttle: 1 };
            const brake: VehicleControllerInput = { ...NO_INPUT, brake: 1 };
            lab.drive(accelerate, 5);
            const speedBefore = lab.state().forwardSpeedMs;
            const zBefore = lab.position()[2];
            expect(speedBefore).toBeGreaterThan(20);

            let stoppedAtS = -1;
            for (let i = 0; i < 4 * 60; i++) {
                lab.stepFrame(brake, FIXED_DT);
                if (lab.state().forwardSpeedMs <= 0.8) {
                    stoppedAtS = (i + 1) * FIXED_DT;
                    break;
                }
            }
            const state = lab.state();
            const pos = lab.position();
            expect(stoppedAtS).toBeGreaterThan(0);
            expect(stoppedAtS).toBeLessThan(3.5);
            expect(Math.abs(state.forwardSpeedMs)).toBeLessThan(1.5);
            expect(state.speedKmh).toBeLessThan(6);
            expect(pos[2]).toBeGreaterThan(zBefore + 5);
            expect(Number.isFinite(pos[1])).toBe(true);
        } finally {
            lab.dispose();
        }
    });

    it('reverses along -Z when holding brake from rest', () => {
        const lab = new VehicleLab();
        try {
            const reverse: VehicleControllerInput = { ...NO_INPUT, brake: 1 };
            const stats = lab.drive(reverse, 3);
            const state = lab.state();
            const pos = lab.position();
            expect(stats.finite).toBe(true);
            expect(state.forwardSpeedMs).toBeLessThan(-4);
            expect(pos[2]).toBeLessThan(SPAWN_Z - 3);
            expect(Math.abs(lab.headingDeg())).toBeLessThan(10);
            expect(state.wheelContactCount).toBe(4);
            expect(lab.controller.driveDirection).toBe('R');
        } finally {
            lab.dispose();
        }
    });

    it('steers left and right consistently with heading changes', () => {
        const leftLab = new VehicleLab();
        const rightLab = new VehicleLab();
        try {
            const throttle: VehicleControllerInput = { ...NO_INPUT, throttle: 1 };
            const left = { ...throttle, steer: -1 };
            const right = { ...throttle, steer: 1 };
            leftLab.drive(left, 2);
            rightLab.drive(right, 2);

            const leftState = leftLab.state();
            const rightState = rightLab.state();
            const leftPos = leftLab.position();
            const rightPos = rightLab.position();

            // Positive steering input = right. Left input turns toward +X, which
            // is screen-left from the chase camera behind a +Z-facing car.
            expect(leftState.steerAngleRad).toBeLessThan(0);
            expect(rightState.steerAngleRad).toBeGreaterThan(0);
            expect(leftLab.headingDeg()).toBeGreaterThan(15);
            expect(rightLab.headingDeg()).toBeLessThan(-15);
            expect(leftPos[0]).toBeGreaterThan(2);
            expect(rightPos[0]).toBeLessThan(-2);
            expect(Number.isFinite(leftPos[1])).toBe(true);
            expect(Number.isFinite(rightPos[1])).toBe(true);
            expect(leftLab.velocity()[2]).toBeLessThan(20);
        } finally {
            leftLab.dispose();
            rightLab.dispose();
        }
    });

    it('collides with a static barrier without tunneling through it', () => {
        const lab = new VehicleLab();
        try {
            const barrierZ = -170;
            lab.addStaticBox([10, 0.8, 0.5], [0, 0.8, barrierZ]);
            const throttle: VehicleControllerInput = { ...NO_INPUT, throttle: 1 };
            const stats = lab.drive(throttle, 9);
            const pos = lab.position();
            const state = lab.state();

            expect(stats.finite).toBe(true);
            expect(stats.maxSpeedKmh).toBeGreaterThan(60);
            // Never tunneled past the barrier center; the chassis stayed on the
            // spawn side of the barrier and slowed down on impact.
            expect(stats.maxZ).toBeLessThan(barrierZ);
            expect(pos[2]).toBeLessThan(barrierZ - 0.5);
            expect(state.forwardSpeedMs).toBeLessThan(stats.maxSpeedKmh / 3.6);
            expect(pos[1]).toBeGreaterThan(0.1);
        } finally {
            lab.dispose();
        }
    });

    it('stays consistent across render frame rates with fixed 60 Hz physics', () => {
        const renderDts = [1 / 30, 1 / 60, 1 / 120];
        const results: { dt: number; speedMs: number; position: Vec3Tuple }[] = [];
        for (const renderDt of renderDts) {
            const lab = new VehicleLab();
            try {
                const throttle: VehicleControllerInput = { ...NO_INPUT, throttle: 1 };
                lab.drive(throttle, 6, renderDt);
                const state = lab.state();
                const pos = lab.position();
                expect(state.speedMs).toBeGreaterThan(20);
                expect(pos.every((value) => Number.isFinite(value))).toBe(true);
                results.push({ dt: renderDt, speedMs: state.forwardSpeedMs, position: pos });
            } finally {
                lab.dispose();
            }
        }

        const speeds = results.map((result) => result.speedMs);
        const meanSpeed = speeds.reduce((sum, value) => sum + value, 0) / speeds.length;
        for (const speed of speeds) {
            expect(Math.abs(speed - meanSpeed) / meanSpeed).toBeLessThan(0.05);
        }
        const zPositions = results.map((result) => result.position[2]);
        const meanZ = zPositions.reduce((sum, value) => sum + value, 0) / zPositions.length;
        for (const z of zPositions) {
            expect(Math.abs(z - meanZ)).toBeLessThan(2);
        }
        for (const result of results) {
            expect(Math.abs(result.position[0])).toBeLessThan(1);
            expect(result.position[1]).toBeGreaterThan(0.2);
        }
    });

    it('rebuilds when the chassis body changes and disposes safely twice', () => {
        const lab = new VehicleLab();
        try {
            expect(lab.sync()).toBe(true);
            lab.drive({ ...NO_INPUT, throttle: 1 }, 1);
            expect(lab.state().forwardSpeedMs).toBeGreaterThan(3);

            const oldZAtSwap = lab.body.getWorldTransform().getOrigin().z();
            const nextBody = lab.replaceChassisBody();
            expect(lab.sync()).toBe(true);
            expect(lab.vehicle.ready).toBe(true);
            expect(lab.state().forwardSpeedMs).toBe(0);
            expect(lab.state().wheelContactCount).toBe(0);

            lab.drive({ ...NO_INPUT, throttle: 1 }, 1);
            expect(lab.state().forwardSpeedMs).toBeGreaterThan(3);
            const nextPos = nextBody.getWorldTransform().getOrigin();
            expect(nextPos.z()).toBeGreaterThan(SPAWN_Z + 1);
            // The retired chassis body no longer receives drive forces or steps.
            const oldPos = lab.body.getWorldTransform().getOrigin();
            expect(Math.abs(oldPos.z() - oldZAtSwap)).toBeLessThan(0.01);

            lab.vehicle.dispose();
            expect(lab.vehicle.ready).toBe(false);
            expect(lab.vehicle.sync()).toBe(false);
            expect(() => lab.vehicle.dispose()).not.toThrow();
        } finally {
            lab.dispose();
        }
    });
});

describe('InputManager (keyboard and gamepad)', () => {
    type Listener = (event: unknown) => void;

    class FakeTarget {
        private readonly listeners = new Map<string, Set<Listener>>();

        addEventListener(type: string, listener: Listener): void {
            let set = this.listeners.get(type);
            if (!set) {
                set = new Set();
                this.listeners.set(type, set);
            }
            set.add(listener);
        }

        removeEventListener(type: string, listener: Listener): void {
            this.listeners.get(type)?.delete(listener);
        }

        emit(type: string, event: unknown): void {
            for (const listener of Array.from(this.listeners.get(type) ?? [])) {
                listener(event);
            }
        }
    }

    function keyEvent(code: string, options: { repeat?: boolean; target?: unknown } = {}): KeyboardEvent {
        let prevented = false;
        const event = {
            code,
            key: code,
            repeat: options.repeat ?? false,
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            target: options.target ?? { tagName: 'BODY' },
            defaultPrevented: false,
            preventDefault(): void {
                prevented = true;
            },
            wasPrevented(): boolean {
                return prevented;
            }
        };
        return event as unknown as KeyboardEvent;
    }

    function fakePad(axes: number[], buttons: { pressed: boolean; value: number }[]): Gamepad {
        return { connected: true, axes, buttons } as unknown as Gamepad;
    }

    it('maps keyboard controls, latches edges, ignores typing and clears on blur', () => {
        const win = new FakeTarget();
        const doc = new FakeTarget() as FakeTarget & { hidden: boolean };
        doc.hidden = false;
        const input = new InputManager({
            window: win as unknown as Window,
            document: doc as unknown as Document,
            navigator: null
        });

        const keyW = keyEvent('KeyW');
        win.emit('keydown', keyW);
        expect((keyW as unknown as { wasPrevented(): boolean }).wasPrevented()).toBe(true);
        const state = input.poll();
        expect(state.throttle).toBe(1);
        expect(state.source).toBe('keyboard');
        win.emit('keydown', keyEvent('ArrowUp'));
        win.emit('keyup', keyEvent('KeyW'));
        expect(input.poll().throttle).toBe(1);
        win.emit('keyup', keyEvent('ArrowUp'));
        expect(input.poll().throttle).toBe(0);

        win.emit('keydown', keyEvent('KeyA'));
        expect(input.poll().steer).toBe(-1);
        win.emit('keydown', keyEvent('KeyD'));
        expect(input.poll().steer).toBe(0);
        win.emit('keyup', keyEvent('KeyD'));
        win.emit('keyup', keyEvent('KeyA'));

        const space = keyEvent('Space');
        win.emit('keydown', space);
        expect((space as unknown as { wasPrevented(): boolean }).wasPrevented()).toBe(true);
        expect(input.poll().handbrake).toBe(true);
        win.emit('keyup', space);
        expect(input.poll().handbrake).toBe(false);

        // Keys typed into form fields are ignored and not prevented.
        const typed = keyEvent('KeyW', { target: { tagName: 'INPUT' } });
        win.emit('keydown', typed);
        expect((typed as unknown as { wasPrevented(): boolean }).wasPrevented()).toBe(false);
        expect(input.poll().throttle).toBe(0);

        // Edge-triggered actions fire once (ignoring auto-repeat).
        win.emit('keydown', keyEvent('KeyR', { repeat: true }));
        win.emit('keydown', keyEvent('KeyR'));
        expect(input.consumePressed('reset')).toBe(true);
        expect(input.consumePressed('reset')).toBe(false);
        win.emit('keydown', keyEvent('KeyC'));
        expect(input.consumePressed('camera')).toBe(true);
        win.emit('keyup', keyEvent('KeyR'));
        win.emit('keyup', keyEvent('KeyC'));

        // Held keys clear on blur / hidden visibility.
        win.emit('keydown', keyEvent('KeyW'));
        expect(input.poll().throttle).toBe(1);
        win.emit('blur', {});
        expect(input.poll().throttle).toBe(0);
        win.emit('keydown', keyEvent('KeyS'));
        doc.hidden = true;
        doc.emit('visibilitychange', {});
        expect(input.poll().brake).toBe(0);

        input.dispose();
        win.emit('keydown', keyEvent('KeyW'));
        expect(input.poll().throttle).toBe(0);
    });

    it('reads the first gamepad with deadzone, triggers and edge buttons', () => {
        const win = new FakeTarget();
        let pad: Gamepad | null = null;
        const input = new InputManager({
            window: win as unknown as Window,
            document: null,
            navigator: { getGamepads: () => [null, pad] } as unknown as Navigator
        });

        expect(input.poll().source).toBe('none');

        // Inside the 0.12 deadzone the stick reads as centered.
        const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
        pad = fakePad([0.06, 0], buttons);
        expect(input.poll().steer).toBe(0);

        pad = fakePad([0.56, 0], buttons);
        const stick = input.poll();
        expect(stick.steer).toBeCloseTo(0.5, 5);
        expect(stick.source).toBe('gamepad');

        buttons[7] = { pressed: true, value: 0.8 };
        buttons[6] = { pressed: true, value: 0.4 };
        buttons[0] = { pressed: true, value: 1 };
        const triggers = input.poll();
        expect(triggers.throttle).toBeCloseTo(0.8, 5);
        expect(triggers.brake).toBeCloseTo(0.4, 5);
        expect(triggers.handbrake).toBe(true);
        expect(triggers.source).toBe('gamepad');

        // Edge-triggered buttons fire once per press.
        buttons[3] = { pressed: true, value: 1 };
        buttons[8] = { pressed: true, value: 1 };
        input.poll();
        expect(input.consumePressed('camera')).toBe(true);
        expect(input.consumePressed('camera')).toBe(false);
        expect(input.consumePressed('reset')).toBe(true);
        expect(input.consumePressed('reset')).toBe(false);
        input.poll();
        expect(input.consumePressed('camera')).toBe(false);
        buttons[3] = { pressed: false, value: 0 };
        input.poll();
        buttons[3] = { pressed: true, value: 1 };
        input.poll();
        expect(input.consumePressed('camera')).toBe(true);

        // Releasing all input returns the source to none.
        pad = fakePad(
            [0, 0],
            Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }))
        );
        expect(input.poll().source).toBe('none');

        input.clear();
        expect(input.state.source).toBe('none');
        input.dispose();
    });
});
