import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
    // Relative URLs, so the build runs wherever it's served from: a domain root, a subpath such as
    // GitHub Pages or itch.io, or a Snapchat Web Lens
    base: './',
    build: {
        // A PlayCanvas build is 1-2.5 MB minified (300-600 kB gzipped), nearly all of it engine code the
        // first frame needs, so warn only for chunks well past that rather than at Vite's 500 kB default
        chunkSizeWarningLimit: 3000
    },
    plugins: [
        {
            // Static servers (including sirv inside Vite) add `Content-Encoding: gzip`
            // for *.gz paths, which makes browsers transparently decompress the payload.
            // Our manifest pins and verifies the compressed bytes, so serve them raw.
            name: 'serve-raw-gzip-payloads',
            configureServer(server) {
                server.middlewares.use((req, res, next) => {
                    if (req.url?.split('?')[0].endsWith('.gz')) {
                        res.setHeader('Content-Encoding', 'identity');
                        res.setHeader('Content-Type', 'application/octet-stream');
                    }
                    next();
                });
            },
            configurePreviewServer(server) {
                server.middlewares.use((req, res, next) => {
                    if (req.url?.split('?')[0].endsWith('.gz')) {
                        res.setHeader('Content-Encoding', 'identity');
                        res.setHeader('Content-Type', 'application/octet-stream');
                    }
                    next();
                });
            }
        },
        {
            // Dev only: install the PlayCanvas Inspector before the app starts (press ` to toggle)
            name: 'playcanvas-inspector',
            apply: 'serve',
            config: () => ({ optimizeDeps: { include: ['@playcanvas/inspector'] } }),
            transformIndexHtml: () => [
                { tag: 'script', attrs: { type: 'module', src: '/src/inspector.ts' }, injectTo: 'head-prepend' }
            ]
        }
    ]
});
