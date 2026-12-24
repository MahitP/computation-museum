import { describe, it, expect } from 'vitest';
import { extract } from '../../src/exhibits/gestureMachine/core/Features.js';
import { greyscale, threshold, contour } from '../../src/exhibits/gestureMachine/core/Preprocess.js';
import { RECORDED_FRAMES } from '../../src/exhibits/gestureMachine/core/Frames.js';

const THRESHOLD = 128;

function pipeline(frame) {
  const bin = threshold(greyscale(frame), THRESHOLD);
  const edge = contour(bin);
  return extract(bin, edge);
}

describe('Features.extract — the descriptor', () => {
  it('reports area, perimeter, and circularity for a filled 4x4 square', () => {
    const width = 6;
    const height = 6;
    const data = new Uint8Array(width * height);
    for (let y = 1; y <= 4; y += 1) for (let x = 1; x <= 4; x += 1) data[y * width + x] = 1;
    const bin = { width, height, data };
    const edge = contour(bin);

    const f = extract(bin, edge);
    expect(f.area).toBe(16);
    // 16 cells total, minus the 2x2 interior that has no background neighbour.
    expect(f.perimeter).toBe(12);
    expect(f.circularity).toBeCloseTo((4 * Math.PI * 16) / (12 * 12), 9);
  });

  it('is deterministic — extracting twice from the same frame gives identical numbers', () => {
    const [frame] = RECORDED_FRAMES;
    expect(pipeline(frame)).toEqual(pipeline(frame));
  });

  it('differs between gestures — rock, paper, and scissors do not collide', () => {
    const byGesture = { rock: [], paper: [], scissors: [] };
    for (const frame of RECORDED_FRAMES) byGesture[frame.gesture].push(pipeline(frame));

    // No two gestures should produce an identical descriptor — if they
    // did, no classifier could possibly tell them apart on this feature.
    const all = Object.entries(byGesture).flatMap(([gesture, list]) => list.map((f) => ({ gesture, f })));
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        if (all[i].gesture === all[j].gesture) continue;
        const same = all[i].f.area === all[j].f.area
          && all[i].f.perimeter === all[j].f.perimeter
          && all[i].f.circularity === all[j].f.circularity;
        expect(same).toBe(false);
      }
    }
  });

  it('reports zero for an entirely empty frame', () => {
    const bin = { width: 4, height: 4, data: new Uint8Array(16) };
    const edge = contour(bin);
    const f = extract(bin, edge);
    expect(f).toEqual({ area: 0, perimeter: 0, circularity: 0 });
  });
});
