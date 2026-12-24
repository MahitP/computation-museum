import { describe, it, expect } from 'vitest';
import { computeSpans } from '../../src/exhibits/graphics2d/core/ScanlineFill.js';

function totalPixels(spans) {
  return spans.reduce((sum, s) => sum + (s.xEnd - s.xStart + 1), 0);
}

function hasOverlap(spans) {
  // Two spans on the same row whose ranges intersect would double-fill.
  const byRow = new Map();
  for (const s of spans) {
    if (!byRow.has(s.y)) byRow.set(s.y, []);
    byRow.get(s.y).push(s);
  }
  for (const rowSpans of byRow.values()) {
    rowSpans.sort((a, b) => a.xStart - b.xStart);
    for (let i = 1; i < rowSpans.length; i += 1) {
      if (rowSpans[i].xStart <= rowSpans[i - 1].xEnd) return true;
    }
  }
  return false;
}

describe('ScanlineFill — computeSpans over a convex polygon', () => {
  it('fills an axis-aligned rectangle exactly, one span per row, matching its area', () => {
    const rect = [{ x: 2, y: 2 }, { x: 10, y: 2 }, { x: 10, y: 6 }, { x: 2, y: 6 }];
    const spans = computeSpans(rect);

    const rows = new Set(spans.map((s) => s.y));
    expect(rows).toEqual(new Set([2, 3, 4, 5]));
    for (const s of spans) {
      expect(s.xStart).toBe(2);
      expect(s.xEnd).toBe(10);
    }
    expect(totalPixels(spans)).toBe(9 * 4); // width 9 columns x 4 rows
    expect(hasOverlap(spans)).toBe(false);
  });

  it('fills a right triangle with exactly one span per row and no gaps', () => {
    // Vertices chosen so the hypotenuse's x-intercept is an exact integer
    // at every sampled scanline, so the expected span width is unambiguous.
    const triangle = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 0, y: 8 }];
    const spans = computeSpans(triangle);
    spans.sort((a, b) => a.y - b.y);

    expect(hasOverlap(spans)).toBe(false);
    // Row y has width (8 - y) along the hypotenuse x + y = 8.
    for (const s of spans) {
      expect(s.xStart).toBe(0);
      expect(s.xEnd).toBe(7 - s.y);
    }
    const rows = spans.map((s) => s.y);
    expect(rows).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('produces no spans for a degenerate (zero-area) polygon', () => {
    const line = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 0 }];
    expect(computeSpans(line)).toEqual([]);
  });

  it('is deterministic — computing spans for the same polygon twice yields identical results', () => {
    const rect = [{ x: 1, y: 1 }, { x: 6, y: 1 }, { x: 6, y: 4 }, { x: 1, y: 4 }];
    expect(computeSpans(rect)).toEqual(computeSpans(rect));
  });

  it('rejects a polygon with fewer than three vertices', () => {
    expect(() => computeSpans([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toThrow();
  });
});
