import { describe, it, expect } from 'vitest';
import { Raster } from '../../src/exhibits/graphics2d/core/Raster.js';

describe('Raster — pixel buffer and layer compositing', () => {
  it('addLayer returns increasing indices and starts each layer empty', () => {
    const raster = new Raster({ width: 4, height: 4 });
    const a = raster.addLayer();
    const b = raster.addLayer();
    expect(b).toBe(a + 1);
    expect([...raster.composite()].every((v) => v === 0)).toBe(true);
  });

  it('setPixel marks a single cell on its own layer', () => {
    const raster = new Raster({ width: 4, height: 4 });
    const layer = raster.addLayer();
    raster.setPixel(layer, 2, 1, 7);
    const composited = raster.composite();
    expect(composited[raster.index(2, 1)]).toBe(7);
  });

  it('fillSpan marks an inclusive row range', () => {
    const raster = new Raster({ width: 10, height: 4 });
    const layer = raster.addLayer();
    raster.fillSpan(layer, 2, 3, 6, 5);
    const composited = raster.composite();
    for (let x = 3; x <= 6; x += 1) expect(composited[raster.index(x, 2)]).toBe(5);
    expect(composited[raster.index(2, 2)]).toBe(0);
    expect(composited[raster.index(7, 2)]).toBe(0);
  });

  it('layering respects draw order — a later layer paints over an earlier one', () => {
    const raster = new Raster({ width: 5, height: 5 });
    const back = raster.addLayer();
    const front = raster.addLayer();
    raster.fillSpan(back, 2, 0, 4, 1); // whole row, value 1
    raster.setPixel(front, 2, 2, 9); // one overlapping cell, value 9

    const composited = raster.composite();
    expect(composited[raster.index(2, 2)]).toBe(9); // front wins
    expect(composited[raster.index(0, 2)]).toBe(1); // back still shows where front is empty
  });

  it('drawing on layers in the opposite order flips which value wins', () => {
    const raster = new Raster({ width: 5, height: 5 });
    const first = raster.addLayer();
    const second = raster.addLayer();
    raster.setPixel(first, 2, 2, 1);
    raster.setPixel(second, 2, 2, 2);
    expect(raster.composite()[raster.index(2, 2)]).toBe(2);

    raster.reset();
    const a = raster.addLayer();
    const b = raster.addLayer();
    raster.setPixel(b, 2, 2, 2);
    raster.setPixel(a, 2, 2, 1);
    // Layer index still determines order, regardless of call sequence —
    // the *later layer* (b, added second) wins, not the most recent call.
    expect(raster.composite()[raster.index(2, 2)]).toBe(2);
  });

  it('ignores out-of-bounds pixels rather than throwing', () => {
    const raster = new Raster({ width: 3, height: 3 });
    const layer = raster.addLayer();
    expect(() => raster.setPixel(layer, -1, 10, 5)).not.toThrow();
  });

  it('reset() clears every layer', () => {
    const raster = new Raster({ width: 3, height: 3 });
    const layer = raster.addLayer();
    raster.setPixel(layer, 1, 1, 4);
    raster.reset();
    expect(raster.layerCount).toBe(0);
    expect([...raster.composite()].every((v) => v === 0)).toBe(true);
  });

  it('rejects a pixel write to an unknown layer', () => {
    const raster = new Raster({ width: 3, height: 3 });
    expect(() => raster.setPixel(0, 1, 1, 5)).toThrow();
  });
});
