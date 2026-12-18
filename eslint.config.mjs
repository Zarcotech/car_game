import typescriptConfig from '@playcanvas/eslint-config/typescript';

export default [
    {
        ignores: [
            '.claude',
            '.agents',
            'public/ammo',
            'dist',
            'coverage',
            'test-results',
            'playwright-report',
            'blob-report',
            'tools/gis/osm/cache',
            'tools/gis/osm/venv'
        ]
    },
    ...typescriptConfig
];
