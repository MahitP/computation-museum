import { describe, it, expect } from 'vitest';
import { layoutReadoutRows, layoutReadout, readoutHeightFor } from '../../src/ui3d/ReadoutBoard.js';

describe('layoutReadoutRows — pure vertical row layout arithmetic', () => {
  it('returns an empty array for zero rows', () => {
    expect(layoutReadoutRows({ rowCount: 0, top: 1.0, rowSpacing: 0.1 })).toEqual([]);
  });

  it('the first row sits exactly at top', () => {
    const ys = layoutReadoutRows({ rowCount: 3, top: 1.0, rowSpacing: 0.12 });
    expect(ys[0]).toBeCloseTo(1.0, 10);
  });

  it('each successive row descends by exactly rowSpacing', () => {
    const ys = layoutReadoutRows({ rowCount: 4, top: 0.5, rowSpacing: 0.1 });
    const expected = [0.5, 0.4, 0.3, 0.2];
    ys.forEach((y, i) => expect(y).toBeCloseTo(expected[i], 10));
    for (let i = 1; i < ys.length; i += 1) {
      expect(ys[i - 1] - ys[i]).toBeCloseTo(0.1, 10);
    }
  });

  it('produces exactly rowCount entries', () => {
    expect(layoutReadoutRows({ rowCount: 7, top: 0, rowSpacing: 0.05 })).toHaveLength(7);
  });

  it('throws on a non-integer or negative rowCount', () => {
    expect(() => layoutReadoutRows({ rowCount: 1.5, top: 0, rowSpacing: 0.1 })).toThrow();
    expect(() => layoutReadoutRows({ rowCount: -1, top: 0, rowSpacing: 0.1 })).toThrow();
  });

  it('throws on a non-finite top', () => {
    expect(() => layoutReadoutRows({ rowCount: 1, top: NaN, rowSpacing: 0.1 })).toThrow();
    expect(() => layoutReadoutRows({ rowCount: 1, top: Infinity, rowSpacing: 0.1 })).toThrow();
  });

  it('throws on a non-positive rowSpacing', () => {
    expect(() => layoutReadoutRows({ rowCount: 1, top: 0, rowSpacing: 0 })).toThrow();
    expect(() => layoutReadoutRows({ rowCount: 1, top: 0, rowSpacing: -0.1 })).toThrow();
  });
});

/** One status line's rendered height: TYPE_SCALE.body (0.075) at line height 1.15. */
const STATUS = 0.075 * 1.15;
/** A row's rendered height, top-anchored at its y. */
const ROW = 0.075 * 1.15;

describe('layoutReadout', () => {
  /**
   * Every (height, rows) a presenter asks for today, read from their READOUT_HEIGHT /
   * LOWER_HEIGHT constants. The first three were audit-7's: the status line drawn
   * below the board at 0.50 (Graphics 2D, Layout Solver) and across its edge at 0.56
   * (Gesture Machine). Those three now ask for readoutHeightFor({ rowCount: 3 }),
   * 0.6475, and re-derive the panels above from it (aefd4e1).
   */
  const THREE_ROWS = readoutHeightFor({ rowCount: 3 });
  const CALLERS = [
    ['graphics2d', THREE_ROWS, 3], ['layoutSolver', THREE_ROWS, 3], ['gestureMachine', THREE_ROWS, 3],
    ['musicBox', 0.70, 3], ['telemetry', 1.02, 3], ['ticTacToe', 0.80, 3],
    ['blackjackTable', 0.72, 3], ['blackjackArchitecture', 0.72, 3], ['paintStudio', 0.5, 2],
  ];
  /** What those three asked for before, which the board had to grow. */
  const AUDIT_7 = [['graphics2d', 0.5, 3], ['layoutSolver', 0.5, 3], ['gestureMachine', 0.56, 3]];

  const inside = ({ height, statusY, rowYs, top }) => {
    expect(statusY).toBeGreaterThanOrEqual(-height / 2 - 1e-12);
    expect(statusY + STATUS).toBeLessThanOrEqual(height / 2);
    if (rowYs.length) expect(statusY + STATUS).toBeLessThanOrEqual(rowYs[rowYs.length - 1] - ROW + 1e-12);
    expect(top).toBeLessThanOrEqual(height / 2);
  };

  it('keeps every caller\'s status line on its board, below its last row', () => {
    for (const [id, height, rowCount] of CALLERS) {
      const laid = layoutReadout({ rowCount, height });
      inside(laid);
      expect(laid.height, id).toBeGreaterThanOrEqual(height);
    }
  });

  it('grows no caller\'s board now that every one asks for enough', () => {
    const grows = ([, height, rowCount]) => layoutReadout({ rowCount, height }).height > height + 1e-12;
    expect(CALLERS.filter(grows).map(([id]) => id)).toEqual([]);
    // The heights audit-7 found would still be grown, so the check can fail.
    expect(AUDIT_7.filter(grows).map(([id]) => id)).toEqual(['graphics2d', 'layoutSolver', 'gestureMachine']);
  });

  it('holds for any row count and any height asked for', () => {
    for (let rowCount = 0; rowCount <= 8; rowCount += 1) {
      for (let height = 0.2; height <= 1.4; height += 0.05) inside(layoutReadout({ rowCount, height }));
    }
  });

  it('puts the status line at its natural place on a board of exactly readoutHeightFor', () => {
    for (let rowCount = 0; rowCount <= 6; rowCount += 1) {
      const height = readoutHeightFor({ rowCount });
      const laid = layoutReadout({ rowCount, height });
      expect(laid.height).toBeCloseTo(height, 12);
      expect(laid.statusY).toBeCloseTo(-height / 2 + 0.05, 12);
    }
  });

  it('needs about 0.65 m for three rows', () => {
    expect(readoutHeightFor({ rowCount: 3 })).toBeCloseTo(0.6475, 9);
  });
});
