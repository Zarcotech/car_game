/* global self, caches */
const CACHE = 'ameridrive-v1';
const SCOPE = self.registration.scope;
const CORE = [
    './',
    './index.html',
    './ammo/ammo.wasm.js',
    './ammo/ammo.wasm.wasm',
    './data/v1/manifest.json',
    './data/v1/packs/tx/austin-sample/sample-graph.adrg.gz',
    './data/v1/packs/tx/austin/manifest.json',
    './data/v1/packs/tx/austin/corridor.json.gz'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        (async () => {
            const cache = await caches.open(CACHE);
            await cache.addAll(CORE.map((path) => new URL(path, SCOPE).href));
            try {
                const response = await fetch(new URL('./index.html', SCOPE).href);
                const html = await response.clone().text();
                await cache.put(new URL('./index.html', SCOPE).href, response);
                const assetUrls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
                    .map((match) => match[1])
                    .filter((value) => /\.(js|css)$/.test(value))
                    .map((value) => new URL(value, SCOPE).href);
                await Promise.all(assetUrls.map((url) => cache.add(url).catch(() => undefined)));
            } catch {
                // Asset precache is best-effort; runtime caching covers misses.
            }
            await self.skipWaiting();
        })()
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            for (const key of await caches.keys()) {
                if (key !== CACHE) {
                    await caches.delete(key);
                }
            }
            await self.clients.claim();
        })()
    );
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') {
        return;
    }
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) {
        return;
    }
    event.respondWith(
        (async () => {
            const cache = await caches.open(CACHE);
            const cached = await cache.match(request, { ignoreVary: true });
            if (cached) {
                return cached;
            }
            try {
                const response = await fetch(request);
                if (response.ok) {
                    await cache.put(request, response.clone());
                }
                return response;
            } catch (error) {
                if (request.mode === 'navigate') {
                    const fallback = await cache.match(new URL('./index.html', SCOPE).href);
                    if (fallback) {
                        return fallback;
                    }
                }
                throw error;
            }
        })()
    );
});
