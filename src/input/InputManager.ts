import type { InputSource } from '../gameplay/vehicle/types.ts';

/**
 * Keyboard + gamepad input for the player vehicle.
 *
 * Keyboard: W/Up throttle, S/Down brake/reverse, A/Left steer left,
 * D/Right steer right, Space handbrake, R reset, C camera.
 * Gamepad (standard mapping, first connected pad): left stick X steer,
 * RT throttle, LT brake, A handbrake, Y camera toggle, Back/Select reset.
 *
 * Edge-triggered actions (`reset`, `camera`) are latched and consumed through
 * `consumePressed()` so a single press fires exactly once per frame.
 */

export type InputAction = 'reset' | 'camera';

export interface InputState {
    /** Throttle pedal, 0..1. */
    throttle: number;
    /** Brake pedal, 0..1. */
    brake: number;
    /** Steering axis, -1 (left) .. +1 (right). */
    steer: number;
    handbrake: boolean;
    source: InputSource;
}

export interface InputManagerOptions {
    /** Override for tests; defaults to the global window when present. */
    window?: Window | null;
    /** Override for tests; defaults to the global document when present. */
    document?: Document | null;
    /** Override for tests; defaults to the global navigator when present. */
    navigator?: Navigator | null;
}

const GAMEPAD_STEER_DEADZONE = 0.12;
const GAMEPAD_AXIS_STEER = 0;
const GAMEPAD_BUTTON_HANDBRAKE = 0;
const GAMEPAD_BUTTON_CAMERA = 3;
const GAMEPAD_BUTTON_BRAKE = 6;
const GAMEPAD_BUTTON_THROTTLE = 7;
const GAMEPAD_BUTTON_RESET = 8;

const THROTTLE_CODES = ['KeyW', 'ArrowUp'];
const BRAKE_CODES = ['KeyS', 'ArrowDown'];
const LEFT_CODES = ['KeyA', 'ArrowLeft'];
const RIGHT_CODES = ['KeyD', 'ArrowRight'];
const HANDBRAKE_CODES = ['Space'];
const ACTION_CODES = new Map<string, InputAction>([
    ['KeyR', 'reset'],
    ['KeyC', 'camera']
]);
const HANDLED_CODES = new Set<string>([
    ...THROTTLE_CODES,
    ...BRAKE_CODES,
    ...LEFT_CODES,
    ...RIGHT_CODES,
    ...HANDBRAKE_CODES,
    ...ACTION_CODES.keys()
]);

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

function isTypingTarget(target: EventTarget | null): boolean {
    if (!target || typeof target !== 'object') {
        return false;
    }
    const element = target as { tagName?: string; isContentEditable?: boolean };
    const tag = element.tagName?.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable === true;
}

function applyDeadzone(value: number, deadzone: number): number {
    if (!Number.isFinite(value)) {
        return 0;
    }
    const magnitude = Math.abs(value);
    if (magnitude <= deadzone) {
        return 0;
    }
    const scaled = (magnitude - deadzone) / (1 - deadzone);
    return clamp(Math.sign(value) * scaled, -1, 1);
}

function gamepadButtonValue(pad: Gamepad, index: number): number {
    const button = pad.buttons[index];
    if (!button) {
        return 0;
    }
    if (typeof button.value === 'number' && button.value > 0) {
        return clamp(button.value, 0, 1);
    }
    return button.pressed ? 1 : 0;
}

function gamepadButtonPressed(pad: Gamepad, index: number): boolean {
    const button = pad.buttons[index];
    return Boolean(button && (button.pressed || button.value > 0.5));
}

function anyCodePressed(codes: string[] | Set<string>, pressed: Set<string>): boolean {
    for (const code of codes) {
        if (pressed.has(code)) {
            return true;
        }
    }
    return false;
}

export class InputManager {
    private readonly win: Window | null;
    private readonly doc: Document | null;
    private readonly nav: Navigator | null;

    private readonly pressedKeys = new Set<string>();
    private readonly pressedActions = new Set<InputAction>();
    private prevGamepadCamera = false;
    private prevGamepadReset = false;
    private currentState: InputState = { throttle: 0, brake: 0, steer: 0, handbrake: false, source: 'none' };
    private disposed = false;

    constructor(options: InputManagerOptions = {}) {
        const globalWindow = typeof window !== 'undefined' ? window : null;
        const globalDocument = typeof document !== 'undefined' ? document : null;
        const globalNavigator = typeof navigator !== 'undefined' ? navigator : null;
        this.win = options.window !== undefined ? options.window : globalWindow;
        this.doc = options.document !== undefined ? options.document : globalDocument;
        this.nav = options.navigator !== undefined ? options.navigator : globalNavigator;

        this.win?.addEventListener('keydown', this.onKeyDown);
        this.win?.addEventListener('keyup', this.onKeyUp);
        this.win?.addEventListener('blur', this.onWindowBlur);
        this.doc?.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    /** Latest polled input state. */
    get state(): Readonly<InputState> {
        return this.currentState;
    }

    /** Source that produced the latest non-empty input, or 'none'. */
    get source(): InputSource {
        return this.currentState.source;
    }

    /** Polls keyboard latches and the first connected gamepad. */
    poll(): InputState {
        const keys = this.pressedKeys;
        let throttle = anyCodePressed(THROTTLE_CODES, keys) ? 1 : 0;
        let brake = anyCodePressed(BRAKE_CODES, keys) ? 1 : 0;
        let steer = (anyCodePressed(RIGHT_CODES, keys) ? 1 : 0) - (anyCodePressed(LEFT_CODES, keys) ? 1 : 0);
        let handbrake = anyCodePressed(HANDBRAKE_CODES, keys);
        let source: InputSource = keys.size > 0 ? 'keyboard' : 'none';

        const pad = this.getActiveGamepad();
        if (pad) {
            const padSteer = applyDeadzone(pad.axes[GAMEPAD_AXIS_STEER] ?? 0, GAMEPAD_STEER_DEADZONE);
            const padThrottle = gamepadButtonValue(pad, GAMEPAD_BUTTON_THROTTLE);
            const padBrake = gamepadButtonValue(pad, GAMEPAD_BUTTON_BRAKE);
            const padHandbrake = gamepadButtonPressed(pad, GAMEPAD_BUTTON_HANDBRAKE);

            const cameraPressed = gamepadButtonPressed(pad, GAMEPAD_BUTTON_CAMERA);
            if (cameraPressed && !this.prevGamepadCamera) {
                this.pressedActions.add('camera');
            }
            this.prevGamepadCamera = cameraPressed;

            const resetPressed = gamepadButtonPressed(pad, GAMEPAD_BUTTON_RESET);
            if (resetPressed && !this.prevGamepadReset) {
                this.pressedActions.add('reset');
            }
            this.prevGamepadReset = resetPressed;

            if (padSteer !== 0 || padThrottle > 0 || padBrake > 0 || padHandbrake) {
                throttle = padThrottle;
                brake = padBrake;
                steer = padSteer;
                handbrake = padHandbrake;
                source = 'gamepad';
            }
        } else {
            this.prevGamepadCamera = false;
            this.prevGamepadReset = false;
        }

        this.currentState = { throttle, brake, steer, handbrake, source };
        return this.currentState;
    }

    /** Returns true once per latched edge trigger. */
    consumePressed(action: InputAction): boolean {
        if (!this.pressedActions.has(action)) {
            return false;
        }
        this.pressedActions.delete(action);
        return true;
    }

    /** Clears held keys, latched actions and steering (used on reset). */
    clear(): void {
        this.pressedKeys.clear();
        this.pressedActions.clear();
        this.currentState = { throttle: 0, brake: 0, steer: 0, handbrake: false, source: 'none' };
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.win?.removeEventListener('keydown', this.onKeyDown);
        this.win?.removeEventListener('keyup', this.onKeyUp);
        this.win?.removeEventListener('blur', this.onWindowBlur);
        this.doc?.removeEventListener('visibilitychange', this.onVisibilityChange);
        this.clear();
    }

    private getActiveGamepad(): Gamepad | null {
        if (!this.nav || typeof this.nav.getGamepads !== 'function') {
            return null;
        }
        const pads = this.nav.getGamepads();
        if (!pads) {
            return null;
        }
        for (const pad of pads) {
            if (pad && pad.connected) {
                return pad;
            }
        }
        return null;
    }

    private readonly onKeyDown = (event: KeyboardEvent): void => {
        if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }
        if (isTypingTarget(event.target)) {
            return;
        }
        const code = event.code;
        if (!HANDLED_CODES.has(code)) {
            return;
        }
        event.preventDefault();
        this.pressedKeys.add(code);
        const action = ACTION_CODES.get(code);
        if (action && !event.repeat) {
            this.pressedActions.add(action);
        }
    };

    private readonly onKeyUp = (event: KeyboardEvent): void => {
        this.pressedKeys.delete(event.code);
    };

    private readonly onWindowBlur = (): void => {
        this.pressedKeys.clear();
    };

    private readonly onVisibilityChange = (): void => {
        if (this.doc?.hidden) {
            this.pressedKeys.clear();
        }
    };
}
