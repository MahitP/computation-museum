import { generateCandidates } from './Candidates.js';
import { minCellSize, minGutter, mustFitInside } from './Constraints.js';
import { LayoutSolver } from './LayoutSolver.js';

/**
 * The Layout Solver's stepping core.
 *
 * The tictactoe repository "manages board state using a 2D array while
 * dynamically resizing the interface to adapt to different window sizes." That
 * resize is a constraint problem, and this session is the problem made
 * steppable: the visitor turns a crank that changes the available viewport, and
 * every candidate cell size is then checked against the declared constraints
 * one at a time.
 *
 * The rejections are the teaching content, not a side effect. `Candidates`
 * sweeps cell size upward on purpose, so small candidates die against
 * `minCellSize`, large ones die against `mustFitInside`, and the admissible band
 * sits between them — which means the *best* candidate is never simply the first
 * admissible one the solver happens to reach.
 */

export const BOARD_COLS = 3;
export const BOARD_ROWS = 3;
export const GUTTER = 4;
export const MIN_CELL = 14;
export const CELL_SWEEP = { from: 6, to: 60 };

export const VIEWPORT_RANGE = { min: 60, max: 240 };
const DEFAULT_VIEWPORT = 160;

/** Largest cell wins — the honest objective for "adapt to the window". */
const objective = (candidate) => candidate.cellSize;

export class LayoutSession {
  constructor({ viewport = DEFAULT_VIEWPORT } = {}) {
    this._viewport = viewport;
    this._build();
  }

  _build() {
    const viewport = { width: this._viewport, height: this._viewport };
    this._constraints = [
      minCellSize(MIN_CELL),
      minGutter(GUTTER),
      mustFitInside(viewport),
    ];
    this._candidates = generateCandidates({
      cols: BOARD_COLS, rows: BOARD_ROWS, gutter: GUTTER, ...CELL_SWEEP,
    });
    this._solver = new LayoutSolver({
      candidates: this._candidates,
      constraints: this._constraints,
      objective,
    });
    this._lastRejection = null;
    this._admissible = 0;
    this._rejected = 0;
  }

  get viewport() { return this._viewport; }

  get constraintNames() { return this._constraints.map((c) => c.name); }

  /**
   * Changes the available viewport and restarts the solve from the first
   * candidate. It restarts rather than resuming because every constraint that
   * mentions the viewport now evaluates differently — carrying over a partial
   * result would mix verdicts from two different problems.
   */
  setViewport(next) {
    const clamped = Math.max(VIEWPORT_RANGE.min, Math.min(VIEWPORT_RANGE.max, Math.round(next)));
    this._viewport = clamped;
    this._build();
    return this.state;
  }

  reset() {
    this._build();
    return this.state;
  }

  get state() {
    const s = this._solver.state;
    return {
      viewport: this._viewport,
      index: s.index,
      total: s.total,
      best: s.best,
      done: s.done,
      admissible: this._admissible,
      rejected: this._rejected,
      // The most recent rejection's failing constraint, so the presenter can
      // name *why* a candidate died rather than only that it did.
      lastRejection: this._lastRejection,
      constraints: this.constraintNames,
      minCell: MIN_CELL,
      gutter: GUTTER,
      cols: BOARD_COLS,
      rows: BOARD_ROWS,
    };
  }

  get events() { return this._solver.events; }

  /** One candidate evaluated per step — never a batch, never a jump to the answer. */
  step() {
    if (this._solver.state.done) return { done: true, events: [] };
    const result = this._solver.step();
    for (const e of result.events) {
      if (e.type === 'candidate') {
        if (e.admissible) this._admissible += 1; else this._rejected += 1;
      }
      if (e.type === 'rejected') {
        this._lastRejection = {
          cellSize: e.candidate.cellSize,
          reasons: e.reasons.map((r) => ({ name: r.name, detail: r.detail })),
        };
      }
    }
    return result;
  }

  /** Runs to completion, capped so a malformed sweep fails fast rather than hanging. */
  run(maxSteps = 512) {
    let guard = 0;
    while (!this._solver.state.done && guard < maxSteps) { this.step(); guard += 1; }
    return this.state;
  }
}
