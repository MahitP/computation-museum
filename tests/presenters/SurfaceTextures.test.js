import {
  describe, it, expect, vi, afterEach,
} from 'vitest';
import * as THREE from 'three';
import { paintOcclusion } from '../../src/world/build/SurfaceTextures.js';
import { floorOcclusion, wallOcclusionColumn } from '../../src/world/build/AmbientOcclusion.js';

afterEach(() => { vi.unstubAllGlobals(); });

/** Canvases that keep the image data put into them. */
function stubCanvasDocument({ withImageData = true } = {}) {
  const canvases = [];
  vi.stubGlobal('document', {
    createElement(tag) {
      if (tag !== 'canvas') return null;
      const canvas = { width: 0, height: 0, image: null };
      const ctx = withImageData ? {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (image) => { canvas.image = image; },
      } : { fillRect() {} };
      canvas.getContext = (type) => (type === '2d' ? ctx : null);
      canvases.push(canvas);
      return canvas;
    },
  });
  return canvases;
}

const bytesOf = (texture) => texture.image.image.data;

describe('SurfaceTextures — no document', () => {
  it('returns null under Node, so RoomBuilder wears the shared materials', () => {
    expect(globalThis.document).toBeUndefined();
    expect(paintOcclusion(wallOcclusionColumn({ height: 6 }))).toBeNull();
  });

  it('and so does a canvas that cannot take image data', () => {
    stubCanvasDocument({ withImageData: false });
    expect(paintOcclusion(wallOcclusionColumn({ height: 6 }))).toBeNull();
  });
});

describe('SurfaceTextures — occlusion', () => {
  it('is data, clamped at its edges, mapped by the repeat and offset it is given', () => {
    const canvases = stubCanvasDocument();
    const field = floorOcclusion({ size: { x: 16, z: 14 }, openings: [] });
    const ao = paintOcclusion(field, { repeat: [1 / 16, 1 / 14], offset: [0.5, 0.5] });
    expect(ao.colorSpace).toBe(THREE.NoColorSpace);
    expect([ao.wrapS, ao.wrapT]).toEqual([THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping]);
    expect(ao.repeat.x).toBeCloseTo(1 / 16, 12);
    expect(ao.offset.toArray()).toEqual([0.5, 0.5]);
    // Canvas row 0 is the field's row 0, the north edge; the default flipY puts it
    // at v = 1, where BoxUV's plan projection puts the north edge.
    expect(ao.flipY).toBe(true);
    expect([canvases[0].width, canvases[0].height]).toEqual([160, 140]);
    const d = bytesOf(ao);
    const centre = (70 * 160 + 80) * 4;
    expect(d[centre]).toBe(255);
    expect(d[0]).toBeLessThan(d[centre]);
  });
});
