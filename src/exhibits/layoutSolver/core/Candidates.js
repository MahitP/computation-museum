/**
 * Generates candidate layouts for a `cols` x `rows` grid of square cells,
 * sweeping cell size from `from` to `to` in increasing order at a fixed
 * gutter. Increasing order matters for the exhibit's teaching point: small
 * candidates near the start of the sweep die against `minCellSize`, large
 * ones near the end die against `mustFitInside`, and the admissible
 * candidates sit in between — so the *best* admissible candidate (the
 * largest cell size that still fits) is never simply the first one the
 * solver finds admissible.
 */
export function generateCandidates({ cols, rows, gutter, from, to }) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) {
    throw new Error('Candidates: `from` must be an integer <= `to`');
  }

  const candidates = [];
  for (let cellSize = from; cellSize <= to; cellSize += 1) {
    candidates.push({
      cellSize,
      cellWidth: cellSize,
      cellHeight: cellSize,
      cols,
      rows,
      gutter,
      totalWidth: cols * cellSize + (cols - 1) * gutter,
      totalHeight: rows * cellSize + (rows - 1) * gutter,
    });
  }
  return candidates;
}
