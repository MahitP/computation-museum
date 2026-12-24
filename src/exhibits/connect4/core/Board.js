/**
 * Connect4's board: gravity-fed columns and turn alternation. Win/draw
 * detection is delegated entirely to `WinScan` — this file owns the game's
 * bookkeeping (whose turn it is, where a disc lands), not the scanning
 * logic, so the four-directional sweep stays a single, independently
 * testable and independently animatable piece.
 */

import { WinScan } from './WinScan.js';

/** Runs a WinScan to completion, collecting every event it emits along the way. */
function runScan(grid) {
  const scan = new WinScan({ grid });
  const events = [];
  let result = scan.step();
  events.push(...result.events);
  while (!result.done) {
    result = scan.step();
    events.push(...result.events);
  }
  return { events, winner: scan.state.winner, winningCells: scan.state.winningCells };
}

export class Board {
  constructor({ rows = 6, cols = 7 } = {}) {
    if (!Number.isInteger(rows) || rows < 4) throw new Error('Board: rows must be an integer >= 4');
    if (!Number.isInteger(cols) || cols < 4) throw new Error('Board: cols must be an integer >= 4');
    this.rows = rows;
    this.cols = cols;
    this.reset();
  }

  reset() {
    this._grid = Array.from({ length: this.rows }, () => new Array(this.cols).fill(0));
    this._currentPlayer = 1;
    this._winner = null;
    this._winningCells = [];
    this._draw = false;
    this._events = [];
    return this.state;
  }

  get state() {
    return {
      grid: this._grid.map((row) => [...row]),
      currentPlayer: this._currentPlayer,
      winner: this._winner,
      winningCells: [...this._winningCells],
      draw: this._draw,
      gameOver: this._winner !== null || this._draw,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** The row a disc dropped into `col` would come to rest on, or -1 if the column is full. */
  _lowestEmptyRow(col) {
    for (let r = this.rows - 1; r >= 0; r -= 1) {
      if (this._grid[r][col] === 0) return r;
    }
    return -1;
  }

  _isFull() {
    return this._grid[0].every((v) => v !== 0);
  }

  step(col) {
    if (this._winner !== null || this._draw) return { done: true, events: [] };
    if (!Number.isInteger(col) || col < 0 || col >= this.cols) {
      throw new Error(`Board: column ${col} is out of range`);
    }

    const row = this._lowestEmptyRow(col);
    if (row === -1) throw new Error(`Board: column ${col} is full`);

    const player = this._currentPlayer;
    this._grid[row][col] = player;
    const events = [{ type: 'drop', row, col, player }];

    const { winner, winningCells } = runScan(this._grid);

    if (winner !== null) {
      this._winner = winner;
      this._winningCells = winningCells;
      events.push({ type: 'win', player: winner, cells: winningCells });
    } else if (this._isFull()) {
      this._draw = true;
      events.push({ type: 'draw' });
    } else {
      this._currentPlayer = player === 1 ? 2 : 1;
    }

    this._events.push(...events);
    return { done: this._winner !== null || this._draw, events };
  }
}
