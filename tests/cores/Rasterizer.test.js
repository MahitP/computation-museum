import { describe, it, expect } from 'vitest';
import { Rasterizer } from '../../src/exhibits/paintStudio/core/Rasterizer.js';
import { interpolate } from '../../src/exhibits/paintStudio/core/StrokeSampler.js';

describe('Rasterizer — stamping an interpolated path into a pixel buffer', () => {
  it('stamps a single point at width 1 into exactly one cell', () => {
    const raster = new Rasterizer({ width: 9, height: 9 });
    raster.stampPath([{ x: 4, y: 4 }], 1);
    const painted = [...raster.buffer].filter((v) => v !== 0).length;
    expect(painted).toBe(1);
    expect(raster.buffer[raster.index(4, 4)]).toBe(1);
  });

  it('stamps a single point at width 3 into a disc — more than one cell, still centred', () => {
    const raster = new Rasterizer({ width: 9, height: 9 });
    raster.stampPath([{ x: 4, y: 4 }], 3);
    const painted = [...raster.buffer].filter((v) => v !== 0).length;
    expect(painted).toBeGreaterThan(1);
    expect(raster.buffer[raster.index(4, 4)]).toBe(1);
    // A disc is radially symmetric: every painted cell has a mirror image
    // across the centre that is also painted.
    for (let y = 0; y < raster.height; y += 1) {
      for (let x = 0; x < raster.width; x += 1) {
        if (raster.buffer[raster.index(x, y)] === 1) {
          const mirrorX = 8 - x;
          const mirrorY = 8 - y;
          expect(raster.buffer[raster.index(mirrorX, mirrorY)]).toBe(1);
        }
      }
    }
  });

  it('is idempotent — stamping the same path twice equals stamping it once', () => {
    const raster = new Rasterizer({ width: 20, height: 20 });
    const path = interpolate([{ x: 2, y: 2 }, { x: 15, y: 12 }], 2);

    raster.stampPath(path, 3);
    const once = Array.from(raster.buffer);

    raster.stampPath(path, 3);
    const twice = Array.from(raster.buffer);

    expect(twice).toEqual(once);
  });

  it('stamping a densely interpolated path with an overlapping brush leaves no gaps', () => {
    // spacing (2) is well within the brush radius (2, from width 5), so
    // consecutive discs overlap and the row must be solidly painted.
    const raster = new Rasterizer({ width: 40, height: 10 });
    const path = interpolate([{ x: 0, y: 5 }, { x: 39, y: 5 }], 2);
    raster.stampPath(path, 5);
    for (let x = 0; x <= 39; x += 1) {
      expect(raster.buffer[raster.index(x, 5)]).toBe(1);
    }
  });

  it('ignores stamps that fall outside the buffer bounds rather than throwing', () => {
    const raster = new Rasterizer({ width: 5, height: 5 });
    expect(() => raster.stampPath([{ x: -10, y: -10 }, { x: 100, y: 100 }], 3)).not.toThrow();
  });

  it('reset() clears the buffer back to all zero', () => {
    const raster = new Rasterizer({ width: 5, height: 5 });
    raster.stampPath([{ x: 2, y: 2 }], 1);
    raster.reset();
    expect([...raster.buffer].every((v) => v === 0)).toBe(true);
  });

  it('rejects non-positive dimensions', () => {
    expect(() => new Rasterizer({ width: 0, height: 5 })).toThrow();
    expect(() => new Rasterizer({ width: 5, height: -1 })).toThrow();
  });
});
