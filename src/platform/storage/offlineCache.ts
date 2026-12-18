/** Registers the production service worker for offline app/data caching. */
export function registerOfflineCache(): void {
    if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        return;
    }
    const register = (): void => {
        navigator.serviceWorker
            .register(new URL('sw.js', document.baseURI).href)
            .catch((error: unknown) => console.warn('[AmeriDrive] Offline cache registration failed:', error));
    };
    if (document.readyState === 'complete') {
        register();
    } else {
        window.addEventListener('load', register, { once: true });
    }
}
