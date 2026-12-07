// Vite compiles src/ into dist/, which `make web` copies to
// internal/web/dist for the Go binary to embed. tsc checks the types on
// its own (`npm run typecheck`): Vite only strips them.
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The page's Content-Security-Policy allows scripts from 'self' only,
    // and every browser that runs the rest supports module preload.
    modulePreload: { polyfill: false },
    // Everything served is a file: no data: URIs to allow in the policy.
    assetsInlineLimit: 0,
    sourcemap: false,
    reportCompressedSize: false,
  },
  // `npm run dev` proxies the API to a mash running on this machine.
  server: { proxy: { '/api': 'http://127.0.0.1:8795', '/login': 'http://127.0.0.1:8795' } },
});
