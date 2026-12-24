/**
 * Scanline polygon fill: for each integer row, find where the polygon's
 * edges cross that row and fill between pairs of crossings. This is the
 * from-scratch technique the connect4 repo's board claims to use for its
 * filled shapes, made inspectable one row at a time.
 *
 * Two standard conventions keep a convex polygon's fill exact — no gaps,
 * no double-filled pixel:
 *
 * 1. Each edge covers `[y0, y1)` — its lower vertex inclusive, upper
 *    vertex exclusive. A vertex shared by two edges then belongs to
 *    exactly one of them, so it is never counted twice and never missed.
 * 2. Every row is sampled at its vertical *centre* (`y + 0.5`), not at the
 *    integer edge, so a polygon vertex that lands exactly on an integer
 *    row can't make that row's crossing count ambiguous.
 *
 * Horizontal edges never produce a crossing (a horizontal edge can't be
 * "crossed" by a horizontal scanline) and are skipped entirely.
 */
export function computeSpans(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) {
    throw new Error('ScanlineFill: a polygon needs at least three vertices');
  }

  const edges = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const p1 = polygon[i];
    const p2 = polygon[(i + 1) % polygon.length];
    if (p1.y === p2.y) continue; // horizontal edges never cross a scanline
    const lower = p1.y < p2.y ? p1 : p2;
    const upper = p1.y < p2.y ? p2 : p1;
    edges.push({ y0: lower.y, y1: upper.y, x0: lower.x, slope: (upper.x - lower.x) / (upper.y - lower.y) });
  }

  if (edges.length === 0) return [];

  const ys = polygon.map((p) => p.y);
  const startY = Math.ceil(Math.min(...ys));
  const endY = Math.floor(Math.max(...ys));

  const spans = [];
  for (let y = startY; y <= endY; y += 1) {
    const scan = y + 0.5;
    const xs = [];
    for (const e of edges) {
      if (scan >= e.y0 && scan < e.y1) {
        xs.push(e.x0 + (scan - e.y0) * e.slope);
      }
    }
    xs.sort((a, b) => a - b);

    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xStart = Math.ceil(xs[i]);
      const xEnd = Math.floor(xs[i + 1]);
      if (xEnd >= xStart) spans.push({ y, xStart, xEnd });
    }
  }
  return spans;
}
