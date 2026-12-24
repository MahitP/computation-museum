/**
 * 2D affine transforms as plain `{ a, b, c, d, e, f }` objects — the
 * canonical 2x3 matrix (the implicit third row is always [0, 0, 1]):
 *
 *   x' = a*x + c*y + e
 *   y' = b*x + d*y + f
 *
 * Plain fields, not a nested array, so a presenter can print the matrix
 * numerically without translating index positions — the transform dial
 * this exhibit shows the visitor is exactly this object's six fields.
 */

export function identity() {
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

export function translation(tx, ty) {
  return { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
}

export function scaling(sx, sy) {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

/** Counter-clockwise rotation by `theta` radians, in a y-up coordinate frame. */
export function rotation(theta) {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

/**
 * Composes two transforms so that `apply(compose(m1, m2), p)` equals
 * `apply(m1, apply(m2, p))` — m2 is applied first. This is standard 2x3
 * affine matrix multiplication (m1 * m2), with the implicit [0, 0, 1] row
 * folded in.
 */
export function compose(m1, m2) {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

/** Applies matrix `m` to point `{x, y}`, returning a new point. */
export function apply(m, point) {
  return {
    x: m.a * point.x + m.c * point.y + m.e,
    y: m.b * point.x + m.d * point.y + m.f,
  };
}
