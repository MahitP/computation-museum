/**
 * The declared constraints a candidate layout is checked against, each a
 * named predicate returning `{ pass, detail }` rather than a bare boolean —
 * `name` is what a visitor sees printed next to a rejected candidate, and
 * `detail` is the numbers that made it pass or fail.
 */

export function minCellSize(threshold) {
  return {
    name: 'minCellSize',
    check(candidate) {
      const pass = candidate.cellWidth >= threshold && candidate.cellHeight >= threshold;
      return { pass, detail: { threshold, cellWidth: candidate.cellWidth, cellHeight: candidate.cellHeight } };
    },
  };
}

/** Cell width and height must agree with `target` (width/height) within `tolerance`. */
export function aspectRatio(target, tolerance = 0.001) {
  return {
    name: 'aspectRatio',
    check(candidate) {
      const actual = candidate.cellWidth / candidate.cellHeight;
      const pass = Math.abs(actual - target) <= tolerance;
      return { pass, detail: { target, actual } };
    },
  };
}

export function minGutter(threshold) {
  return {
    name: 'minGutter',
    check(candidate) {
      const pass = candidate.gutter >= threshold;
      return { pass, detail: { threshold, gutter: candidate.gutter } };
    },
  };
}

/** The candidate's full footprint must fit within the viewport, in both dimensions. */
export function mustFitInside(viewport) {
  return {
    name: 'mustFitInside',
    check(candidate) {
      const pass = candidate.totalWidth <= viewport.width && candidate.totalHeight <= viewport.height;
      return {
        pass,
        detail: {
          viewport: { ...viewport },
          totalWidth: candidate.totalWidth,
          totalHeight: candidate.totalHeight,
        },
      };
    },
  };
}
