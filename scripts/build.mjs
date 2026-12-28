import { build } from 'esbuild'; import { build as vite } from 'vite'; import react from '@vitejs/plugin-react'; import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
const common = { bundle: true, platform: 'node', target: 'node24', format: 'cjs', external: ['electron'], logLevel: 'warning' };
await build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.cjs' });
await build({ ...common, entryPoints: { index: 'src/preload/index.ts', overlay: 'src/preload/overlay.ts' }, outdir: 'dist/preload', outExtension: { '.js': '.cjs' } });
fs.copyFileSync('build/icon.png', 'dist/main/icon.png');
await vite({ root: 'src/renderer', configFile: false, base: '/', logLevel: 'warn', plugins: [react()], build: { outDir: '../../dist/renderer', emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 2000, modulePreload: { polyfill: false }, rollupOptions: { input: { index: 'src/renderer/index.html', overlay: 'src/renderer/overlay.html' } } } });
console.log('Build finished.');
