/**
 * 2048's board: directional matrix traversal driving each tile toward the
 * edge it was pushed, merging equal adjacent tiles at most once per move.
 * The "at most once" half of that sentence is enforced by `LockMatrix`, not
 * by this file's own bookkeeping — see the comment on `slide` below for why
 * that separation is the whole point of the exhibit.
 */

import { LockMatrix } from './LockMatrix.js';

export const DIRECTIONS = ['left', 'right', 'up', 'down'];

/** Deterministic 32-bit PRNG (mulberry32) — cores may not call Math.random(). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LINE_AXIS = {
  left: { axis: 'row', reverse: false },
  right: { axis: 'row', reverse: true },
  up: { axis: 'col', reverse: false },
  down: { axis: 'col', reverse: true },
};

/** The ordered cell coordinates of one row/column, leading edge (index 0) first. */
function lineCoords(size, direction, lineIndex) {
  const { axis, reverse } = LINE_AXIS[direction];
  const coords = [];
  for (let i = 0; i < size; i += 1) {
    const pos = reverse ? size - 1 - i : i;
    coords.push(axis === 'row' ? { row: lineIndex, col: pos } : { row: pos, col: lineIndex });
  }
  return coords;
}

/**
 * Slides every line (row, for left/right; column, for up/down) toward its
 * leading edge, merging equal adjacent tiles in place directly on `grid`.
 *
 * This is the naive-but-common "gravity" traversal: each tile is walked one
 * step at a time toward index 0 of its line, either sliding into an empty
 * cell or, if it meets an equal, unlocked tile, merging into it. The check
 * against `lock` is load-bearing: without it, a tile born from a merge one
 * step ago (already sitting at the leading edge) would itself be eligible
 * to merge again with the *next* incoming tile, so [2, 2, 4] sliding left
 * would collapse to [8] instead of the correct [4, 4]. `lock` is what turns
 * "merge once" from a hope into a guarantee — try removing the `!lock.is
 * Locked(...)` half of the condition below and that exact test breaks.
 */
function slide(grid, size, direction, lock) {
  let scoreGained = 0;
  let moved = false;

  for (let lineIndex = 0; lineIndex < size; lineIndex += 1) {
    const coords = lineCoords(size, direction, lineIndex);
    for (let i = 1; i < coords.length; i += 1) {
      const { row: fr, col: fc } = coords[i];
      if (grid[fr][fc] === 0) continue;

      let pos = i;
      while (pos > 0) {
        const from = coords[pos];
        const to = coords[pos - 1];
        const fromVal = grid[from.row][from.col];
        const toVal = grid[to.row][to.col];

        if (toVal === 0) {
          grid[to.row][to.col] = fromVal;
          grid[from.row][from.col] = 0;
          moved = true;
          pos -= 1;
        } else if (
          toVal === fromVal
          && !lock.isLocked(to.row, to.col)
          && !lock.isLocked(from.row, from.col)
        ) {
          grid[to.row][to.col] = fromVal * 2;
          scoreGained += grid[to.row][to.col];
          grid[from.row][from.col] = 0;
          lock.lock(to.row, to.col);
          moved = true;
          break;
        } else {
          break;
        }
      }
    }
  }

  return { scoreGained, moved };
}

export class Board {
  constructor({ size = 4, seed = 1 } = {}) {
    if (!Number.isInteger(size) || size < 2) {
      throw new Error('Board: size must be an integer >= 2');
    }
    this.size = size;
    this.seed = seed;
    this._lock = new LockMatrix({ size });
    this.reset();
  }

  reset() {
    this._rng = mulberry32(this.seed);
    this._grid = Array.from({ length: this.size }, () => new Array(this.size).fill(0));
    this._lock.reset();
    this._score = 0;
    this._gameOver = false;
    this._events = [];
    this._spawnTile();
    this._spawnTile();
    return this.state;
  }

  get state() {
    return {
      grid: this._grid.map((row) => [...row]),
      size: this.size,
      score: this._score,
      gameOver: this._gameOver,
      lock: this._lock.snapshot,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  _emptyCells() {
    const cells = [];
    for (let r = 0; r < this.size; r += 1) {
      for (let c = 0; c < this.size; c += 1) {
        if (this._grid[r][c] === 0) cells.push({ row: r, col: c });
      }
    }
    return cells;
  }

  /** Places one new tile (2 with 90% probability, 4 with 10%) on a random empty cell. */
  _spawnTile() {
    const empties = this._emptyCells();
    if (empties.length === 0) return null;
    const { row, col } = empties[Math.floor(this._rng() * empties.length)];
    const value = this._rng() < 0.9 ? 2 : 4;
    this._grid[row][col] = value;
    return { row, col, value };
  }

  /** No empty cell and no adjacent equal pair in either axis: nothing left to do. */
  _computeGameOver() {
    for (let r = 0; r < this.size; r += 1) {
      for (let c = 0; c < this.size; c += 1) {
        if (this._grid[r][c] === 0) return false;
        if (c + 1 < this.size && this._grid[r][c] === this._grid[r][c + 1]) return false;
        if (r + 1 < this.size && this._grid[r][c] === this._grid[r + 1][c]) return false;
      }
    }
    return true;
  }

  step(direction) {
    if (this._gameOver) return { done: true, events: [] };
    if (!DIRECTIONS.includes(direction)) {
      throw new Error(`Board: unknown direction '${direction}'`);
    }

    this._lock.reset();
    const { scoreGained, moved } = slide(this._grid, this.size, direction, this._lock);
    this._score += scoreGained;

    const events = [{ type: 'move', direction, moved, scoreGained }];

    if (moved) {
      const spawned = this._spawnTile();
      if (spawned) events.push({ type: 'spawn', ...spawned });
    }

    if (this._computeGameOver()) {
      this._gameOver = true;
      events.push({ type: 'gameOver' });
    }

    this._events.push(...events);
    return { done: this._gameOver, events };
  }
}
