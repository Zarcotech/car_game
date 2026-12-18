import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

interface VehicleView {
    ready: boolean;
    paused?: boolean;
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
    paused?: boolean;
    nearbyPoi?: { id: number; name: string; category: string; distanceM: number } | null;
    map?: { lat: number; lon: number; startLat: number; startLon: number; restoredFromCookie: boolean };
    world?: {
        mode: 'austin' | 'track';
        originRevision: number;
        originX: number;
        originZ: number;
        logicalPosition: [number, number];
        chunks?: {
            chunksLoaded: number;
            chunksTotal: number;
            pending: number;
            activeChunkKeys: string[];
            lastPlayerChunk: string;
        };
    };
    nav?: {
        status: string;
        destinationTitle: string | null;
        totalDistanceM: number;
        remainingDistanceM: number;
        remainingDurationS: number;
        routeOptions: number;
        selectedAlternative: number;
        routeRevision: number;
        currentInstruction: { instruction: string; distanceM: number; maneuver: string } | null;
        upcomingExit: { ref: string; distanceM: number } | null;
        offRoute: boolean;
        arrived: boolean;
        message: string | null;
    };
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
            return (
                diag?.simulation?.vehicleReady === true &&
                diag?.vehicle?.ready === true &&
                (diag.vehicle.wheelContactCount ?? 0) > 0
            );
        },
        undefined,
        { timeout: 15000 }
    );
    await page.waitForTimeout(300);
    const view = await diagnostics(page);
    if (!view) {
        throw new Error('Diagnostics are unavailable after boot');
    }
    return view;
}

async function decodeLocationCookie(page: Page): Promise<Record<string, string> | null> {
    const cookies = await page.context().cookies();
    const entry = cookies.find((cookie) => cookie.name === 'ameridrive_location');
    if (!entry) {
        return null;
    }
    const parsed: Record<string, string> = {};
    for (const part of decodeURIComponent(entry.value).split('&')) {
        const [key, value] = part.split('=');
        if (key && value !== undefined) {
            parsed[key] = value;
        }
    }
    return parsed;
}

async function minimapInkPixels(page: Page): Promise<number> {
    return page.evaluate(() => {
        const canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement | null;
        if (!canvas) {
            return 0;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return 0;
        }
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let distinct = 0;
        let last = -1;
        for (let i = 0; i < data.length; i += 4 * 97) {
            const value = data[i] + data[i + 1] + data[i + 2];
            if (value !== last) {
                distinct++;
                last = value;
            }
        }
        return distinct;
    });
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

    await page.goto('/?world=track');
    const view = await waitForReady(page);

    const backend = await page.locator('html').getAttribute('data-backend');
    expect(['webgl2', 'webgpu']).toContain(backend);
    await expect(page.locator('#boot-overlay')).toHaveClass(/is-hidden/);
    await expect(page.locator('#hud')).toBeVisible();
    await expect(page.locator('#application-canvas')).toBeVisible();
    await expect(page.locator('#hud-runtime')).toContainText('austin-sample v1.0.0');
    await expect(page.locator('#hud-attribution')).toContainText('Synthetic Austin sample');
    await expect(page.locator('#hud-gear')).toHaveText(/[DRN]/);
    await expect(page.locator('#minimap-panel')).toBeVisible();
    await expect(page.locator('#minimap-canvas')).toBeVisible();
    await expect(page.locator('#minimap-coords')).toContainText('°N');
    await expect(page.locator('#minimap-coords')).toContainText('°W');
    expect(await minimapInkPixels(page)).toBeGreaterThan(20);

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
    expect(view.scene?.entities.some((name) => /cone|obstacleramp|tyrestack|tyre[0-9]/i.test(name))).toBe(false);
    expect(view.ammoProbe).not.toBeNull();
    expect(view.ammoProbe?.available).toBe(true);
    expect(view.ammoProbe?.physicsWorldInstalled).toBe(true);
    expect(view.ammoProbe?.dynamicsWorldReady).toBe(true);
    expect(view.simulation?.fixedTimeStep).toBeCloseTo(1 / 60, 6);
    expect(view.simulation?.maxSubSteps).toBe(10);
    expect(view.simulation?.vehicleReady).toBe(true);
    expect(view.vehicle?.ready).toBe(true);
    expect(view.vehicle?.wheelContactCount).toBeGreaterThan(0);
    expect(view.map?.restoredFromCookie).toBe(false);
    expect(view.map?.lat).toBeGreaterThan(30.26);
    expect(view.map?.lat).toBeLessThan(30.28);
    expect(view.map?.lon).toBeGreaterThan(-97.76);
    expect(view.map?.lon).toBeLessThan(-97.72);
    expect(view.map?.startLat).toBeCloseTo(view.map?.lat ?? 0, 4);
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test('forced WebGL 2 + low quality override selects WebGL 2 and reports runtime info', async ({ page }) => {
    await page.goto('/?world=track&backend=webgl2&quality=low');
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
    await page.goto('/?world=track&backend=webgl2&probe=ammo');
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
    test.setTimeout(100000);
    await page.goto('/?world=track');
    await waitForReady(page);
    const start = await vehicle(page);

    await page.keyboard.down('KeyW');
    await page.waitForFunction(
        () => ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.speedKmh ?? 0) > 30,
        undefined,
        { timeout: 30000 }
    );
    const moving = await vehicle(page);
    expect(moving.gear).toBe('D');
    expect(moving.position[2]).toBeGreaterThan(start.position[2] + 5);
    await expect(page.locator('#hud-speed')).not.toHaveText('0');
    await expect(page.locator('#hud-status')).toHaveText('Driving');

    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyS');
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            return diag?.vehicle?.gear === 'R' && (diag.vehicle.forwardSpeedMs ?? 0) < -0.5;
        },
        undefined,
        { timeout: 30000 }
    );
    const reversing = await vehicle(page);
    expect(reversing.gear).toBe('R');
    expect(reversing.forwardSpeedMs).toBeLessThan(-0.5);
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
    test.setTimeout(90000);
    await page.goto('/?world=track');
    await waitForReady(page);

    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyD');
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            const vehicle = diag?.vehicle;
            return Boolean(vehicle && vehicle.position[0] < -1.3 && vehicle.headingDeg < -6);
        },
        undefined,
        { timeout: 30000 }
    );
    const turned = await vehicle(page);
    expect(turned.position[0]).toBeLessThan(-1);
    expect(turned.headingDeg).toBeLessThan(-5);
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
    test.setTimeout(100000);
    await page.goto('/?world=track');
    await waitForReady(page);
    expect((await vehicle(page)).collisionCount).toBe(0);

    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyD');
    await page.waitForFunction(
        () =>
            ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.collisionCount ?? 0) >
            0,
        undefined,
        { timeout: 40000 }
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
    await page.goto('/?world=track');
    await waitForReady(page);

    await page.evaluate(() => {
        const pad = (window as unknown as { __mockGamepad: MockGamepad }).__mockGamepad;
        pad.buttons[7].pressed = true;
        pad.buttons[7].value = 1;
    });
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            return diag?.vehicle?.inputSource === 'gamepad' && (diag.vehicle.speedKmh ?? 0) > 10;
        },
        undefined,
        { timeout: 25000 }
    );
    const driven = await vehicle(page);
    expect(driven.inputSource).toBe('gamepad');
    expect(driven.throttle).toBeGreaterThan(0.5);
    expect(driven.speedKmh).toBeGreaterThan(10);
    await expect(page.locator('#hud-input-source')).toHaveText('Gamepad');
});

test('shows Austin minimap and restores last location from cookie on reload', async ({ page }) => {
    test.setTimeout(90000);
    await page.goto('/?world=track');
    await waitForReady(page);
    const start = await vehicle(page);
    const startCoords = (await page.locator('#minimap-coords').textContent()) ?? '';
    expect(startCoords).toMatch(/^30\.26\d+°N, 97\.74\d+°W$/);
    expect(start.position[2]).toBeCloseTo(-230, 0);

    await page.keyboard.down('KeyW');
    await page.waitForFunction(
        () => ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.speedKmh ?? 0) > 25,
        undefined,
        { timeout: 30000 }
    );
    await page.waitForFunction(
        () =>
            ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.position?.[2] ??
                -230) > -228,
        undefined,
        { timeout: 30000 }
    );
    await page.keyboard.up('KeyW');
    await page.waitForFunction(() => document.cookie.includes('ameridrive_location='), undefined, { timeout: 5000 });
    await page.waitForTimeout(650);

    const moved = await vehicle(page);
    expect(moved.position[2]).toBeGreaterThan(-228);
    const movedCoords = (await page.locator('#minimap-coords').textContent()) ?? '';
    expect(movedCoords).not.toBe(startCoords);
    const cookie = await decodeLocationCookie(page);
    expect(cookie?.v).toBe('1');
    expect(Number(cookie?.z)).toBeGreaterThan(-228);
    const savedZ = Number(cookie?.z);

    await page.reload();
    const restoredView = await waitForReady(page);
    const restored = await vehicle(page);
    expect(restoredView.map?.restoredFromCookie).toBe(true);
    expect(restored.resetCount).toBe(0);
    expect(restored.position[2]).toBeGreaterThan(-228);
    expect(Math.abs(restored.position[2] - savedZ)).toBeLessThan(25);
    expect(Math.abs(restored.speedKmh)).toBeLessThan(8);
    await expect(page.locator('#minimap-panel')).toBeVisible();
    const restoredCoords = (await page.locator('#minimap-coords').textContent()) ?? '';
    expect(restoredCoords).not.toBe(startCoords);

    await page.keyboard.press('KeyR');
    await page.waitForFunction(
        () =>
            ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.vehicle?.resetCount ?? 0) > 0,
        undefined,
        { timeout: 5000 }
    );
    await page.waitForTimeout(900);
    const reset = await vehicle(page);
    expect(reset.position[2]).toBeCloseTo(-230, 0);
    const resetCookie = await decodeLocationCookie(page);
    expect(Number(resetCookie?.z)).toBeGreaterThan(-236);
    expect(Number(resetCookie?.z)).toBeLessThan(-224);
});

test('default world boots the Austin I-35 corridor with streaming, vehicle and minimap', async ({ page, baseURL }) => {
    test.setTimeout(90000);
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
            // ignore
        }
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await page.goto('/');
    const view = await waitForReady(page);
    await expect(page.locator('html')).toHaveAttribute('data-world', 'austin');
    expect(view.scene?.rootName).toBe('AmeriDriveAustin');
    expect(view.scene?.entities).toEqual(
        expect.arrayContaining([
            'AustinDrawRoot',
            'VehicleChassis',
            'MainCamera',
            'wheel-fl',
            'wheel-fr',
            'wheel-rl',
            'wheel-rr'
        ])
    );
    expect(view.scene?.hasStarterCube).toBe(false);
    expect(view.ammoProbe?.physicsWorldInstalled).toBe(true);
    expect(view.vehicle?.ready).toBe(true);
    expect(view.vehicle?.wheelContactCount).toBeGreaterThan(0);
    expect(view.world?.mode).toBe('austin');
    expect(view.world?.chunks?.chunksTotal).toBe(12);
    expect(view.world?.chunks?.chunksLoaded).toBeGreaterThan(0);
    expect(view.world?.originRevision).toBeGreaterThanOrEqual(1);
    expect(view.map?.lat).toBeGreaterThan(30.48);
    expect(view.map?.lat).toBeLessThan(30.53);
    expect(view.map?.lon).toBeGreaterThan(-97.72);
    expect(view.map?.lon).toBeLessThan(-97.64);
    await expect(page.locator('#hud-runtime')).toContainText('austin-corridor');
    await expect(page.locator('#minimap-panel')).toBeVisible();
    await expect(page.locator('#minimap-coords')).toContainText('°N');
    expect(await minimapInkPixels(page)).toBeGreaterThan(20);

    // Drive briefly on I-35 southbound.
    const startVehicle = await vehicle(page);
    const startLogical = view.world?.logicalPosition ?? [0, 0];
    await page.keyboard.down('KeyW');
    await page.waitForFunction(
        (startZ) => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            return (diag?.vehicle?.speedKmh ?? 0) > 8 && (diag?.world?.logicalPosition?.[1] ?? startZ) > startZ + 2;
        },
        startLogical[1],
        { timeout: 25000 }
    );
    await page.keyboard.up('KeyW');
    const moved = await vehicle(page);
    const movedLogical = (await diagnostics(page))?.world?.logicalPosition ?? [0, 0];
    expect(moved.speedKmh).toBeGreaterThan(5);
    expect(movedLogical[1]).toBeGreaterThan((startLogical[1] as number) + 2);
    expect(startVehicle.ready).toBe(true);
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test('Austin map overlay searches destinations, plans routes with alternatives and shows guidance', async ({
    page
}) => {
    test.setTimeout(90000);
    await page.goto('/');
    await waitForReady(page);
    await page.keyboard.press('KeyM');
    await expect(page.locator('#map-overlay')).toBeVisible();
    await page.locator('#map-search-input').fill('Buc-ee');
    await expect(page.locator('.map-result').first()).toBeVisible({ timeout: 5000 });
    await expect(page.locator('.map-result').first()).toContainText("Buc-ee's");
    await page.locator('.map-result').first().click();
    await page.waitForFunction(
        () => {
            const nav = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.nav;
            return nav?.status === 'navigating' && nav.totalDistanceM > 40000;
        },
        undefined,
        { timeout: 10000 }
    );
    const view = await diagnostics(page);
    expect(view?.nav?.destinationTitle).toContain("Buc-ee's");
    expect(view?.nav?.totalDistanceM).toBeGreaterThan(40000);
    expect(view?.nav?.totalDistanceM).toBeLessThan(60000);
    expect(view?.nav?.routeOptions).toBeGreaterThanOrEqual(2);
    expect(view?.nav?.currentInstruction?.instruction.length ?? 0).toBeGreaterThan(5);
    expect(view?.nav?.routeRevision).toBeGreaterThanOrEqual(1);
    await expect(page.locator('#map-route-options .map-route-option').first()).toBeVisible();
    // Select the first alternative route.
    const altCount = await page.locator('#map-route-options .map-route-option').count();
    expect(altCount).toBeGreaterThanOrEqual(2);
    await page.locator('#map-route-options .map-route-option').nth(1).click();
    await page.waitForFunction(
        () =>
            ((window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.nav?.selectedAlternative ??
                0) === 1,
        undefined,
        { timeout: 5000 }
    );
    const routed = await diagnostics(page);
    expect(routed?.nav?.selectedAlternative).toBe(1);
    // Map canvas has rendered content.
    const ink = await page.evaluate(() => {
        const canvas = document.getElementById('map-canvas') as HTMLCanvasElement | null;
        if (!canvas) return 0;
        const ctx = canvas.getContext('2d');
        if (!ctx) return 0;
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let nonBg = 0;
        for (let i = 0; i < data.length; i += 4 * 503) {
            if (data[i] + data[i + 1] + data[i + 2] > 90) nonBg++;
        }
        return nonBg;
    });
    expect(ink).toBeGreaterThan(50);
    await page.keyboard.press('Escape');
    await expect(page.locator('#map-overlay')).toBeHidden();
    await expect(page.locator('#nav-banner')).toBeVisible();
    await expect(page.locator('#nav-destination')).toContainText("Buc-ee's");
    await expect(page.locator('#nav-instruction-text')).not.toBeEmpty();
    await expect(page.locator('#nav-trip')).toContainText('km');
});

test('Austin cookie location restores Buda position, streams far chunks and rebases the floating origin', async ({
    context,
    page,
    baseURL
}) => {
    test.setTimeout(90000);
    const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
    const encoded = encodeURIComponent('v=1&x=-8061.000&y=0.950&z=20390.000&h=-26.00');
    await context.addCookies([{ name: 'ameridrive_location', value: encoded, url: origin }]);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    const view = await waitForReady(page);
    expect(view.map?.restoredFromCookie).toBe(true);
    expect(view.world?.originRevision).toBeGreaterThanOrEqual(1);
    const logical = view.world?.logicalPosition ?? [0, 0];
    expect(Math.abs(logical[0] - -8061)).toBeLessThan(25);
    expect(Math.abs(logical[1] - 20390)).toBeLessThan(25);
    const local = view.vehicle?.position ?? [999, 999, 999];
    expect(Math.hypot(local[0], local[2])).toBeLessThan(50);
    const active = view.world?.chunks?.activeChunkKeys ?? [];
    expect(active.length).toBeGreaterThan(0);
    expect(active.some((key) => /austin-z(09|10|11)/.test(key))).toBe(true);
    expect(view.map?.lat).toBeGreaterThan(30.06);
    expect(view.map?.lat).toBeLessThan(30.11);
    expect(view.map?.lon).toBeGreaterThan(-97.86);
    expect(view.map?.lon).toBeLessThan(-97.79);
    await expect(page.locator('#minimap-coords')).toContainText('30.08');
    expect(errors).toEqual([]);

    await page.reload();
    const restored = await waitForReady(page);
    expect(restored.map?.restoredFromCookie).toBe(true);
    const logical2 = restored.world?.logicalPosition ?? [0, 0];
    expect(Math.abs(logical2[0] - -8061)).toBeLessThan(30);
    expect(Math.abs(logical2[1] - 20390)).toBeLessThan(30);
});

test('pauses with P and while the Austin map overlay is open, then resumes', async ({ page }) => {
    test.setTimeout(90000);
    await page.goto('/');
    await waitForReady(page);
    await page.keyboard.press('KeyP');
    await page.waitForFunction(
        () => (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.paused === true,
        undefined,
        { timeout: 5000 }
    );
    await expect(page.locator('#hud-status')).toHaveText('Paused');
    const pausedSnapshot = await vehicle(page);
    expect(pausedSnapshot.paused).toBe(true);
    await page.keyboard.press('KeyP');
    await page.waitForFunction(
        () => (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.paused === false,
        undefined,
        { timeout: 5000 }
    );
    // Opening the map pauses; closing resumes.
    await page.keyboard.press('KeyM');
    await expect(page.locator('#map-overlay')).toBeVisible();
    await page.waitForFunction(
        () => (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.paused === true,
        undefined,
        { timeout: 5000 }
    );
    await page.keyboard.press('Escape');
    await expect(page.locator('#map-overlay')).toBeHidden();
    await page.waitForFunction(
        () => (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.paused === false,
        undefined,
        { timeout: 5000 }
    );
});

test("routes to Buc-ee's Buda, exits onto the frontage, reaches the fuel POI lot and completes navigation", async ({
    context,
    page,
    baseURL
}) => {
    test.setTimeout(120000);
    const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
    const encoded = encodeURIComponent('v=1&x=-5263.700&y=0.950&z=15540.000&h=152.80');
    await context.addCookies([{ name: 'ameridrive_location', value: encoded, url: origin }]);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await waitForReady(page);
    await page.keyboard.press('KeyM');
    await expect(page.locator('#map-overlay')).toBeVisible();
    await page.locator('#map-quick button', { hasText: "Buc-ee's Buda" }).click();
    await page.waitForFunction(
        () => {
            const nav = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__?.nav;
            return nav?.status === 'navigating' && nav.destinationTitle?.includes("Buc-ee's") === true;
        },
        undefined,
        { timeout: 10000 }
    );
    const routed = await diagnostics(page);
    expect(routed?.nav?.totalDistanceM).toBeGreaterThan(40);
    expect(routed?.nav?.totalDistanceM).toBeLessThan(500);
    await page.keyboard.press('Escape');
    await expect(page.locator('#map-overlay')).toBeHidden();
    await expect(page.locator('#nav-banner')).toBeVisible();
    await page.keyboard.down('KeyW');
    await page.waitForFunction(
        () => {
            const diag = (window as unknown as { __AMERIDRIVE__?: DiagnosticsView }).__AMERIDRIVE__;
            return diag?.nav?.status === 'arrived';
        },
        undefined,
        { timeout: 70000 }
    );
    await page.keyboard.up('KeyW');
    const arrived = await diagnostics(page);
    expect(arrived?.nav?.arrived).toBe(true);
    expect(arrived?.nav?.remainingDistanceM).toBe(0);
    expect(arrived?.nearbyPoi?.name).toBe("Buc-ee's Buda");
    await expect(page.locator('#hud-poi')).toBeVisible();
    await expect(page.locator('#hud-poi')).toContainText("Buc-ee's Buda");
    await expect(page.locator('#nav-banner')).toContainText('Arrived');
    expect(errors).toEqual([]);
});

test('reloads the Austin application and data offline after the first service-worker cache', async ({
    context,
    page
}) => {
    test.setTimeout(120000);
    await page.goto('/');
    await waitForReady(page);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
            await new Promise<void>((resolve) => {
                navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
            });
        }
    });
    await context.setOffline(true);
    try {
        await page.reload();
        const view = await waitForReady(page);
        expect(view.stage).toBe('ready');
        expect(view.world?.mode).toBe('austin');
        expect(view.world?.chunks?.chunksLoaded).toBeGreaterThan(0);
        expect(view.vehicle?.ready).toBe(true);
    } finally {
        await context.setOffline(false);
    }
});
