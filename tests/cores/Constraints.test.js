import { describe, it, expect } from 'vitest';
import {
  minCellSize, aspectRatio, minGutter, mustFitInside,
} from '../../src/exhibits/layoutSolver/core/Constraints.js';

describe('Constraints — named pass/fail predicates over a candidate', () => {
  it('minCellSize passes at and above the threshold, fails below it', () => {
    const c = minCellSize(20);
    expect(c.name).toBe('minCellSize');
    expect(c.check({ cellWidth: 20, cellHeight: 20 }).pass).toBe(true);
    expect(c.check({ cellWidth: 19, cellHeight: 20 }).pass).toBe(false);
    expect(c.check({ cellWidth: 20, cellHeight: 19 }).pass).toBe(false);
  });

  it('aspectRatio passes within tolerance of the target, fails outside it', () => {
    const c = aspectRatio(1, 0.01);
    expect(c.check({ cellWidth: 20, cellHeight: 20 }).pass).toBe(true);
    expect(c.check({ cellWidth: 20, cellHeight: 25 }).pass).toBe(false);
  });

  it('minGutter passes at and above the threshold, fails below it', () => {
    const c = minGutter(4);
    expect(c.check({ gutter: 4 }).pass).toBe(true);
    expect(c.check({ gutter: 3 }).pass).toBe(false);
  });

  it('mustFitInside passes exactly at the viewport boundary, fails just past it', () => {
    const c = mustFitInside({ width: 200, height: 200 });
    expect(c.check({ totalWidth: 200, totalHeight: 200 }).pass).toBe(true);
    expect(c.check({ totalWidth: 201, totalHeight: 200 }).pass).toBe(false);
    expect(c.check({ totalWidth: 200, totalHeight: 201 }).pass).toBe(false);
  });

  it('every constraint reports a detail object alongside pass/fail', () => {
    const checks = [
      minCellSize(20).check({ cellWidth: 10, cellHeight: 10 }),
      aspectRatio(1).check({ cellWidth: 10, cellHeight: 20 }),
      minGutter(4).check({ gutter: 1 }),
      mustFitInside({ width: 10, height: 10 }).check({ totalWidth: 50, totalHeight: 50 }),
    ];
    for (const result of checks) {
      expect(result.pass).toBe(false);
      expect(result.detail).toBeDefined();
    }
  });
});
