import * as THREE from 'three';
import { TEXTURES } from '../../src/core/assetManifest.js';
import { configureSurfaceTexture } from '../../src/world/build/SurfaceSets.js';

/**
 * Stand-ins for the loaded texture sets, shaped as `loadSurfaceSets` resolves:
 * one plain `THREE.Texture` per file in the manifest, configured by the real
 * `configureSurfaceTexture`. Node cannot decode a WebP, and nothing a material
 * test looks at is in the pixels.
 */
export function fakeSurfaceSets(manifest = TEXTURES) {
  const sets = {};
  for (const [name, files] of Object.entries(manifest)) {
    const set = { metres: files.metres };
    for (const key of ['albedo', 'normal', 'arm', 'roughness']) {
      if (!files[key]) continue;
      const texture = new THREE.Texture({ width: 4, height: 4 });
      texture.name = `${name}:${key}`;
      set[key] = configureSurfaceTexture(texture, key);
    }
    sets[name] = set;
  }
  return sets;
}
