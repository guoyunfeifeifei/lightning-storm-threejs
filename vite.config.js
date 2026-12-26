import { defineConfig } from 'vite';

// Source lives on main; GitHub Pages serves the static build from /docs.
// `npm run build` regenerates docs/ (base './' keeps every asset relative).
export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5186, strictPort: true },
  preview: { host: '127.0.0.1', port: 4186, strictPort: true },
  build: { target: 'es2022', outDir: 'docs', emptyOutDir: true, chunkSizeWarningLimit: 1400 },
});
