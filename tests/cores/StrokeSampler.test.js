import { describe, it, expect } from 'vitest';
import { StrokeSampler, interpolate, STROKE_SPACING } from '../../src/exhibits/paintStudio/core/StrokeSampler.js';
import { Rasterizer } from '../../src/exhibits/paintStudio/core/Rasterizer.js';

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe('StrokeSampler — accumulation', () => {
  it('accumulates raw samples in order', () => {
    const sampler = new StrokeSampler();
    sampler.addSample({ x: 0, y: 0 });
    sampler.addSample({ x: 5, y: 5 });
    expect(sampler.samples).toEqual([{ x: 0, y: 0 }, { x: 5, y: 5 }]);
  });

  it('reset() empties the accumulated samples', () => {
    const sampler = new StrokeSampler();
    sampler.addSample({ x: 1, y: 1 });
    sampler.reset();
    expect(sampler.samples).toEqual([]);
  });

  it('samples getter returns a defensive copy', () => {
    const sampler = new StrokeSampler();
    sampler.addSample({ x: 1, y: 2 });
    const first = sampler.samples;
    first.push({ x: 99, y: 99 });
    expect(sampler.samples).toEqual([{ x: 1, y: 2 }]);
  });

  it('rejects a non-numeric sample', () => {
    const sampler = new StrokeSampler();
    expect(() => sampler.addSample({ x: 'a', y: 1 })).toThrow();
  });
});

describe('interpolate — the freehand stroke gap-filler', () => {
  it('spaces every consecutive pair of a densified path no further apart than spacing', () => {
    // Two samples 50 units apart: sparse pointer input, exactly the case
    // the source project names as "freehand stroke interpolation".
    const samples = [{ x: 0, y: 0 }, { x: 50, y: 0 }];
    const spacing = 4;
    const path = interpolate(samples, spacing);
    expect(path.length).toBeGreaterThan(2);
    for (let i = 1; i < path.length; i += 1) {
      expect(dist(path[i - 1], path[i])).toBeLessThanOrEqual(spacing + 1e-9);
    }
  });

  it('handles a diagonal gap the same way — spacing bounds the diagonal step too', () => {
    const samples = [{ x: 0, y: 0 }, { x: 30, y: 40 }]; // distance 50
    const spacing = 6;
    const path = interpolate(samples, spacing);
    for (let i = 1; i < path.length; i += 1) {
      expect(dist(path[i - 1], path[i])).toBeLessThanOrEqual(spacing + 1e-9);
    }
  });

  it('adds no spurious points between samples already closer than spacing', () => {
    const samples = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }];
    const path = interpolate(samples, 10);
    expect(path).toEqual(samples);
  });

  it('always contains the original endpoints, near or far', () => {
    const samples = [{ x: -3, y: 2 }, { x: 1, y: 1 }, { x: 100, y: -40 }];
    const path = interpolate(samples, 3);
    expect(path[0]).toEqual(samples[0]);
    expect(path.at(-1)).toEqual(samples.at(-1));
  });

  it('a single sample interpolates to itself', () => {
    const samples = [{ x: 7, y: 7 }];
    expect(interpolate(samples, 5)).toEqual(samples);
  });

  it('an empty sample list interpolates to an empty path', () => {
    expect(interpolate([], 5)).toEqual([]);
  });

  it('rejects a non-positive spacing', () => {
    expect(() => interpolate([{ x: 0, y: 0 }, { x: 1, y: 1 }], 0)).toThrow();
    expect(() => interpolate([{ x: 0, y: 0 }, { x: 1, y: 1 }], -2)).toThrow();
  });
});

/**
 * The easel's own step on the strokes a visitor draws (audit-6). "Gap-free" for a
 * pixel stroke means what it means for a Bresenham line: one 8-connected piece, with
 * no pinhole through a straight run. The old step of 4 fails both at the default
 * width, which is what the exhibit's INTERPOLATED PATH thumbnail showed.
 */
describe('STROKE_SPACING — the interpolated stroke is gap-free on the 28x20 easel', () => {
  const W = 28;
  const H = 20;
  const stamp = (path, width) => {
    const r = new Rasterizer({ width: W, height: H });
    return Array.from(r.stampPath(path, width));
  };
  const row = (buffer, y, x0, x1) => {
    let out = '';
    for (let x = x0; x <= x1; x += 1) out += buffer[y * W + x] ? '#' : '.';
    return out;
  };
  /** 8-connected pieces of painted pixels. */
  const pieces = (buffer) => {
    const seen = new Uint8Array(buffer.length);
    let n = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      if (!buffer[i] || seen[i]) continue;
      n += 1;
      const stack = [i];
      seen[i] = 1;
      while (stack.length) {
        const j = stack.pop();
        const x = j % W;
        const y = (j - x) / W;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const X = x + dx;
            const Y = y + dy;
            const k = Y * W + X;
            if (X >= 0 && Y >= 0 && X < W && Y < H && buffer[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
          }
        }
      }
    }
    return n;
  };
  /** Unpainted pixels whose four edge neighbours are all painted. */
  const pinholes = (buffer) => {
    let n = 0;
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        if (!buffer[i] && buffer[i - 1] && buffer[i + 1] && buffer[i - W] && buffer[i + W]) n += 1;
      }
    }
    return n;
  };

  /** Integer samples, as the cursor drops them: axis-aligned, shallow, diagonal, steep, a corner, a zig-zag. */
  const STROKES = [
    [{ x: 14, y: 10 }, { x: 24, y: 10 }],
    [{ x: 1, y: 2 }, { x: 26, y: 7 }],
    [{ x: 0, y: 0 }, { x: 19, y: 19 }],
    [{ x: 5, y: 1 }, { x: 8, y: 18 }],
    [{ x: 3, y: 3 }, { x: 20, y: 3 }, { x: 20, y: 16 }],
    [{ x: 2, y: 17 }, { x: 9, y: 4 }, { x: 15, y: 15 }, { x: 22, y: 2 }, { x: 27, y: 12 }],
  ];
  /** Every straight stroke from the centre to the canvas edge, all the way round. */
  const SPOKES = [];
  for (let x = 0; x < W; x += 1) SPOKES.push([{ x: 14, y: 10 }, { x, y: 0 }], [{ x: 14, y: 10 }, { x, y: H - 1 }]);
  for (let y = 1; y < H - 1; y += 1) SPOKES.push([{ x: 14, y: 10 }, { x: 0, y }], [{ x: 14, y: 10 }, { x: W - 1, y }]);

  it('is 1 px', () => {
    expect(STROKE_SPACING).toBe(1);
  });

  it('paints every stroke as one piece at every brush width 1-9', () => {
    for (let width = 1; width <= 9; width += 1) {
      for (const samples of [...STROKES, ...SPOKES]) {
        expect(pieces(stamp(interpolate(samples, STROKE_SPACING), width)), `width ${width}, ${JSON.stringify(samples)}`)
          .toBe(1);
      }
    }
  });

  it('leaves no pinhole in a straight stroke at any width 1-9', () => {
    for (let width = 1; width <= 9; width += 1) {
      for (const samples of SPOKES) {
        expect(pinholes(stamp(interpolate(samples, STROKE_SPACING), width)), `width ${width}, ${JSON.stringify(samples)}`)
          .toBe(0);
      }
    }
  });

  it("fills audit-6's hole: 14 -> 24 along row 10 at the default width 3", () => {
    const samples = STROKES[0];
    const old = stamp(interpolate(samples, 4), 3);
    expect(row(old, 10, 10, 26)).toBe('...######.######.');
    expect(pieces(old)).toBe(2);
    expect(row(stamp(interpolate(samples, STROKE_SPACING), 3), 10, 10, 26)).toBe('...#############.');
  });
});
