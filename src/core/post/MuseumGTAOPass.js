import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { allDiegeticTexts } from '../../ui3d/DiegeticText.js';
import { compileScene } from '../compileScene.js';

/**
 * Screen-space ambient occlusion for HIGH: three's GTAOPass at half resolution,
 * with the surfaces it would get wrong left out of its normal pass.
 *
 * The baked aoMaps (AmbientOcclusion.js) are every tier's AO for the
 * architecture. GTAO adds what baking cannot: the crease where a plinth meets the floor, an
 * exhibit's own recesses, the character's contact with whatever it stands next
 * to. It is the first thing a HIGH visitor loses on a demotion (MEDIUM is 'baked').
 *
 * ## What it must not see
 *
 * GTAOPass draws the scene once more with `scene.overrideMaterial` set to a
 * MeshNormalMaterial, and builds AO from that pass's normals and depth. Its own
 * `_overrideVisibility` hides only points and lines, which is wrong here for
 * three kinds of surface (audit-3):
 * - **Troika text.** A glyph is a `PlaneGeometry(1,1)` instanced per character and
 *   placed by troika's own vertex shader. The override material has none of that
 *   shader, so every label would draw as a 1 m opaque quad, and the AO pass would
 *   darken a slab around every line of text in the museum.
 * - **Transparent surfaces** (the glass, the contact shadow). Overridden they
 *   write opaque depth and normals, so the floor seen through a pane, or around
 *   the character's feet, would occlude as if it were a solid card.
 * - **Unlit surfaces** (`MeshBasicMaterial`: the exhibits' screens, tiles and
 *   text-free signage). They are self-lit by design; their own geometry is the
 *   flat front of a panel the lit backing already represents.
 *
 * Hiding them from the normal pass only, for the length of that pass, leaves
 * them drawn normally everywhere else. The AO that lands on their pixels is that
 * of whatever stands behind them, which is the backing panel they sit on.
 *
 * ## Cost
 *
 * Half resolution in each axis: a quarter of the AO and denoise fill, with the
 * result upsampled when it is multiplied in. And the normal pass does not
 * re-render the shadow map: three renders shadow maps inside every
 * `renderer.render` call, and the RenderPass before this one has already drawn
 * this frame's, so the normal pass would redraw every caster into the 2048 map
 * for nothing (WebGLShadowMap.render returns early only when `autoUpdate` and
 * `needsUpdate` are both false). Measured at the atrium spawn on HIGH: 516 draws
 * a frame with the stock pass, 453 with this one.
 *
 * Built on GTAOPass internals (`_overrideVisibility`, `_restoreVisibility`,
 * `_visibilityCache`), which tests pin against three 0.185.1, so an upgrade that
 * renames them fails loudly instead of quietly reverting to the slabs.
 */

/** GTAO settings: a short world radius (0.4 m) suits a room of exhibits, not a city. */
export const GTAO_PARAMETERS = Object.freeze({
  radius: 0.4, distanceExponent: 1, thickness: 1, distanceFallOff: 1, scale: 1, samples: 12,
});

/** Poisson denoise settings: enough rings to clean 12 samples at half resolution. */
export const GTAO_DENOISE = Object.freeze({
  lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, rings: 2, samples: 12,
});

/** How strongly the AO is multiplied into the frame (GTAOPass's default is 1). */
export const GTAO_BLEND_INTENSITY = 0.65;

/**
 * True for anything the AO normal pass must not draw: points and lines (as
 * GTAOPass itself excludes), every live troika text, and any mesh with a
 * transparent or unlit material (any one of a multi-material mesh's slots is
 * enough).
 *
 * @param {import('three').Object3D} object
 * @param {Set<import('three').Object3D>} texts  `allDiegeticTexts()`
 */
export function excludedFromAO(object, texts) {
  if (object.isPoints || object.isLine || object.isLine2 || texts.has(object)) return true;
  const material = object.material;
  if (!material) return false;
  const bad = (m) => m?.transparent === true || m?.isMeshBasicMaterial === true;
  return Array.isArray(material) ? material.some(bad) : bad(material);
}

/** Half of a device-pixel size, never below one pixel. */
export const halfSize = (n) => Math.max(1, Math.ceil(n / 2));

export class MuseumGTAOPass extends GTAOPass {
  /**
   * @param {import('three').Scene} scene
   * @param {import('three').Camera} camera
   * @param {number} width   full device-pixel width (halved here)
   * @param {number} height  full device-pixel height (halved here)
   */
  constructor(scene, camera, width = 2, height = 2) {
    super(scene, camera, halfSize(width), halfSize(height), undefined, GTAO_PARAMETERS, GTAO_DENOISE);
    this.blendIntensity = GTAO_BLEND_INTENSITY;
  }

  /** Called by the composer with the full drawing-buffer size; renders at half of it. */
  setSize(width, height) {
    super.setSize(halfSize(width), halfSize(height));
  }

  render(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    const shadowMap = renderer.shadowMap;
    const autoUpdate = shadowMap?.autoUpdate;
    const needsUpdate = shadowMap?.needsUpdate;
    if (shadowMap) {
      shadowMap.autoUpdate = false;
      shadowMap.needsUpdate = false;
    }
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      if (shadowMap) {
        shadowMap.autoUpdate = autoUpdate;
        shadowMap.needsUpdate = needsUpdate;
      }
    }
  }

  /**
   * Compiles the normal pass's programs, for `Engine.prewarm`.
   *
   * The normal pass draws every mesh under one MeshNormalMaterial, but three
   * keys a program on the mesh as well as the material: an InstancedMesh, one
   * with instance colours, a skinned or morphed mesh each get their own variant.
   * The prewarm's one rendered frame only draws what is in front of the spawn
   * camera, so on HIGH the first instanced exhibit to come into view compiled
   * two variants on the spot (measured on entering Software Architecture: 42 ->
   * 44 programs). `compile()` keys each mesh by its own `material`, never by
   * `scene.overrideMaterial`, so every mesh the pass would draw wears the normal
   * material for the length of that one synchronous call. Hidden meshes are
   * included: a sector or an exhibit part shown later needs its variant too.
   *
   * Call it with the target bound that the real pass renders into, or one with
   * the same encoding (Engine binds the composer's linear half-float buffer, as
   * the normal target is).
   *
   * @returns {Promise<void>} what `compileScene` (core/compileScene.js) returns
   */
  compileNormalPass(renderer) {
    const texts = allDiegeticTexts();
    const worn = [];
    this.scene.traverse((object) => {
      if (!object.isMesh || excludedFromAO(object, texts)) return;
      worn.push(object, object.material);
      object.material = this.normalMaterial;
    });
    try {
      // compile() runs synchronously inside compileScene; only the driver's
      // finishing is awaited, so the materials can go back straight away.
      return compileScene(renderer, this.scene, this.camera);
    } finally {
      for (let i = 0; i < worn.length; i += 2) worn[i].material = worn[i + 1];
    }
  }

  /**
   * Replaces GTAOPass's own, which hides only points and lines. Only what is
   * actually visible is visited (a hidden sector costs nothing), and only what
   * this pass hid goes into the cache the inherited `_restoreVisibility` shows
   * again. Visibility is hierarchical, so a hidden object's children also miss
   * the normal pass; nothing in the museum hangs opaque geometry under text,
   * glass or a screen.
   */
  _overrideVisibility() {
    const texts = allDiegeticTexts();
    const cache = this._visibilityCache;
    this.scene.traverseVisible((object) => {
      if (excludedFromAO(object, texts)) {
        object.visible = false;
        cache.push(object);
      }
    });
  }
}
