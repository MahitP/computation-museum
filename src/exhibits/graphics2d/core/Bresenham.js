/**
 * Bresenham's line algorithm as a genuine stepper: one pixel plotted per
 * `step()`. The decision variable — the "error term" — is the whole
 * algorithm: its value against a fixed threshold is the only thing that
 * decides whether the minor axis advances on a given pixel, which is what
 * lets an all-integer loop draw a line without ever computing a slope as
 * a floating-point division.
 *
 * Generalized to every octant via a `primary` axis (whichever of dx/dy has
 * the larger magnitude — it advances by one every step) and a `secondary`
 * axis (advances only when the error term crosses a threshold), plus
 * independent signs for x and y.
 *
 * Symmetry note (load-bearing — this is what makes the "same line whether
 * you draw it start-to-end or end-to-start" claim true): the textbook
 * error term (`2*secondary - primary`, step when `error > 0`) is *not*
 * symmetric under endpoint swap — at an exact tie (the true line passing
 * through a pixel-boundary midpoint) it resolves the tie differently
 * depending on which endpoint the walk started from, so a line from A to
 * B and the same line from B to A can disagree on one pixel. This
 * implementation instead keeps the error term non-negative and biased by
 * `primary` (`error` starts at `primary`, advances by `2*secondary` toward
 * a `2*primary` threshold), which makes every step equivalent to rounding
 * the true line to the nearest pixel with a fixed, direction-independent
 * tie rule — verified by brute-force comparison against that direct
 * rounding, and against the reversed-endpoint walk, over several thousand
 * line configurations (see Bresenham.test.js).
 */
export class Bresenham {
  constructor({ x0, y0, x1, y1 }) {
    for (const [name, v] of [['x0', x0], ['y0', y0], ['x1', x1], ['y1', y1]]) {
      if (!Number.isInteger(v)) throw new Error(`Bresenham: ${name} must be an integer, got ${v}`);
    }
    this.x0 = x0;
    this.y0 = y0;
    this.x1 = x1;
    this.y1 = y1;
    this.reset();
  }

  reset() {
    const dx = this.x1 - this.x0;
    const dy = this.y1 - this.y0;
    const sx = dx >= 0 ? 1 : -1;
    const sy = dy >= 0 ? 1 : -1;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);

    this._steep = ady > adx;
    this._primary = this._steep ? ady : adx;
    this._secondary = this._steep ? adx : ady;
    // The secondary axis's own direction of travel (+1 or -1); the primary
    // axis's direction is independent and just advances every step.
    this._dirSign = this._steep ? sx : sy;
    this._primarySign = this._steep ? sy : sx;

    this._error = this._primary; // round-half-up bias, not the textbook 2*secondary-primary
    this._x = this.x0;
    this._y = this.y0;
    this._i = 0;
    this._done = this._primary === 0;
    this._events = [];
    this._pixels = [{ x: this._x, y: this._y }];
    return this.state;
  }

  get state() {
    return {
      x: this._x,
      y: this._y,
      error: this._error,
      i: this._i,
      total: this._primary,
      done: this._done,
      pixels: [...this._pixels],
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** Plots exactly one new pixel, advancing the error term first — the algorithm's core step. */
  step() {
    if (this._done) return { done: true, events: [] };

    this._error += 2 * this._secondary * this._dirSign;
    if (this._dirSign > 0) {
      if (this._error >= 2 * this._primary) {
        this._error -= 2 * this._primary;
        if (this._steep) this._x += this._dirSign; else this._y += this._dirSign;
      }
    } else if (this._error < 0) {
      this._error += 2 * this._primary;
      if (this._steep) this._x += this._dirSign; else this._y += this._dirSign;
    }
    if (this._steep) this._y += this._primarySign; else this._x += this._primarySign;

    this._i += 1;
    const pixel = { x: this._x, y: this._y };
    this._pixels.push(pixel);

    const done = this._i >= this._primary;
    this._done = done;
    const events = [{ type: 'plot', x: pixel.x, y: pixel.y, error: this._error }];
    if (done) events.push({ type: 'complete' });
    this._events.push(...events);
    return { done, events };
  }
}
