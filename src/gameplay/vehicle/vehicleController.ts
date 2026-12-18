import type { Gear } from './types.ts';
import type { VehicleTuning } from './vehicleSpec.ts';

/**
 * Pure control mapping for the player vehicle: pedals, direction changes,
 * steering smoothing and speed-sensitive steering. Contains no PlayCanvas or
 * Ammo dependencies so it can be unit tested directly and reused by any
 * VehicleControls consumer.
 *
 * Sign conventions:
 * - `input.steer` and `output.steer` are -1 (left) .. +1 (right).
 * - `output.steerAngleRad` is the physical front-wheel angle, positive = right.
 *   The Ammo vehicle port converts it to Bullet's steering sign.
 * - `output.engineForceN` is per driven wheel; negative drives in reverse.
 */

export interface VehicleControllerInput {
    /** Throttle pedal, 0..1. */
    throttle: number;
    /** Brake pedal, 0..1. Also engages reverse when near standstill. */
    brake: number;
    /** Steering input, -1 (left) .. +1 (right). */
    steer: number;
    handbrake: boolean;
}

export interface VehicleControllerFeedback {
    /** Signed velocity along chassis +Z, m/s. */
    forwardSpeedMs: number;
    /** Planar speed magnitude, km/h. */
    speedKmh: number;
}

export interface VehicleControlOutput {
    /** Force per driven (rear) wheel, newtons; negative for reverse. */
    engineForceN: number;
    /** Service brake force per wheel, newtons. */
    brakeForceN: number;
    /** Handbrake force applied to the rear wheels, newtons. */
    handbrakeForceN: number;
    /** Front wheel steer angle, radians; positive = right. */
    steerAngleRad: number;
    gear: Gear;
    /** Clamped throttle pedal input, 0..1. */
    throttle: number;
    /** Clamped brake pedal input, 0..1. */
    brake: number;
    /** Smoothed steering input, -1..1, positive = right. */
    steer: number;
}

const MAX_DT = 0.1;
const PEDAL_THRESHOLD = 0.05;
/** Forward speed at/below which holding brake shifts from braking into reverse. */
const REVERSE_ENGAGE_SPEED_MS = 0.8;
/** Reverse speed at/above which holding throttle shifts from braking into drive. */
const FORWARD_ENGAGE_SPEED_MS = -0.8;
const STEER_RATE_PER_SEC = 3.4;
const STEER_RETURN_RATE_PER_SEC = 5.6;
const GEAR_SPEED_EPSILON_MS = 0.3;

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

function clamp01(value: number): number {
    return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}

function clampSigned(value: number): number {
    return Number.isFinite(value) ? clamp(value, -1, 1) : 0;
}

function moveToward(current: number, target: number, maxDelta: number): number {
    const delta = target - current;
    if (Math.abs(delta) <= maxDelta) {
        return target;
    }
    return current + Math.sign(delta) * maxDelta;
}

export class VehicleController {
    private readonly tuning: VehicleTuning;
    private direction: 'D' | 'R' = 'D';
    private steer = 0;

    constructor(tuning: VehicleTuning) {
        this.tuning = tuning;
    }

    /** Current shift direction: 'D' forward, 'R' reverse. */
    get driveDirection(): 'D' | 'R' {
        return this.direction;
    }

    /** Current smoothed steering input, -1..1, positive = right. */
    get steerInput(): number {
        return this.steer;
    }

    reset(): void {
        this.direction = 'D';
        this.steer = 0;
    }

    update(dt: number, input: VehicleControllerInput, feedback: VehicleControllerFeedback): VehicleControlOutput {
        const step = Number.isFinite(dt) ? clamp(dt, 0, MAX_DT) : 0;
        const throttleIn = clamp01(input.throttle);
        const brakeIn = clamp01(input.brake);
        const steerIn = clampSigned(input.steer);
        const handbrake = Boolean(input.handbrake);
        const forwardSpeedMs = Number.isFinite(feedback.forwardSpeedMs) ? feedback.forwardSpeedMs : 0;
        const speedKmh = Number.isFinite(feedback.speedKmh) ? Math.abs(feedback.speedKmh) : 0;

        // Shift between drive and reverse. Braking brings the car to a near
        // stop first; only then does the held brake pedal become reverse drive.
        if (this.direction === 'D') {
            if (
                brakeIn > PEDAL_THRESHOLD &&
                throttleIn <= PEDAL_THRESHOLD &&
                forwardSpeedMs <= REVERSE_ENGAGE_SPEED_MS
            ) {
                this.direction = 'R';
            }
        } else if (
            throttleIn > PEDAL_THRESHOLD &&
            brakeIn <= PEDAL_THRESHOLD &&
            forwardSpeedMs >= FORWARD_ENGAGE_SPEED_MS
        ) {
            this.direction = 'D';
        }

        let throttleInput = 0;
        let brakeInput = 0;
        let engineForceN = 0;

        if (this.direction === 'D') {
            throttleInput = throttleIn;
            if (brakeIn > PEDAL_THRESHOLD) {
                // Brake overrides throttle when both pedals are held.
                brakeInput = brakeIn;
                throttleInput = 0;
            }
            engineForceN = throttleInput * this.tuning.maxEngineForceN;
        } else {
            // In reverse, S is reverse throttle and W is service brake.
            throttleInput = brakeIn;
            if (throttleIn > PEDAL_THRESHOLD) {
                brakeInput = throttleIn;
                throttleInput = 0;
            }
            engineForceN =
                throttleInput > 0 ? -throttleInput * this.tuning.maxEngineForceN * this.tuning.reverseFactor : 0;
        }

        let brakeForceN: number;
        if (brakeInput > 1e-3) {
            brakeForceN = brakeInput * this.tuning.maxBrakeForceN;
        } else if (throttleInput > 1e-3) {
            brakeForceN = 0;
        } else {
            brakeForceN = this.tuning.idleBrakeForceN;
        }
        const handbrakeForceN = handbrake ? this.tuning.handbrakeForceN : 0;

        // Steering: rate-limited toward the input, quicker when returning to center.
        const returning = Math.abs(steerIn) < Math.abs(this.steer);
        const rate = returning ? STEER_RETURN_RATE_PER_SEC : STEER_RATE_PER_SEC;
        this.steer = moveToward(this.steer, steerIn, rate * step);

        // Speed-sensitive steering: full lock at low speed, tapering to
        // highSpeedSteerFactor at and above lowSpeedSteerThresholdKmh.
        const threshold = this.tuning.lowSpeedSteerThresholdKmh;
        const speedFraction = threshold > 0 ? clamp(speedKmh / threshold, 0, 1) : 1;
        const steerFactor = 1 - (1 - this.tuning.highSpeedSteerFactor) * speedFraction;
        const maxAngle = this.tuning.maxSteerRad * steerFactor;
        const steerAngleRad = this.steer * maxAngle;

        let gear: Gear;
        if (this.direction === 'R') {
            gear = brakeIn > PEDAL_THRESHOLD || forwardSpeedMs < -GEAR_SPEED_EPSILON_MS ? 'R' : 'N';
        } else {
            gear = throttleIn > PEDAL_THRESHOLD || forwardSpeedMs > GEAR_SPEED_EPSILON_MS ? 'D' : 'N';
        }

        return {
            engineForceN,
            brakeForceN,
            handbrakeForceN,
            steerAngleRad,
            gear,
            throttle: throttleIn,
            brake: brakeIn,
            steer: this.steer
        };
    }
}
