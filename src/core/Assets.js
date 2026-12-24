import { TextureLoader, FloatType } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Signal } from './Signals.js';

/**
 * Loading with aggregate progress, so the DOM loader can show real numbers
 * rather than a fake animation.
 *
 * Every kind of file goes through `_load`: one cache keyed by URL, one count,
 * and a failed load rolled back so a retry really retries.
 */
export class Assets {
  constructor() {
    this.gltfLoader = new GLTFLoader();
    this.textureLoader = new TextureLoader();
    // Float, not the loader's default half float: the environment clamps and
    // downsamples the pixels before they reach the GPU (Environment.js,
    // prepareStudio), which is plain arithmetic on a Float32Array.
    this.hdrLoader = new HDRLoader().setDataType(FloatType);
    this.onProgress = new Signal('assets:progress');
    this._loaded = 0;
    this._total = 0;
    this._cache = new Map();
    this._maxProgress = 0;
    this._recordProgress();
  }

  /**
   * Reported progress is monotonic: a new load wave starting after an
   * earlier one finished must never make progress appear to rewind, so we
   * track the highest value ever computed rather than deriving it fresh
   * from `_loaded`/`_total` on every read.
   */
  get progress() {
    return this._maxProgress;
  }

  _recordProgress() {
    const current = this._total === 0 ? 1 : this._loaded / this._total;
    if (current > this._maxProgress) this._maxProgress = current;
  }

  _tick(label) {
    this._loaded += 1;
    this._recordProgress();
    this.onProgress.emit({ loaded: this._loaded, total: this._total, label });
  }

  /** One cached, counted load of `url`; `start` returns the promise of the file. */
  _load(url, start) {
    if (this._cache.has(url)) return this._cache.get(url);
    this._total += 1;
    this._recordProgress();
    const promise = start().then((result) => {
      this._tick(url);
      return result;
    }).catch((err) => {
      // Don't let a failed load permanently poison the cache or the total
      // count — roll both back so a later retry actually re-attempts.
      this._cache.delete(url);
      this._total -= 1;
      throw err;
    });
    this._cache.set(url, promise);
    return promise;
  }

  async loadGLTF(url) {
    return this._load(url, () => this.gltfLoader.loadAsync(url));
  }

  /**
   * An image as a `THREE.Texture` (WebP, PNG or JPG; the browser decodes it).
   * The texture is returned as the loader made it: sRGB or data, wrapping and
   * repeat are the caller's to set (see world/build/SurfaceSets.js). Cached by
   * URL, so two callers share one texture and must clone before changing it.
   */
  async loadTexture(url) {
    return this._load(url, () => this.textureLoader.loadAsync(url));
  }

  /**
   * A Radiance `.hdr` as a float `DataTexture`: `image.data` is a Float32Array
   * of linear RGBA, `image.width` by `image.height`.
   */
  async loadHDR(url) {
    return this._load(url, () => this.hdrLoader.loadAsync(url));
  }

  /**
   * Fonts are handed to troika as URLs; troika parses them itself. We only
   * verify the file is reachable so a missing font fails loudly at boot
   * rather than silently rendering nothing.
   */
  async loadFont(url) {
    return this._load(url, () => fetch(url).then((res) => {
      if (!res.ok) throw new Error(`Assets.loadFont: ${url} returned ${res.status}`);
      return url;
    }));
  }
}
