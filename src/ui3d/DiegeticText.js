import { Text } from 'troika-three-text';
import * as THREE from 'three';
import { PALETTE } from '../world/build/Materials.js';
import { bloomSafeScale } from '../core/DisplayTransform.js';
import { assetUrl } from '../core/assetUrl.js';
import { installLegibilityChannel } from '../core/TextLegibility.js';

/**
 * Local font files. This is load-bearing, not a preference.
 *
 * troika resolves missing fonts through `unicode-font-resolver`, which fetches
 * glyph data from a public CDN at runtime. A blocked or slow CDN would render
 * every label in the museum blank. Setting `font` explicitly on every Text
 * bypasses the resolver for every character the file covers — both faces cover
 * printable ASCII, which is why Input keeps exhibit typing to ASCII.
 * tests/cores/DiegeticText.test.js enforces that no other module may construct
 * Text at all.
 *
 * Named through `assetUrl` rather than spelled from the origin root: a
 * root-absolute path asks the origin root, which on the GitHub Pages sub-path is
 * someone else's namespace, so the boot-time font check 404'd and the museum never
 * opened there.
 */
export const FONT = {
  sans: assetUrl('fonts/Inter-Regular.ttf'),
  mono: assetUrl('fonts/JetBrainsMono-Regular.ttf'),
};

/**
 * Type sizes in metres. Derived from the readability floor below rather than
 * chosen by eye, because a fully diegetic interface has no DOM fallback.
 */
export const TYPE_SCALE = {
  caption: 0.055,
  body: 0.075,
  label: 0.105,
  heading: 0.16,
  display: 0.34,
};

/**
 * Minimum cap height in metres for comfortable reading at `distance` metres.
 *
 * Anchored on the docked framing: at a 2.2 m dock distance on a 1440×900
 * viewport with a 58° vertical field of view, 0.05 m of world height subtends
 * roughly 16 device pixels, which is the practical floor for sustained reading.
 */
export function minReadableSize(distance) {
  return 0.0227 * distance;
}

const ALLOWED_ANCHORS_X = new Set(['left', 'center', 'right']);
const ALLOWED_ANCHORS_Y = new Set(['top', 'top-cap', 'middle', 'bottom']);

/**
 * The only permitted way to create text in this project.
 * Returns a troika Text that has already been synced.
 */
/**
 * Every diegetic text in the building, so something can decide per frame which of
 * them are big enough on screen to be worth drawing.
 *
 * Kept here because this module is already the only place permitted to construct a
 * troika `Text` — enforced by tests/cores/DiegeticText.test.js — which makes it the
 * one choke point that cannot be bypassed.
 *
 * This matters more than it looks: `frustumCulled = false` is set on every instance
 * below, for a real reason (troika computes bounds asynchronously and stale spheres
 * made text vanish). The cost is that text is submitted even when it is behind the
 * camera. Distance culling is the replacement for the view culling that had to be
 * given up.
 */
const LIVE_TEXTS = new Set();

/** Live view for the culler. Not a copy — it is read every few frames. */
export function allDiegeticTexts() { return LIVE_TEXTS; }

export function createText({
  text = '',
  font = FONT.sans,
  size = TYPE_SCALE.body,
  color = PALETTE.darkTrim,
  maxWidth = Infinity,
  anchorX = 'left',
  anchorY = 'top',
  lineHeight = 1.45,
  letterSpacing = 0,
  textAlign = 'left',
  emissive = false,
  emissiveIntensity = 1.2,
  depthOffset = -1,
  /** Texels per glyph: more for lettering metres tall, whose corners would round off. */
  detail = 64,
} = {}) {
  if (!ALLOWED_ANCHORS_X.has(anchorX)) {
    throw new Error(`createText: invalid anchorX "${anchorX}"`);
  }
  if (!ALLOWED_ANCHORS_Y.has(anchorY)) {
    throw new Error(`createText: invalid anchorY "${anchorY}"`);
  }

  const instance = new Text();
  instance.text = text;
  instance.font = font; // never omit — see the module comment
  instance.fontSize = size;
  instance.color = color;
  instance.maxWidth = maxWidth;
  instance.anchorX = anchorX;
  instance.anchorY = anchorY;
  instance.lineHeight = lineHeight;
  instance.letterSpacing = letterSpacing;
  instance.textAlign = textAlign;
  instance.sdfGlyphSize = detail;
  // Keeps text from z-fighting the panel it sits on.
  instance.depthOffset = depthOffset;
  // troika computes the layout (and the bounding sphere frustum culling
  // relies on) in a worker, asynchronously. Text whose content changes after
  // creation — the source reveal, the CRT readout — can end up culled by a
  // stale or default bounding sphere depending on the exact camera angle:
  // it rendered fine head-on but vanished entirely once the dock framing was
  // recomposed to a different height, with no error and correct .text/state.
  // Every instance here is small; disabling frustum culling costs nothing
  // this museum will notice.
  instance.frustumCulled = false;

  // Emissive text is drawn brighter than its authored colour, and never bright
  // enough to bloom.
  //
  // The intensity used to be multiplied into the base material's colour, which
  // troika never reads: it gives the derived material its own `color` and copies
  // `instance.color` into it every frame, so every emissiveIntensity in the
  // museum (1.0 to 1.6, across 57 calls) rendered at exactly 1.0 (audit-6,
  // audit-7). The scaled colour now goes on the instance itself, where
  // troika looks. A Color object is copied every frame, so its components may
  // exceed 1; they stay linear.
  //
  // Now that the multiplier is real, it is also clamped. Bloom over text halos
  // the glyphs into each other, so `bloomSafeScale` caps the result at
  // BLOOM_SAFE_LUMINANCE (0.95, under the 1.05 threshold): coolRamp[2], linear
  // luminance 0.61, asked for 1.6 gets about 1.557. A dark colour keeps its full
  // multiplier. The cap scales all three channels alike, so the hue is kept.
  //
  // `toneMapped: false` is kept for what it documents, not what it does: the
  // scene renders into a linear target, where three never tone-maps, and the
  // output pass maps every pixel alike.
  if (emissive) {
    instance.material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    instance.userData.emissiveIntensity = emissiveIntensity;
    instance.userData.emissiveColor = new THREE.Color();
    instance.color = emissiveTextColor(color, emissiveIntensity, instance.userData.emissiveColor);
  }

  // The distance culler's own channel, so it never touches `visible`, which is the
  // presenter's. Installed here because every text passes through here: no presenter
  // has to opt in, and none can be missed. See core/TextLegibility.js.
  installLegibilityChannel(instance);
  instance.sync();
  LIVE_TEXTS.add(instance);
  return instance;
}

/**
 * The colour an emissive text is drawn in: `color` (anything THREE.Color
 * accepts) scaled by `intensity`, capped so its linear luminance stays at or
 * under BLOOM_SAFE_LUMINANCE. Written into `target` when one is given.
 */
export function emissiveTextColor(color, intensity, target = new THREE.Color()) {
  target.set(color);
  return target.multiplyScalar(bloomSafeScale([target.r, target.g, target.b], intensity));
}

/**
 * Recolours a text made by `createText`, keeping what made it look the way it
 * does. For an emissive text that is the multiplier and its bloom cap; assigning
 * `text.color` directly would drop both and draw it at the plain colour. For any
 * other text it is the same as the assignment.
 */
export function setTextColor(text, color) {
  const intensity = text.userData?.emissiveIntensity;
  if (intensity === undefined) {
    text.color = color;
    return;
  }
  const target = text.userData.emissiveColor ?? (text.userData.emissiveColor = new THREE.Color());
  text.color = emissiveTextColor(color, intensity, target);
}

/**
 * Releases a text made by `createText`: its live-set entry, its glyph geometry
 * (troika's own dispose) and its materials, and takes it off its parent.
 *
 * troika's `dispose()` frees only the geometry. It leaves the base material to
 * the caller, and disposes its derived (shader) material only when that base is
 * disposed. Every text here owns its base: an emissive one the
 * MeshBasicMaterial created above, any other the per-instance clone troika makes
 * of its default (`_defaultMaterial`, troika 0.52.5). Neither was ever disposed
 * (audit-6), so every torn-down text kept two materials and their program
 * references alive. Disposing the base fires troika's listener, which disposes
 * the derived one.
 */
export function disposeText(instance) {
  LIVE_TEXTS.delete(instance);
  instance.dispose?.();
  const base = instance._baseMaterial ?? instance._defaultMaterial;
  if (base?.isMaterial && !base.isTroikaTextMaterial) base.dispose();
  instance.parent?.remove(instance);
}
