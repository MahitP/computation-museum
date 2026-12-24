import { defineConfig } from 'vite';
import { fill } from './src/site/markup.js';

/**
 * Ships the physics engine as a real .wasm file. The package carries it as text inside its
 * script, which is half as much again to download and has to be decoded before it compiles.
 */
const physicsWasm = {
  name: 'physics-wasm',
  apply: 'build',
  transform(code, id) {
    if (!id.includes('rapier3d-compat/rapier.mjs')) return null;
    const inline = /\w+\.toByteArray\("(AGFzbQ[^"]+)"\)\.buffer/;
    const found = inline.exec(code);
    if (!found) this.error('rapier3d-compat no longer inlines its wasm the way physics-wasm expects');
    const file = this.emitFile({ type: 'asset', name: 'rapier.wasm', source: Buffer.from(found[1], 'base64') });
    return { code: code.replace(inline, () => `{ module_or_path: import.meta.ROLLUP_FILE_URL_${file} }`), map: null };
  },
};

export default defineConfig({
  base: './',
  // The front page's lists come from the museum's own text, written in at build time.
  plugins: [{ name: 'site-text', transformIndexHtml: { order: 'pre', handler: (html) => fill(html) } }, physicsWasm],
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
