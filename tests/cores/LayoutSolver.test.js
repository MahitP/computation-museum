import { describe, it, expect } from 'vitest';
import { generateCandidates } from '../../src/exhibits/layoutSolver/core/Candidates.js';
import {
  minCellSize, aspectRatio, minGutter, mustFitInside,
} from '../../src/exhibits/layoutSolver/core/Constraints.js';
import { LayoutSolver } from '../../src/exhibits/layoutSolver/core/LayoutSolver.js';

const COLS = 3;
const ROWS = 3;
const GUTTER = 4;
const MIN_CELL = 20;
const SWEEP_TO = 150;

function buildSolver(viewport) {
  const candidates = generateCandidates({ cols: COLS, rows: ROWS, gutter: GUTTER, from: 1, to: SWEEP_TO });
  const constraints = [
    minCellSize(MIN_CELL),
    aspectRatio(1),
    minGutter(GUTTER),
    mustFitInside(viewport),
  ];
  return new LayoutSolver({ candidates, constraints, objective: (c) => c.cellSize });
}

function runToCompletion(solver) {
  const events = [];
  let done = false;
  let guard = 0;
  while (!done && guard < 10000) {
    const result = solver.step();
    events.push(...result.events);
    done = result.done;
    guard += 1;
  }
  return { state: solver.state, events, steps: guard };
}

describe('LayoutSolver — a stepper over declared constraints', () => {
  it('a viewport large enough admits a candidate satisfying every constraint', () => {
    const solver = buildSolver({ width: 200, height: 200 });
    const { state } = runToCompletion(solver);
    expect(state.best).not.toBeNull();
    expect(state.best.cellSize).toBeGreaterThanOrEqual(MIN_CELL);
  });

  it('an impossible viewport rejects every candidate and names the binding constraint', () => {
    // Too small for even the smallest legal cell (3*20 + 2*4 = 68) to fit.
    const solver = buildSolver({ width: 10, height: 10 });
    const { state, events } = runToCompletion(solver);

    expect(state.best).toBeNull();
    const rejected = events.filter((e) => e.type === 'rejected');
    expect(rejected.length).toBeGreaterThan(0);
    expect(rejected.every((e) => e.reasons.length > 0)).toBe(true);

    // cellSize 20 passes minCellSize/aspectRatio/minGutter on its own — the
    // *only* thing that can be killing it here is the viewport fit.
    const cell20 = rejected.find((e) => e.candidate.cellSize === 20);
    expect(cell20.reasons.map((r) => r.name)).toEqual(['mustFitInside']);
  });

  it('the selected layout satisfies every declared constraint, swept over a range of viewports', () => {
    for (let size = 60; size <= 300; size += 17) {
      const solver = buildSolver({ width: size, height: size });
      const constraints = [minCellSize(MIN_CELL), aspectRatio(1), minGutter(GUTTER), mustFitInside({ width: size, height: size })];
      const { state } = runToCompletion(solver);
      if (state.best === null) continue; // some small viewports in the sweep are legitimately impossible
      for (const c of constraints) {
        expect(c.check(state.best).pass).toBe(true);
      }
    }
  });

  it('a resize (re-running the same viewport) is deterministic', () => {
    const first = runToCompletion(buildSolver({ width: 180, height: 180 }));
    const second = runToCompletion(buildSolver({ width: 180, height: 180 }));
    expect(second.state.best).toEqual(first.state.best);
    expect(second.events).toEqual(first.events);
  });

  it('the solver terminates on every viewport in a swept range', () => {
    for (let size = 10; size <= 300; size += 23) {
      const solver = buildSolver({ width: size, height: size });
      const { steps } = runToCompletion(solver);
      expect(steps).toBeLessThanOrEqual(SWEEP_TO); // bounded by the candidate count
    }
  });

  it('selects the best admissible candidate by the stated objective, not merely the first admissible one', () => {
    const solver = buildSolver({ width: 200, height: 200 });
    const { state, events } = runToCompletion(solver);

    const firstAdmissible = events.find((e) => e.type === 'candidate' && e.admissible);
    expect(firstAdmissible.candidate.cellSize).toBeLessThan(state.best.cellSize);

    // 3*cellSize + 8 <= 200  =>  cellSize <= 64, and 64 is within the sweep.
    expect(state.best.cellSize).toBe(64);
  });

  it('emits candidate, rejected, and selected events with only cloneable payloads', () => {
    const solver = buildSolver({ width: 90, height: 90 });
    const { events } = runToCompletion(solver);
    expect(events.some((e) => e.type === 'candidate')).toBe(true);
    expect(events.some((e) => e.type === 'rejected')).toBe(true);
    expect(events.some((e) => e.type === 'selected')).toBe(true);
    expect(() => structuredClone(events)).not.toThrow();
  });

  it('reset() returns to the initial, unsolved state', () => {
    const solver = buildSolver({ width: 200, height: 200 });
    runToCompletion(solver);
    solver.reset();
    expect(solver.state.best).toBeNull();
    expect(solver.state.index).toBe(0);
    expect(solver.state.done).toBe(false);
  });
});
