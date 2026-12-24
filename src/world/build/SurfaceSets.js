import * as THREE from 'three';
import { TEXTURES } from '../../core/assetManifest.js';
import { assetUrl } from '../../core/assetUrl.js';

/**
 * The shipped PBR texture sets, loaded once behind the boot loader and handed
 * to the MaterialLibrary (`new MaterialLibrary(quality, { textures })`).
 *
 * Kept apart from the library so the library never touches the network or the
 * DOM: under Node it is built with no sets and makes flat materials, which is
 * what every presenter test does.
 */

/** The maps of a set that hold colour. Everything else is data. */
const COLOR_MAPS = new Set(['albedo']);

/** The keys of a manifest entry that are files. */
const MAP_KEYS = ['albedo', 'normal', 'arm', 'roughness'];

/**
 * Sets `texture` up as map `key` of a tiling set, in place, and returns it.
 *
 * - Colour space by what the map is: albedo is colour, so `SRGBColorSpace` and
 *   the GPU decodes it to linear; normal, ARM and roughness are data, so
 *   `NoColorSpace` and the byte is the value. An sRGB tag on a roughness map
 *   turns 0.5 into 0.21, the mistake that once made the oak a mirror.
 * - `RepeatWrapping` both ways: every set tiles, and the library sets the repeat
 *   on its own clones.
 * - Mipmaps with trilinear filtering (three's defaults, stated because the
 *   floors are seen at a grazing angle for their whole length and depend on
 *   them); anisotropy is the library's, from the quality tier.
 */
export function configureSurfaceTexture(texture, key) {
  texture.colorSpace = COLOR_MAPS.has(key) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** How many files `loadSurfaceSets` fetches for `manifest`, for the loader's progress bar. */
export function surfaceFileCount(manifest = TEXTURES) {
  let count = 0;
  for (const set of Object.values(manifest)) for (const key of MAP_KEYS) if (set[key]) count += 1;
  return count;
}

/**
 * Loads every set in `manifest` through `assets.loadTexture`, all at once.
 *
 * Resolves to `{ [name]: { albedo?, normal?, arm?, roughness?, metres } }`. A set
 * with a file that failed is left out, with a warning, and the library then
 * makes that surface flat at its palette colour: a museum with one plain wall
 * beats a boot error over a 90 kB image. It never rejects.
 *
 * @param {{loadTexture: (url: string) => Promise<THREE.Texture>}} assets
 * @param {{manifest?: object, url?: (path: string) => string}} [options]
 */
export async function loadSurfaceSets(assets, { manifest = TEXTURES, url = assetUrl } = {}) {
  const entries = await Promise.all(Object.entries(manifest).map(async ([name, files]) => {
    try {
      const set = { metres: files.metres };
      await Promise.all(MAP_KEYS.filter((key) => files[key]).map(async (key) => {
        set[key] = configureSurfaceTexture(await assets.loadTexture(url(files[key])), key);
      }));
      return [name, set];
    } catch (error) {
      console.warn(`[materials] texture set "${name}" did not load; its surfaces will be flat`, error);
      return null;
    }
  }));
  return Object.fromEntries(entries.filter(Boolean));
}
