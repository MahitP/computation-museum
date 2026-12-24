import * as THREE from 'three';
import { PROPS } from '../../core/assetManifest.js';
import { assetUrl } from '../../core/assetUrl.js';

/**
 * The prop models (assetManifest PROPS): each GLB loaded once, handed out as
 * clones that share its geometry and materials, so six benches are one upload
 * and, where the scene allows, one program.
 *
 * Usage (see KIT.md):
 *
 *   const bench = await ctx.models.instance('bench', { fit: { width: 1.4 } });
 *   bench.position.set(x, 0, z);
 *
 * A clone keeps the model's own origin, which the manifest records (`floor`,
 * `wall` or `ceiling`), so a floor prop placed at y 0 stands on the floor.
 * Scaling to fit is uniform and about that origin.
 */
export class ModelLibrary {
  /**
   * @param {{loadGLTF: (url: string) => Promise<{scene: THREE.Object3D}>}} assets
   * @param {{url?: (path: string) => string, props?: object}} [options]
   */
  constructor(assets, { url = assetUrl, props = PROPS } = {}) {
    this.assets = assets;
    this._url = url;
    this._props = props;
    this._templates = new Map();
  }

  /** The loaded template for a prop name (or a model path), loading it once. Do not add it to a scene. */
  load(name) {
    const path = this._props[name]?.path ?? name;
    if (!this._templates.has(path)) {
      const promise = this.assets.loadGLTF(this._url(path)).then((gltf) => gltf.scene)
        .catch((error) => { this._templates.delete(path); throw error; });
      this._templates.set(path, promise);
    }
    return this._templates.get(path);
  }

  /**
   * A new copy of a prop, sharing the template's geometry and materials.
   *
   * @param {string} name  a PROPS key, or a model path
   * @param {object} [options]
   * @param {{width?: number, height?: number, depth?: number}} [options.fit]  scale
   *   uniformly so this one dimension (metres, in the model's own axes) is met
   * @param {boolean} [options.castShadow=true]
   * @param {boolean} [options.receiveShadow=true]
   */
  async instance(name, { fit = null, castShadow = true, receiveShadow = true } = {}) {
    const template = await this.load(name);
    const object = template.clone(true);
    object.name = `prop:${name}`;
    if (fit) fitModel(object, fit);
    setShadows(object, { castShadow, receiveShadow });
    return object;
  }

  /**
   * Disposes every template's geometry, materials and their textures. Clones
   * share them, so call this only when nothing built from the library is drawn.
   */
  async dispose() {
    const templates = await Promise.allSettled([...this._templates.values()]);
    this._templates.clear();
    for (const { value } of templates) {
      value?.traverse?.((node) => {
        if (!node.isMesh) return;
        node.geometry?.dispose();
        for (const material of [node.material].flat()) {
          for (const v of Object.values(material ?? {})) if (v?.isTexture) v.dispose();
          material?.dispose();
        }
      });
    }
  }
}

/**
 * Scales `object` uniformly, about its origin, so its bounds measure `fit`'s
 * one given dimension (`width` x, `height` y or `depth` z, metres). Returns
 * the scale applied.
 */
export function fitModel(object, fit) {
  const [axis, target] = Object.entries(fit).find(([, v]) => Number.isFinite(v)) ?? [];
  if (!axis) return 1;
  object.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
  const current = { width: size.x, height: size.y, depth: size.z }[axis];
  if (!(current > 0)) return 1;
  const k = target / current;
  object.scale.multiplyScalar(k);
  return k;
}

/** Sets the shadow flags on every mesh under `object`. */
export function setShadows(object, { castShadow = true, receiveShadow = true } = {}) {
  object.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = castShadow;
    node.receiveShadow = receiveShadow;
  });
  return object;
}
