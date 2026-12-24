import { describe, it, expect } from 'vitest';
import { greyscale, threshold, contour } from '../../src/exhibits/gestureMachine/core/Preprocess.js';

function rgbFrame(width, height, pixels) {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < pixels.length; i += 1) {
    data[i * 3] = pixels[i][0];
    data[i * 3 + 1] = pixels[i][1];
    data[i * 3 + 2] = pixels[i][2];
  }
  return { width, height, data };
}

function binaryFrame(width, height, ones) {
  const data = new Uint8Array(width * height);
  for (const i of ones) data[i] = 1;
  return { width, height, data };
}

describe('Preprocess.greyscale — a weighted channel sum', () => {
  it('matches the standard luma weights (0.299R + 0.587G + 0.114B) on known colours', () => {
    const frame = rgbFrame(1, 5, [
      [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0],
    ]);
    const grey = greyscale(frame);
    expect([...grey.data]).toEqual([76, 150, 29, 255, 0]);
  });

  it('is deterministic and preserves width/height', () => {
    const frame = rgbFrame(2, 2, [[10, 20, 30], [40, 50, 60], [70, 80, 90], [100, 110, 120]]);
    const a = greyscale(frame);
    const b = greyscale(frame);
    expect([...a.data]).toEqual([...b.data]);
    expect(a.width).toBe(2);
    expect(a.height).toBe(2);
  });
});

describe('Preprocess.threshold — exact at the boundary', () => {
  it('foreground (1) strictly below the threshold, background (0) at and above it', () => {
    const frame = { width: 3, height: 1, data: new Uint8Array([127, 128, 129]) };
    const bin = threshold(frame, 128);
    expect([...bin.data]).toEqual([1, 0, 0]);
  });

  it('a uniform bright frame thresholds to all background', () => {
    const frame = { width: 2, height: 2, data: new Uint8Array([255, 255, 255, 255]) };
    expect([...threshold(frame, 128).data]).toEqual([0, 0, 0, 0]);
  });

  it('a uniform dark frame thresholds to all foreground', () => {
    const frame = { width: 2, height: 2, data: new Uint8Array([0, 0, 0, 0]) };
    expect([...threshold(frame, 128).data]).toEqual([1, 1, 1, 1]);
  });
});

describe('Preprocess.contour — the boundary of a known shape', () => {
  it('marks exactly the perimeter of a filled square, not its interior', () => {
    // A 4x4 filled square inset by 1 inside a 6x6 binary frame:
    // rows/cols 1..4 are foreground, 0 and 5 are background on every side.
    const width = 6;
    const height = 6;
    const ones = [];
    for (let y = 1; y <= 4; y += 1) {
      for (let x = 1; x <= 4; x += 1) ones.push(y * width + x);
    }
    const bin = binaryFrame(width, height, ones);
    const edge = contour(bin);

    const isPerimeter = (x, y) => x === 1 || x === 4 || y === 1 || y === 4;
    for (let y = 1; y <= 4; y += 1) {
      for (let x = 1; x <= 4; x += 1) {
        expect(edge.data[y * width + x]).toBe(isPerimeter(x, y) ? 1 : 0);
      }
    }
    // The 2x2 interior (2,2)-(3,3) must be entirely unmarked.
    expect(edge.data[2 * width + 2]).toBe(0);
    expect(edge.data[3 * width + 3]).toBe(0);
  });

  it('marks a shape touching the frame edge without needing an off-frame neighbour', () => {
    const bin = binaryFrame(3, 3, [0, 1, 2, 3, 4, 5, 6, 7, 8]); // entirely foreground
    const edge = contour(bin);
    // Every border pixel of a fully-foreground frame is a contour pixel
    // (its off-frame "neighbour" counts as background); the centre isn't.
    expect(edge.data[1 * 3 + 1]).toBe(0); // centre
    expect(edge.data[0]).toBe(1); // corner
    expect(edge.data[1]).toBe(1); // top edge
  });

  it('produces no contour on an entirely empty frame', () => {
    const bin = binaryFrame(4, 4, []);
    expect([...contour(bin).data].every((v) => v === 0)).toBe(true);
  });
});
