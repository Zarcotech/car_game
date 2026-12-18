import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

interface VehicleView {
    ready: boolean;
    speedKmh: number;
    forwardSpeedMs: number;
    gear: 'D' | 'R' | 'N';
    cameraMode: 'chase' | 'cockpit';
    position: [number, number, number];
    headingDeg: number;
    resetCount: number;
    collisionCount: number;
    inputSource: 'keyboard' | 'gamepad' | 'none';
    throttle: number;
    wheelContactCount: number;
}

interface DiagnosticsView {
    stage: string;
    progressEvents: number;
    lastProgress?: { phase: string; loadedBytes: number; totalBytes: number; fraction: number };
    backend?: { requested: string; selected: string; qualityTier: string; webgpuAvailable: boolean };
    dataset?: { datasetId: string; stats: { nodeCount: number; edgeCount: number; poiCount: number }; sha256: string };
    scene?: { rootName: string; entities: string[]; hasStarterCube: boolean };
    simulation?: { fixedTimeStep: number; maxSubSteps: number; vehicleReady: boolean };
    vehicle?: VehicleView;
    ammoProbe?: {
        available: boolean;
        hasRaycastVehicle: boolean;
        hasScaledTriangleMesh: boolean;
        physicsWorldInstalled: boolean;
        dynamicsWorldReady: boolean;
    } | null;
    error?: string;
}

interface MockGamepad {
    axes: number[];
    buttons: { pressed: boolean; touched: boolean; value: number }[];
}

async function diagnostics(page: Page): Promise<DiagnosticsView | undefined> {
    return page.evaluate(() => (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__);
}

async function vehicle(page: Page): Promise<VehicleView> {
    const view = await diagnostics(page);
    if (!view?.vehicle) {
        throw new Error('Vehicle diagnostics are unavailable');
    }
    return view.vehicle;
}

async function waitForReady(page: Page): Promise<DiagnosticsView> {
    await page.waitForSelector('html[data-boot-state="ready"]', { timeout: 45000 });
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            return diag?.simulation?.vehicleReady === true && diag?.vehicle?.ready === true;
        },
        undefined,
        { timeout: 15000 }
    );
    await page.waitForTimeout(600);
    const view = await diagnostics(page);
    if (!view) {
        throw new Error('Diagnostics are unavailable after boot');
    }
    return view;
}

test('auto backend boots the M1 test track with vehicle, offline sample and no cross-origin requests', async ({
    page,
    baseURL
}) => {
    const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
    const externalRequests: string[] = [];
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('request', (request) => {
        try {
            const url = new URL(request.url());
            if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== origin) {
                externalRequests.push(request.url());
            }
        } catch {
            // ignore non-URL requests
        }
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error') {
            consoleErrors.push(message.text());
        }
    });

    await page.goto('/');
    const view = await waitForReady(page);

    const backend = await page.locator('html').getAttribute('data-backend');
    expect(['webgl2', 'webgpu']).toContain(backend);
    await expect(page.locator('#boot-overlay')).toHaveClass(/is-hidden/);
    await expect(page.locator('#hud')).toBeVisible();
    await expect(page.locator('#application-canvas')).toBeVisible();
    await expect(page.locator('#hud-runtime')).toContainText('austin-sample v1.0.0');
    await expect(page.locator('#hud-attribution')).toContainText('Synthetic Austin sample');
    await expect(page.locator('#hud-gear')).toHaveText(/[DRN]/);

    expect(view.stage).toBe('ready');
    expect(view.progressEvents).toBeGreaterThan(0);
    expect(view.lastProgress?.phase).toBe('complete');
    expect(view.lastProgress?.fraction).toBe(1);
    expect(view.lastProgress?.loadedBytes).toBe(view.lastProgress?.totalBytes);
    expect(view.dataset?.sha256).toHaveLength(64);
    expect(view.dataset?.stats).toEqual({
        nodeCount: 7,
        edgeCount: 12,
        poiCount: 1,
        shapeCount: 24,
        motorwayEdgeCount: 8
    });
    expect(view.scene?.rootName).toBe('AmeriDriveTestTrack');
    expect(view.scene?.hasStarterCube).toBe(false);
    expect(view.scene?.entities).toEqual(
        expect.arrayContaining(['VehicleChassis', 'MainCamera', 'wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'])
    );
    expect(view.scene?.entities).not.toContain('cube');
    expect(view.ammoProbe).not.toBeNull();
    expect(view.ammoProbe?.available).toBe(true);
    expect(view.ammoProbe?.physicsWorldInstalled).toBe(true);
    expect(view.ammoProbe?.dynamicsWorldReady).toBe(true);
    expect(view.simulation?.fixedTimeStep).toBeCloseTo(1 / 60, 6);
    expect(view.simulation?.maxSubSteps).toBe(10);
    expect(view.simulation?.vehicleReady).toBe(true);
    expect(view.vehicle?.ready).toBe(true);
    expect(view.vehicle?.wheelContactCount).toBeGreaterThan(0);
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test('forced WebGL 2 + low quality override selects WebGL 2 and reports runtime info', async ({ page }) => {
    await page.goto('/?backend=webgl2&quality=low');
    const view = await waitForReady(page);
    await expect(page.locator('html')).toHaveAttribute('data-backend', 'webgl2');
    await expect(page.locator('html')).toHaveAttribute('data-quality', 'low');
    expect(view.backend?.requested).toBe('webgl2');
    expect(view.backend?.selected).toBe('webgl2');
    expect(view.backend?.qualityTier).toBe('low');
    await expect(page.locator('#hud-runtime')).toContainText('WebGL 2');
    await expect(page.locator('#hud-runtime')).toContainText('low quality');
});

test('invalid backend override shows failure UI with retry action', async ({ page }) => {
    await page.goto('/?backend=bogus');
    await page.waitForSelector('html[data-boot-state="error"]', { timeout: 30000 });
    await expect(page.locator('#boot-overlay')).toHaveClass(/is-error/);
    await expect(page.locator('#boot-error')).toBeVisible();
    await expect(page.locator('#boot-error-message')).toContainText('Invalid backend override');
    await expect(page.locator('#boot-retry')).toBeVisible();
    await expect(page.locator('#hud')).toBeHidden();
    const view = await diagnostics(page);
    expect(view?.stage).toBe('error');
    expect(view?.error).toContain('Invalid backend override');
});

test('forced WebGPU either runs on WebGPU or fails with a clear WebGPU error', async ({ page }) => {
    await page.goto('/?backend=webgpu');
    await page.waitForFunction(
        () => ['ready', 'error'].includes(document.documentElement.dataset.bootState ?? ''),
        undefined,
        { timeout: 30000 }
    );
    const state = await page.locator('html').getAttribute('data-boot-state');
    if (state === 'ready') {
        await expect(page.locator('html')).toHaveAttribute('data-backend', 'webgpu');
        const view = await diagnostics(page);
        expect(view?.backend?.selected).toBe('webgpu');
    } else {
        await expect(page.locator('#boot-error-message')).toContainText(/WebGPU|graphics device/i);
        await expect(page.locator('#boot-retry')).toBeVisible();
    }
});

test('Ammo probe loads self-hosted WASM and installs the PlayCanvas Ammo physics world', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/?backend=webgl2&probe=ammo');
    const view = await waitForReady(page);
    expect(view.ammoProbe).not.toBeNull();
    expect(view.ammoProbe?.available).toBe(true);
    expect(view.ammoProbe?.hasRaycastVehicle).toBe(true);
    expect(view.ammoProbe?.hasScaledTriangleMesh).toBe(true);
    expect(view.ammoProbe?.physicsWorldInstalled).toBe(true);
    expect(view.ammoProbe?.dynamicsWorldReady).toBe(true);
    expect(view.vehicle?.ready).toBe(true);
    await expect(page.locator('#hud-runtime')).toContainText('WebGL 2');
});

test('drives forward, brakes into reverse, updates HUD and resets with R', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/');
    await waitForReady(page);
    const start = await vehicle(page);

    await page.keyboard.down('KeyW');
    await page.waitForFunction(
        () => ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.speedKmh ?? 0) > 55,
        undefined,
        { timeout: 15000 }
    );
    const moving = await vehicle(page);
    expect(moving.gear).toBe('D');
    expect(moving.position[2]).toBeGreaterThan(start.position[2] + 10);
    await expect(page.locator('#hud-speed')).not.toHaveText('0');
    await expect(page.locator('#hud-status')).toHaveText('Driving');

    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyS');
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            return diag?.vehicle?.gear === 'R' && (diag.vehicle.forwardSpeedMs ?? 0) < -2;
        },
        undefined,
        { timeout: 15000 }
    );
    const reversing = await vehicle(page);
    expect(reversing.gear).toBe('R');
    expect(reversing.forwardSpeedMs).toBeLessThan(-2);
    await page.keyboard.up('KeyS');

    const resetsBefore = reversing.resetCount;
    await page.keyboard.press('KeyR');
    await page.waitForFunction(
        (before) =>
            ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.resetCount ?? 0) >
            before,
        resetsBefore,
        { timeout: 5000 }
    );
    await page.waitForTimeout(300);
    const reset = await vehicle(page);
    expect(reset.resetCount).toBe(resetsBefore + 1);
    expect(Math.abs(reset.speedKmh)).toBeLessThan(8);
    expect(Math.abs(reset.position[0] - start.position[0])).toBeLessThan(1.5);
    expect(Math.abs(reset.position[2] - start.position[2])).toBeLessThan(2);
    await expect(page.locator('#hud-resets')).toHaveText(String(reset.resetCount));
});

test('steers with keyboard and toggles chase/cockpit camera with C', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/');
    await waitForReady(page);

    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyD');
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            const vehicle = diag?.vehicle;
            return Boolean(vehicle && vehicle.position[0] < -2 && vehicle.headingDeg < -8);
        },
        undefined,
        { timeout: 12000 }
    );
    const turned = await vehicle(page);
    expect(turned.position[0]).toBeLessThan(-2);
    expect(turned.headingDeg).toBeLessThan(-8);
    expect(turned.headingDeg).toBeGreaterThan(-170);
    await page.keyboard.up('KeyW');
    await page.keyboard.up('KeyD');

    expect(turned.cameraMode).toBe('chase');
    await page.keyboard.press('KeyC');
    await page.waitForFunction(
        () =>
            (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.cameraMode ===
            'cockpit',
        undefined,
        { timeout: 3000 }
    );
    await expect(page.locator('#hud-camera')).toHaveText('Cockpit');
    await page.keyboard.press('KeyC');
    await page.waitForFunction(
        () =>
            (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.cameraMode === 'chase',
        undefined,
        { timeout: 3000 }
    );
    await expect(page.locator('#hud-camera')).toHaveText('Chase');
});

test('collides with the side barrier and reports collision count', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/');
    await waitForReady(page);
    expect((await vehicle(page)).collisionCount).toBe(0);

    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyD');
    await page.waitForFunction(
        () =>
            ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.collisionCount ?? 0) >
            0,
        undefined,
        { timeout: 15000 }
    );
    await page.keyboard.up('KeyW');
    await page.keyboard.up('KeyD');
    const crashed = await vehicle(page);
    expect(crashed.collisionCount).toBeGreaterThan(0);
    await expect(page.locator('#hud-collisions')).toHaveText(String(crashed.collisionCount));
});

test('accepts gamepad throttle input via standard mapping', async ({ page }) => {
    test.setTimeout(60000);
    await page.addInitScript(() => {
        const pad = {
            index: 0,
            id: 'AmeriDrive Mock Pad',
            connected: true,
            mapping: 'standard',
            timestamp: 0,
            axes: [0, 0, 0, 0],
            buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }))
        };
        Object.defineProperty(navigator, 'getGamepads', { value: () => [pad], configurable: true });
        (window as unknown as { __mockGamepad: typeof pad }).__mockGamepad = pad;
    });
    await page.goto('/');
    await waitForReady(page);

    await page.evaluate(() => {
        const pad = (window as unknown as { __mockGamepad: MockGamepad }).__mockGamepad;
        pad.buttons[7].pressed = true;
        pad.buttons[7].value = 1;
    });
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            return diag?.vehicle?.inputSource === 'gamepad' && (diag.vehicle.speedKmh ?? 0) > 15;
        },
        undefined,
        { timeout: 10000 }
    );
    const driven = await vehicle(page);
    expect(driven.inputSource).toBe('gamepad');
    expect(driven.throttle).toBeGreaterThan(0.5);
    expect(driven.speedKmh).toBeGreaterThan(15);
    await expect(page.locator('#hud-input-source')).toHaveText('Gamepad');
});
