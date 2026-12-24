import { describe, it, expect } from 'vitest';
import {
  identity, translation, scaling, rotation, compose, apply,
} from '../../src/exhibits/graphics2d/core/Transform2D.js';

function closeToPoint(a, b, precision = 9) {
  expect(a.x).toBeCloseTo(b.x, precision);
  expect(a.y).toBeCloseTo(b.y, precision);
}

describe('Transform2D — matrix compose/apply', () => {
  it('identity leaves a point unchanged', () => {
    const p = { x: 3.5, y: -7.25 };
    expect(apply(identity(), p)).toEqual(p);
  });

  it('composing with identity is a no-op on the other matrix, on either side', () => {
    const m = compose(translation(2, 3), rotation(0.7));
    expect(compose(identity(), m)).toEqual(m);
    expect(compose(m, identity())).toEqual(m);
  });

  it('translation moves a point by exactly (tx, ty)', () => {
    const m = translation(5, -2);
    expect(apply(m, { x: 1, y: 1 })).toEqual({ x: 6, y: -1 });
  });

  it('scaling multiplies each axis independently', () => {
    const m = scaling(2, 3);
    expect(apply(m, { x: 4, y: 5 })).toEqual({ x: 8, y: 15 });
  });

  it('rotation by 90 degrees maps (1, 0) onto (0, 1)', () => {
    const m = rotation(Math.PI / 2);
    closeToPoint(apply(m, { x: 1, y: 0 }), { x: 0, y: 1 });
  });

  it('rotation by -90 degrees maps (1, 0) onto (0, -1)', () => {
    const m = rotation(-Math.PI / 2);
    closeToPoint(apply(m, { x: 1, y: 0 }), { x: 0, y: -1 });
  });

  it('compose applies the right-hand matrix first, then the left-hand one', () => {
    // Translate by (10, 0), then scale by 2: a point at the origin should
    // land at (20, 0), not (10, 0) — order matters, and this pins it down.
    const m = compose(scaling(2, 2), translation(10, 0));
    expect(apply(m, { x: 0, y: 0 })).toEqual({ x: 20, y: 0 });
  });

  it('composition is associative for a chain of translate/scale/rotate', () => {
    const a = translation(3, -4);
    const b = rotation(0.9);
    const c = scaling(1.5, 0.6);
    const left = compose(compose(a, b), c);
    const right = compose(a, compose(b, c));

    for (const p of [{ x: 1, y: 0 }, { x: -2, y: 5 }, { x: 0.3, y: -1.7 }]) {
      closeToPoint(apply(left, p), apply(right, p));
    }
  });

  it('a matrix composed with its inverse-by-construction (opposite translate) returns to start', () => {
    const there = translation(4, 9);
    const back = translation(-4, -9);
    const roundTrip = compose(back, there);
    closeToPoint(apply(roundTrip, { x: 11, y: -3 }), { x: 11, y: -3 });
  });
});
