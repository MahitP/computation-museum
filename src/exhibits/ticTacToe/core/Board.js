/**
 * Tic-Tac-Toe's board: three by three, whose turn it is, and who has won.
 *
 * Deliberately knows nothing about strategy. `Minimax` asks it for legal moves
 * and pushes hypothetical moves onto it during the search, which only works
 * because the board is cheap to copy and has no opinions of its own.
 */
export const X = 1;
export const O = -1;
export const EMPTY = 0;

/** The eight lines. Written out rather than generated — there are eight. */
export const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // rows
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // columns
  [0, 4, 8], [2, 4, 6], // diagonals
];

export class Board {
  constructor({ cells = null, turn = X } = {}) {
    this._cells = cells ? cells.slice() : new Array(9).fill(EMPTY);
    this._turn = turn;
  }

  /** A copy, so the search can explore without disturbing the caller's board. */
  clone() { return new Board({ cells: this._cells, turn: this._turn }); }

  get cells() { return this._cells.slice(); }
  get turn() { return this._turn; }

  at(index) { return this._cells[index]; }

  legalMoves() {
    const out = [];
    for (let i = 0; i < 9; i += 1) if (this._cells[i] === EMPTY) out.push(i);
    return out;
  }

  /**
   * Plays for whoever's turn it is. Returns false for an occupied or
   * out-of-range square, or once the game is already decided — a rejected move
   * rather than a thrown error, because the presenter's job is to say "no" to a
   * visitor, not to crash.
   */
  play(index) {
    if (!Number.isInteger(index) || index < 0 || index > 8) return false;
    if (this._cells[index] !== EMPTY) return false;
    if (this.winner() !== EMPTY || this.isFull()) return false;
    this._cells[index] = this._turn;
    this._turn = -this._turn;
    return true;
  }

  /** Undoes a move, for the search's benefit. */
  unplay(index) {
    if (this._cells[index] === EMPTY) return false;
    this._cells[index] = EMPTY;
    this._turn = -this._turn;
    return true;
  }

  /** X, O, or EMPTY for no winner yet. */
  winner() {
    for (const [a, b, c] of LINES) {
      const v = this._cells[a];
      if (v !== EMPTY && v === this._cells[b] && v === this._cells[c]) return v;
    }
    return EMPTY;
  }

  /** The three squares of the winning line, or null. */
  winningLine() {
    for (const line of LINES) {
      const [a, b, c] = line;
      const v = this._cells[a];
      if (v !== EMPTY && v === this._cells[b] && v === this._cells[c]) return line.slice();
    }
    return null;
  }

  isFull() { return this._cells.every((c) => c !== EMPTY); }
  isOver() { return this.winner() !== EMPTY || this.isFull(); }

  /** 'x', 'o', 'draw', or null while still running. */
  outcome() {
    const w = this.winner();
    if (w === X) return 'x';
    if (w === O) return 'o';
    return this.isFull() ? 'draw' : null;
  }

  reset() {
    this._cells = new Array(9).fill(EMPTY);
    this._turn = X;
    return this;
  }
}
