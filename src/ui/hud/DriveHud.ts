import type { VehicleSnapshot } from '../../gameplay/vehicle/types.ts';

export class DriveHud {
    private readonly speed: HTMLElement;
    private readonly gear: HTMLElement;
    private readonly camera: HTMLElement;
    private readonly inputSource: HTMLElement;
    private readonly throttle: HTMLElement;
    private readonly brake: HTMLElement;
    private readonly resets: HTMLElement;
    private readonly collisions: HTMLElement;
    private readonly status: HTMLElement;
    private readonly runtime: HTMLElement;
    private readonly attribution: HTMLElement;

    constructor(doc: Document = document) {
        const get = (id: string): HTMLElement => {
            const element = doc.getElementById(id);
            if (!element) {
                throw new Error(`Drive HUD element #${id} is missing from index.html`);
            }
            return element;
        };
        this.speed = get('hud-speed');
        this.gear = get('hud-gear');
        this.camera = get('hud-camera');
        this.inputSource = get('hud-input-source');
        this.throttle = get('hud-throttle');
        this.brake = get('hud-brake');
        this.resets = get('hud-resets');
        this.collisions = get('hud-collisions');
        this.status = get('hud-status');
        this.runtime = get('hud-runtime');
        this.attribution = get('hud-attribution');
    }

    setRuntime(text: string, attribution: string): void {
        this.runtime.textContent = text;
        this.attribution.textContent = attribution;
    }

    update(snapshot: VehicleSnapshot): void {
        this.speed.textContent = String(Math.round(Math.abs(snapshot.speedKmh)));
        this.gear.textContent = snapshot.gear;
        this.camera.textContent = snapshot.cameraMode === 'cockpit' ? 'Cockpit' : 'Chase';
        this.inputSource.textContent =
            snapshot.inputSource === 'gamepad' ? 'Gamepad' : snapshot.inputSource === 'keyboard' ? 'Keyboard' : 'None';
        const throttlePercent = Math.round(Math.max(0, Math.min(1, snapshot.throttle)) * 100);
        const brakePercent = Math.round(Math.max(0, Math.min(1, snapshot.brake)) * 100);
        this.throttle.style.width = `${throttlePercent}%`;
        this.brake.style.width = `${brakePercent}%`;
        this.resets.textContent = String(snapshot.resetCount);
        this.collisions.textContent = String(snapshot.collisionCount);
        this.status.textContent = !snapshot.ready
            ? 'Preparing'
            : snapshot.paused
              ? 'Paused'
              : Math.abs(snapshot.speedKmh) > 1
                ? snapshot.gear === 'R'
                    ? 'Reversing'
                    : 'Driving'
                : snapshot.handbrake
                  ? 'Handbrake'
                  : 'Stopped';
    }

    setNearbyPoi(text: string | null): void {
        const element = document.getElementById('hud-poi');
        if (!element) {
            return;
        }
        if (text) {
            element.textContent = text;
            element.hidden = false;
        } else {
            element.textContent = '';
            element.hidden = true;
        }
    }

    setUnavailable(): void {
        this.speed.textContent = '—';
        this.gear.textContent = '—';
        this.status.textContent = 'Vehicle unavailable';
    }
}
