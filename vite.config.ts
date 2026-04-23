import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    assetsInlineLimit: 0,
  },
  server: {
    headers: {
      // Required for SharedArrayBuffer / WASM streaming
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    proxy: {
      '/dfxapi-cn': {
        target: 'https://api.deepaffex.cn',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/dfxapi-cn/, ''),
      },
      '/dfxapi-int': {
        target: 'https://api.deepaffex.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/dfxapi-int/, ''),
      },
    },
  },
  // Expose dfx.wasm from the public folder as a static file
  publicDir: 'public',
});
