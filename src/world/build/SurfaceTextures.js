import * as THREE from 'three';
import { toGreyRGBA } from './AmbientOcclusion.js';

/**
 * The DOM side of the baked occlusion: turns the pure fields of
 * AmbientOcclusion into canvas textures, once, at boot. Nothing is downloaded
 * and nothing is random, so every visit and every browser paints the same
 * museum. (The surfaces themselves, the oak and the concrete this module used
 * to paint, are photographed texture sets now: SurfaceSets.js.)
 *
 * The painter returns null when there is no `document` (or no 2D context):
 * under Node RoomBuilder then wears the library's shared materials, and a
 * test's stub material library never has a clone or an adopt to answer for.
 * It checks that before computing anything, so a test pays nothing for it.
 *
 * Occlusion is data: `NoColorSpace`, so the byte is the value.
 *
 * The pixels are computed, not stroked: `putImageData` stores exactly the bytes
 * given, where a stroked fractional-width rectangle is antialiased however each
 * browser chooses.
 */

/** True when a canvas can be made here at all. */
function canPaint() {
  return typeof globalThis.document?.createElement === 'function';
}

/**
 * A canvas holding exactly `bytes` (RGBA), or null where there is no 2D context
 * that can take image data (a stub canvas in a test, say).
 */
function canvasFrom(width, height, bytes) {
  const canvas = globalThis.document.createElement('canvas');
  if (!canvas) return null;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext?.('2d');
  if (typeof ctx?.createImageData !== 'function' || typeof ctx.putImageData !== 'function') return null;
  const image = ctx.createImageData(width, height);
  image.data.set(bytes);
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/**
 * A baked occlusion field (`floorOcclusion`, `wallOcclusionColumn`,
 * `alcoveOcclusionColumn`) as an aoMap, or null.
 *
 * Clamped, not repeated: a room's floor field spans the room exactly once, and a
 * ramp past its ends should hold its end value. `repeat` and `offset` map the
 * mesh's UVs onto the field; for a floor with world-metre plan UVs that is
 * `repeat [1/size.x, 1/size.z]`, `offset [0.5, 0.5]`, which with the canvas's
 * default `flipY` puts the field's row 0 on the north edge (BoxUV.js).
 */
export function paintOcclusion(field, { repeat = [1, 1], offset = [0, 0] } = {}) {
  if (!canPaint()) return null;
  const canvas = canvasFrom(field.width, field.height, toGreyRGBA(field));
  if (!canvas) return null;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  texture.offset.set(offset[0], offset[1]);
  return texture;
}
