/**
 * Pointer samples arrive sparse — a fast pointer move can drop a raw sample
 * every 20+ canvas units apart. `StrokeSampler` accumulates those raw
 * samples as they arrive; `interpolate` is the pure densifier that fills
 * the gaps between them so the stroke reads as a continuous line rather
 * than a dotted one. This is the source project's own advertised feature —
 * "freehand stroke interpolation" — made inspectable: raw samples and the
 * interpolated path are kept as two distinct arrays so a presenter can draw
 * them side by side.
 */

/**
 * The densifier's step for this easel, in canvas pixels: 1, at every brush width.
 *
 * It used to be 4, copied from the source project, whose brush was many pixels
 * wide. Here a stamp at the default width 3 covers only +/-1 px, so a 4 px step left
 * the "interpolated" stroke dotted: a stroke from x 14 to x 24 along row 10 painted
 * '######.######', a hole at x 19 (audit-6), at exactly the point the exhibit says
 * interpolation fixes it.
 *
 * Why not a step that grows with the brush, as audit-6 first suggested? `Rasterizer`
 * snaps each stamp to the nearest pixel before stamping, and that snap, not the
 * brush radius, decides whether two stamps meet: two points d apart snap to centres
 * up to d + 1 apart in each axis. Only d <= 1 keeps neighbouring centres at most one
 * pixel apart, so consecutive stamps always touch and the stroke is one piece at
 * every width. Measured with these cores over 3000 random strokes of 2 to 5 integer samples on the
 * 28x20 canvas, at each width 1-9, against the same stroke at a 1 px step:
 * - 4 broke 2627 of the 3000 width-3 strokes into separate pieces, and from width 6
 *   up still left 9.5 to 16.1 px of the average stroke unpainted;
 * - max(1, width - 1), the stamp's footprint, broke 14 strokes at width 5 and 12 at
 *   width 8, and from width 3 up left 12.7 to 25.6 px of the average stroke unpainted;
 * - the stamp's radius, max(1, floor((width - 1) / 2)), broke none, but from width 5
 *   up left 5.3 to 14.0 px unpainted.
 * A step twenty times finer (0.05) gains almost nothing over 1: neither breaks a
 * stroke, and at width 3 they leave 0.97 and 0.93 edge notches per stroke (an
 * unpainted pixel with three painted neighbours), where 4 left 5.98.
 * A 1 px step costs 34 points for the average stroke, against 10 to 18 at the radius
 * from width 5 up, which is nothing on a 560-pixel canvas. tests/cores/StrokeSampler.test.js holds the
 * default step to gap-free coverage at every width.
 */
export const STROKE_SPACING = 1;

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function assertPoint(point) {
  if (!point || !isFiniteNumber(point.x) || !isFiniteNumber(point.y)) {
    throw new Error('StrokeSampler: sample must be a finite {x, y} point');
  }
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Densifies `samples` so that no two consecutive points in the returned
 * path are further apart than `spacing`. Adjacent input samples that are
 * already within `spacing` of each other pass through untouched — this is
 * what keeps the densifier from inventing points nobody asked for.
 *
 * Each gapped segment is divided into `ceil(distance / spacing)` equal
 * steps, so every new point on that segment is exactly `distance / steps`
 * apart — which, by construction of `steps`, is always <= spacing. The
 * original endpoints are always emitted exactly, never approximated.
 */
export function interpolate(samples, spacing) {
  if (!isFiniteNumber(spacing) || spacing <= 0) {
    throw new Error('StrokeSampler: spacing must be a positive number');
  }
  if (samples.length === 0) return [];

  const path = [{ x: samples[0].x, y: samples[0].y }];
  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1];
    const curr = samples[i];
    const gap = distance(prev, curr);

    if (gap <= spacing) {
      path.push({ x: curr.x, y: curr.y });
      continue;
    }

    const steps = Math.ceil(gap / spacing);
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      path.push({
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
      });
    }
  }
  return path;
}

export class StrokeSampler {
  constructor() {
    this.reset();
  }

  reset() {
    this._samples = [];
    return this.samples;
  }

  get samples() {
    return this._samples.map((p) => ({ x: p.x, y: p.y }));
  }

  addSample(point) {
    assertPoint(point);
    this._samples.push({ x: point.x, y: point.y });
    return this.samples;
  }
}
