import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// The engine was written for Node. In the browser we swap node:fs for an
// in-memory file system, so the *real* engine runs client-side: no server,
// no API, deployable as static files.
export default defineConfig({
  base: './',
  resolve: {
    alias: {
      'node:fs': fileURLToPath(new URL('./src/virtual-fs.mjs', import.meta.url)),
    },
  },
  define: {
    'process.env': '{}',
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
});
