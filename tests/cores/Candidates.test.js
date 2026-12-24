import { describe, it, expect } from 'vitest';
import { generateCandidates } from '../../src/exhibits/layoutSolver/core/Candidates.js';

describe('Candidates — generation', () => {
  it('sweeps cell size from `from` to `to` inclusive, in increasing order', () => {
    const candidates = generateCandidates({ cols: 3, rows: 3, gutter: 4, from: 5, to: 8 });
    expect(candidates.map((c) => c.cellSize)).toEqual([5, 6, 7, 8]);
  });

  it('computes totalWidth/totalHeight from cols/rows/cellSize/gutter', () => {
    const [candidate] = generateCandidates({ cols: 3, rows: 3, gutter: 4, from: 10, to: 10 });
    // 3 cells + 2 gutters: 3*10 + 2*4 = 38
    expect(candidate.totalWidth).toBe(38);
    expect(candidate.totalHeight).toBe(38);
  });

  it('supports non-square boards (different cols and rows)', () => {
    const [candidate] = generateCandidates({ cols: 4, rows: 2, gutter: 2, from: 10, to: 10 });
    expect(candidate.totalWidth).toBe(4 * 10 + 3 * 2);
    expect(candidate.totalHeight).toBe(2 * 10 + 1 * 2);
  });

  it('every candidate carries square cellWidth/cellHeight equal to cellSize', () => {
    const candidates = generateCandidates({ cols: 3, rows: 3, gutter: 4, from: 1, to: 5 });
    for (const c of candidates) {
      expect(c.cellWidth).toBe(c.cellSize);
      expect(c.cellHeight).toBe(c.cellSize);
    }
  });

  it('rejects an empty or inverted sweep range', () => {
    expect(() => generateCandidates({ cols: 3, rows: 3, gutter: 4, from: 10, to: 5 })).toThrow();
  });
});
