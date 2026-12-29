import { defineConfig } from 'vite';
import { endpoint } from '../src/projects/welearn/local-catalog/policy';

export default defineConfig(({ mode, command }) => {
    const base = process.env.WELEARN_API_SERVER || '';
    const target = endpoint(base);
    if (command !== 'build' || mode !== 'development' || process.env.WELEARN_LOCAL_CATALOG !== '1' || !target)
        throw new Error('Local catalog requires explicit development mode and loopback API');
    const manifest = {
        manifest_version: 3, name: 'Local catalog (development)', version: '0.0.1',
        host_permissions: [new URL(target).protocol + '//' + new URL(target).hostname + '/*'],
        background: { service_worker: 'catalog.js' },
        content_scripts: [{ matches: ['https://welearn.sflep.com/student/*', 'https://welearn.sflep.com/Course/*',
            'https://centercourseware.sflep.com/*'], js: ['catalog.js'], all_frames: true, run_at: 'document_idle' }],
    };
    return {
        publicDir: false, define: { __LOCAL_CATALOG_BASE__: JSON.stringify(base) },
        build: { outDir: 'dist-local/catalog', emptyOutDir: false,
            lib: { entry: 'src/projects/welearn/local-catalog/index.ts', name: 'LocalCatalog', formats: ['iife'], fileName: () => 'catalog.js' } },
        plugins: [{ name: 'local-catalog', generateBundle() {
            this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifest, null, 2) });
        } }],
    };
});
