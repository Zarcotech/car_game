import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

interface DiagnosticsView {
    stage: string;
    progressEvents: number;
    lastProgress?: { phase: string; loadedBytes: number; totalBytes: number; fraction: number };
    backend?: { requested: string; selected: string; qualityTier: string; webgpuAvailable: boolean };
    dataset?: { datasetId: string; stats: { nodeCount: number; edgeCount: number; poiCount: number }; sha256: string };
    scene?: { rootName: string; entities: string[]; hasStarterCube: boolean };
    ammoProbe?: {
        available: boolean;
        hasRaycastVehicle: boolean;
        hasScaledTriangleMesh: boolean;
        physicsWorldInstalled: boolean;
        dynamicsWorldReady: boolean;
    } | null;
    error?: string;
}

async function diagnostics(page: Page): Promise<DiagnosticsView | undefined> {
    return page.evaluate(() => window.__AMERIDRIVE__ as unknown as DiagnosticsView | undefined);
}

test('auto backend boots offline sample, reports progress and makes no cross-origin requests', async ({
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
    await page.waitForSelector('html[data-boot-state="ready"]', { timeout: 30000 });

    const backend = await page.locator('html').getAttribute('data-backend');
    expect(['webgl2', 'webgpu']).toContain(backend);
    await expect(page.locator('#boot-overlay')).toHaveClass(/is-hidden/);
    await expect(page.locator('#hud')).toBeVisible();
    await expect(page.locator('.hud-kicker')).toHaveText('AmeriDrive · Application bootstrap');
    await expect(page.locator('.hud-title')).toHaveText('Application ready');
    await expect(page.locator('#hud-dataset')).toContainText('austin-sample v1.0.0');
    await expect(page.locator('#hud-dataset')).toContainText('12 edges');
    await expect(page.locator('#hud-attribution')).toContainText('Synthetic Austin sample');
    await expect(page.locator('#application-canvas')).toBeVisible();

    const view = await diagnostics(page);
    expect(view?.stage).toBe('ready');
    expect(view?.progressEvents).toBeGreaterThan(0);
    expect(view?.lastProgress?.phase).toBe('complete');
    expect(view?.lastProgress?.fraction).toBe(1);
    expect(view?.lastProgress?.loadedBytes).toBe(view?.lastProgress?.totalBytes);
    expect(view?.dataset?.sha256).toHaveLength(64);
    expect(view?.dataset?.stats).toEqual({
        nodeCount: 7,
        edgeCount: 12,
        poiCount: 1,
        shapeCount: 24,
        motorwayEdgeCount: 8
    });
    expect(view?.scene?.rootName).toBe('AmeriDriveStage');
    expect(view?.scene?.hasStarterCube).toBe(false);
    expect(view?.scene?.entities).toEqual(
        expect.arrayContaining(['MainCamera', 'SunLight', 'StageGround', 'StageEdgeLeft', 'StageEdgeRight'])
    );
    expect(view?.scene?.entities).not.toContain('cube');
    expect(view?.ammoProbe).toBeNull();
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test('forced WebGL 2 override selects WebGL 2', async ({ page }) => {
    await page.goto('/?backend=webgl2&quality=low');
    await page.waitForSelector('html[data-boot-state="ready"]', { timeout: 30000 });
    await expect(page.locator('html')).toHaveAttribute('data-backend', 'webgl2');
    await expect(page.locator('html')).toHaveAttribute('data-quality', 'low');
    const view = await diagnostics(page);
    expect(view?.backend?.requested).toBe('webgl2');
    expect(view?.backend?.selected).toBe('webgl2');
    expect(view?.backend?.qualityTier).toBe('low');
    await expect(page.locator('#hud-backend')).toHaveText('WebGL 2');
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
    await page.waitForSelector('html[data-boot-state="ready"]', { timeout: 45000 });
    const view = await diagnostics(page);
    expect(view?.ammoProbe).not.toBeNull();
    expect(view?.ammoProbe?.available).toBe(true);
    expect(view?.ammoProbe?.hasRaycastVehicle).toBe(true);
    expect(view?.ammoProbe?.hasScaledTriangleMesh).toBe(true);
    expect(view?.ammoProbe?.physicsWorldInstalled).toBe(true);
    expect(view?.ammoProbe?.dynamicsWorldReady).toBe(true);
    await expect(page.locator('#hud-backend')).toHaveText('WebGL 2');
});
