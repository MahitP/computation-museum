/**
 * The secondary lock matrix that makes the "merge once per move" rule
 * enforceable rather than aspirational: it is a parallel grid, one boolean
 * per board cell, that a merge must consult and set as it happens. A cell
 * that has already produced a merge this move is locked, so a later tile
 * sliding into it cannot merge with it again — without this, sliding
 * [2, 2, 4] left would merge the two 2s into a 4, and that fresh 4 would
 * immediately merge again with the existing 4, giving [8] instead of the
 * correct [4, 4].
 *
 * The presenter renders this grid directly as a bank of physical latches
 * above the board, so the mechanism is visible rather than merely described.
 */
export class LockMatrix {
  constructor({ size }) {
    if (!Number.isInteger(size) || size < 1) {
      throw new Error('LockMatrix: size must be a positive integer');
    }
    this.size = size;
    this.reset();
  }

  reset() {
    this._locked = Array.from({ length: this.size }, () => new Array(this.size).fill(false));
  }

  isLocked(row, col) {
    return this._locked[row][col];
  }

  lock(row, col) {
    this._locked[row][col] = true;
  }

  /** A plain, independent copy — mutating the matrix afterwards must not change a snapshot already taken. */
  get snapshot() {
    return this._locked.map((row) => [...row]);
  }
}
