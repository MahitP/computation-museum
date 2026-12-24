import { describe, it, expect } from 'vitest';
import { Bresenham } from '../../src/exhibits/graphics2d/core/Bresenham.js';

/** Runs a Bresenham stepper to completion, returning every plotted pixel in order. */
function runToCompletion(line) {
  const pixels = [line.state.pixels[0]];
  let done = false;
  let guard = 0;
  while (!done && guard < 10000) {
    const result = line.step();
    done = result.done;
    guard += 1;
  }
  return line.state.pixels;
}

/**
 * An independent reference for the same line, computed a completely
 * different way: round the true line equation's coordinate to the nearest
 * pixel at each step along the primary axis, using `Math.round`'s fixed
 * round-half-up rule. This is *not* the textbook incremental Bresenham
 * (that formulation resolves an exact tie differently depending on which
 * endpoint the walk starts from — see the comment in Bresenham.js) — it's
 * the direct rounding the stepper's non-negative, primary-biased error
 * term is designed to reproduce exactly, step for step, using only
 * integer arithmetic.
 */
function referenceLine(x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const primary = Math.max(Math.abs(dx), Math.abs(dy));
  const points = [];
  for (let i = 0; i <= primary; i += 1) {
    const t = i / primary;
    // `+ 0` normalizes a `-0` result (e.g. Math.round(-0.375)) to `0`, which
    // is what the integer stepper below produces and what `toEqual` treats
    // as a distinct value from `-0`.
    points.push({ x: Math.round(x0 + dx * t) + 0, y: Math.round(y0 + dy * t) + 0 });
  }
  return points;
}

describe.each([
  ['shallow (dx > dy, positive)', 0, 0, 8, 3],
  ['steep (dy > dx, positive)', 0, 0, 3, 8],
  ['horizontal', 0, 5, 9, 5],
  ['vertical', 5, 0, 5, 9],
  ['negative shallow', 0, 0, -8, 3],
  ['negative steep', 0, 0, -3, -8],
  ['both negative, 45 degrees', 4, 4, -4, -4],
])('Bresenham — %s', (_label, x0, y0, x1, y1) => {
  it('matches a reference implementation of the same algorithm exactly', () => {
    const line = new Bresenham({ x0, y0, x1, y1 });
    const pixels = runToCompletion(line);
    expect(pixels).toEqual(referenceLine(x0, y0, x1, y1));
  });

  it('always starts and ends at the given endpoints', () => {
    const line = new Bresenham({ x0, y0, x1, y1 });
    const pixels = runToCompletion(line);
    expect(pixels[0]).toEqual({ x: x0, y: y0 });
    expect(pixels.at(-1)).toEqual({ x: x1, y: y1 });
  });

  it('is symmetric under endpoint swap — same pixels, reversed order', () => {
    const forward = runToCompletion(new Bresenham({ x0, y0, x1, y1 }));
    const backward = runToCompletion(new Bresenham({ x0: x1, y0: y1, x1: x0, y1: y0 }));
    expect(backward).toEqual([...forward].reverse());
  });

  it('keeps the error term within the algorithm\'s own bound at every step', () => {
    // The non-negative, primary-biased error term never leaves [0, 2*primary)
    // once wrapped — that range is exactly what keeps it a fixed-width
    // integer quantity instead of drifting.
    const line = new Bresenham({ x0, y0, x1, y1 });
    const primary = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    let done = false;
    let guard = 0;
    while (!done && guard < 10000) {
      const result = line.step();
      done = result.done;
      guard += 1;
      expect(line.state.error).toBeGreaterThanOrEqual(0);
      expect(line.state.error).toBeLessThan(2 * primary);
    }
  });
});

describe('Bresenham — stepper mechanics', () => {
  it('steps exactly one pixel at a time', () => {
    const line = new Bresenham({ x0: 0, y0: 0, x1: 5, y1: 0 });
    expect(line.state.pixels).toHaveLength(1);
    line.step();
    expect(line.state.pixels).toHaveLength(2);
  });

  it('a degenerate line (single point) completes immediately', () => {
    const line = new Bresenham({ x0: 3, y0: 3, x1: 3, y1: 3 });
    const result = line.step();
    expect(result.done).toBe(true);
    expect(line.state.pixels).toEqual([{ x: 3, y: 3 }]);
  });

  it('exposes the error term as a plain number in state', () => {
    const line = new Bresenham({ x0: 0, y0: 0, x1: 8, y1: 3 });
    expect(typeof line.state.error).toBe('number');
  });

  it('further step() calls after completion are inert', () => {
    const line = new Bresenham({ x0: 0, y0: 0, x1: 2, y1: 0 });
    let result;
    do { result = line.step(); } while (!result.done);
    const pixelsAtDone = line.state.pixels.length;
    const again = line.step();
    expect(again.done).toBe(true);
    expect(again.events).toEqual([]);
    expect(line.state.pixels).toHaveLength(pixelsAtDone);
  });

  it('reset() returns to the first endpoint and replays identically', () => {
    const line = new Bresenham({ x0: 0, y0: 0, x1: 8, y1: 3 });
    const first = runToCompletion(line);
    line.reset();
    expect(line.state.pixels).toEqual([{ x: 0, y: 0 }]);
    const second = runToCompletion(line);
    expect(second).toEqual(first);
  });

  it('rejects non-integer endpoints', () => {
    expect(() => new Bresenham({ x0: 0.5, y0: 0, x1: 5, y1: 0 })).toThrow();
  });

  it('emits only structurally-cloneable events', () => {
    const line = new Bresenham({ x0: 0, y0: 0, x1: 5, y1: 2 });
    const events = [];
    let done = false;
    while (!done) {
      const result = line.step();
      events.push(...result.events);
      done = result.done;
    }
    expect(() => structuredClone(events)).not.toThrow();
    expect(events.length).toBeGreaterThan(0);
  });
});
