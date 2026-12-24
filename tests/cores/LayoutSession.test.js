import { describe, it, expect } from 'vitest';
import {
  LayoutSession, VIEWPORT_RANGE, MIN_CELL, GUTTER, BOARD_COLS, BOARD_ROWS,
} from '../../src/exhibits/layoutSolver/core/LayoutSession.js';

const solved = (viewport) => {
  const s = new LayoutSession({ viewport });
  s.run();
  return s;
};

/** Recomputes a candidate's footprint independently of the core's own arithmetic. */
const footprint = (cellSize) => ({
  width: BOARD_COLS * cellSize + (BOARD_COLS - 1) * GUTTER,
  height: BOARD_ROWS * cellSize + (BOARD_ROWS - 1) * GUTTER,
});

describe('LayoutSession — the exhibit contract', () => {
  it('exposes reset, step, state and events', () => {
    const s = new LayoutSession();
    expect(typeof s.reset).toBe('function');
    expect(typeof s.step).toBe('function');
    expect(s.state).toBeTypeOf('object');
    expect(Array.isArray(s.events)).toBe(true);
  });

  it('produces a structurally cloneable state and event stream', () => {
    const s = new LayoutSession();
    s.step();
    expect(() => structuredClone(s.state)).not.toThrow();
    expect(() => structuredClone(s.events)).not.toThrow();
  });

  it('drains its event log so the same event is never delivered twice', () => {
    const s = new LayoutSession();
    s.step();
    expect(s.events.length).toBeGreaterThan(0);
    expect(s.events).toEqual([]);
  });
});

describe('LayoutSession — one candidate per step, never a jump to the answer', () => {
  it('advances the index by exactly one per step', () => {
    const s = new LayoutSession();
    expect(s.state.index).toBe(0);
    s.step();
    expect(s.state.index).toBe(1);
    s.step();
    expect(s.state.index).toBe(2);
  });

  it('emits exactly one candidate verdict per step', () => {
    const s = new LayoutSession();
    const { events } = s.step();
    expect(events.filter((e) => e.type === 'candidate')).toHaveLength(1);
  });

  it('reports done once, then stops emitting', () => {
    const s = new LayoutSession();
    s.run();
    expect(s.state.done).toBe(true);
    const after = s.step();
    expect(after.done).toBe(true);
    expect(after.events).toEqual([]);
  });

  it('has no selection until the sweep finishes', () => {
    const s = new LayoutSession({ viewport: 160 });
    s.step();
    // A best-so-far may exist, but the `selected` event — the exhibit's own
    // "this is the answer" moment — must not fire early.
    expect(s.events.some((e) => e.type === 'selected')).toBe(false);
  });
});

describe('LayoutSession — rejections name the failing constraint', () => {
  it('records a rejection with at least one named reason', () => {
    const s = new LayoutSession({ viewport: 160 });
    // The sweep starts below MIN_CELL, so the very first candidate must die.
    s.step();
    expect(s.state.lastRejection).not.toBeNull();
    expect(s.state.lastRejection.reasons.length).toBeGreaterThan(0);
    expect(typeof s.state.lastRejection.reasons[0].name).toBe('string');
  });

  it('rejects small candidates against the minimum cell size', () => {
    const s = new LayoutSession({ viewport: 160 });
    s.step(); // cellSize 6, below MIN_CELL 14
    const names = s.state.lastRejection.reasons.map((r) => r.name);
    expect(names.join(' ')).toMatch(/cell/i);
  });

  it('rejects large candidates against the viewport', () => {
    const s = solved(80);
    // The final rejection in a small viewport is a too-large candidate.
    const names = s.state.lastRejection.reasons.map((r) => r.name);
    expect(names.join(' ')).toMatch(/fit|inside|viewport/i);
  });

  it('counts admissible and rejected candidates, and they sum to the sweep', () => {
    const s = solved(160);
    expect(s.state.admissible + s.state.rejected).toBe(s.state.total);
  });

  it('finds both admissible and rejected candidates at a workable viewport', () => {
    const s = solved(160);
    // If either count were zero the exhibit would have nothing to teach: the
    // visitor must see candidates die *and* survive.
    expect(s.state.admissible).toBeGreaterThan(0);
    expect(s.state.rejected).toBeGreaterThan(0);
  });
});

describe('LayoutSession — the selected layout is correct, not merely admissible', () => {
  it('selects a layout satisfying every constraint, across a swept range', () => {
    for (let v = VIEWPORT_RANGE.min; v <= VIEWPORT_RANGE.max; v += 10) {
      const s = solved(v);
      if (s.state.best === null) continue; // impossible viewport, covered below
      const { cellSize } = s.state.best;
      const box = footprint(cellSize);
      expect(cellSize).toBeGreaterThanOrEqual(MIN_CELL);
      expect(box.width).toBeLessThanOrEqual(v);
      expect(box.height).toBeLessThanOrEqual(v);
    }
  });

  it('selects the largest admissible cell, not the first one found', () => {
    const s = solved(160);
    const { cellSize } = s.state.best;
    // One size larger must overflow the viewport, or a bigger cell was available
    // and the objective picked wrongly.
    const bigger = footprint(cellSize + 1);
    expect(bigger.width > 160 || bigger.height > 160).toBe(true);
  });

  it('terminates on every viewport in the range', () => {
    for (let v = VIEWPORT_RANGE.min; v <= VIEWPORT_RANGE.max; v += 5) {
      const s = new LayoutSession({ viewport: v });
      s.run();
      expect(s.state.done).toBe(true);
    }
  });

  it('reports no selection when no candidate can satisfy the constraints', () => {
    // Too small for MIN_CELL cells plus gutters to fit at all.
    const s = solved(VIEWPORT_RANGE.min);
    const smallest = footprint(MIN_CELL);
    if (smallest.width > VIEWPORT_RANGE.min) {
      expect(s.state.best).toBeNull();
      expect(s.state.admissible).toBe(0);
    }
  });
});

describe('LayoutSession — the crank recomputes', () => {
  it('clamps the viewport to its declared range', () => {
    const s = new LayoutSession();
    s.setViewport(-500);
    expect(s.state.viewport).toBe(VIEWPORT_RANGE.min);
    s.setViewport(99999);
    expect(s.state.viewport).toBe(VIEWPORT_RANGE.max);
  });

  it('restarts the solve rather than resuming a stale one', () => {
    const s = new LayoutSession({ viewport: 160 });
    s.step(); s.step(); s.step();
    expect(s.state.index).toBe(3);
    s.setViewport(200);
    expect(s.state.index).toBe(0);
    expect(s.state.done).toBe(false);
    expect(s.state.admissible).toBe(0);
    expect(s.state.rejected).toBe(0);
  });

  it('a larger viewport admits a larger cell', () => {
    const small = solved(120);
    const large = solved(220);
    expect(large.state.best.cellSize).toBeGreaterThan(small.state.best.cellSize);
  });

  it('is deterministic: the same viewport gives the same selection', () => {
    expect(solved(170).state.best).toEqual(solved(170).state.best);
  });
});
