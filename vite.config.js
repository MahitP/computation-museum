import { defineConfig } from 'vite';
import { fill } from './src/site/markup.js';

export default defineConfig({
  base: './',
  // The front page's lists come from the museum's own text, written in at build time.
  plugins: [{ name: 'site-text', transformIndexHtml: { order: 'pre', handler: (html) => fill(html) } }],
  server: { port: process.env.PORT ? Number(process.env.PORT) : 5173 },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: ['index.html', 'exhibit.html', 'museum.html'],
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'three';
          if (id.includes('node_modules/@dimforge/rapier3d-compat')) return 'rapier';
          if (id.includes('node_modules/troika')) return 'text';
        },
      },
    },
  },
});
