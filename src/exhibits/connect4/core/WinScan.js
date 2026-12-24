/**
 * The four directional scan lines: horizontal, vertical, and both diagonals.
 * Rather than special-casing "check only lines through the last drop" (the
 * usual optimisation), this stepper sweeps every possible four-in-a-row
 * window on the whole board, in a fixed order, one window per step — that
 * is what lets the presenter drive an actual sweeping light across the
 * board from the real scan, rather than faking the animation.
 */

export const SCAN_DIRECTIONS = [
  { name: 'horizontal', dr: 0, dc: 1 },
  { name: 'vertical', dr: 1, dc: 0 },
  { name: 'diagonal-down', dr: 1, dc: 1 }, // top-left to bottom-right, "\"
  { name: 'diagonal-up', dr: -1, dc: 1 }, // bottom-left to top-right, "/"
];

/** Every in-bounds four-cell window, for every direction, in a fixed sweep order. */
function buildWindows(rows, cols, connectN) {
  const windows = [];
  for (const dir of SCAN_DIRECTIONS) {
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const endRow = r + dir.dr * (connectN - 1);
        const endCol = c + dir.dc * (connectN - 1);
        if (endRow < 0 || endRow >= rows || endCol < 0 || endCol >= cols) continue;
        const cells = [];
        for (let i = 0; i < connectN; i += 1) {
          cells.push({ row: r + dir.dr * i, col: c + dir.dc * i });
        }
        windows.push({ direction: dir.name, cells });
      }
    }
  }
  return windows;
}

export class WinScan {
  constructor({ grid, connectN = 4 }) {
    if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0])) {
      throw new Error('WinScan: grid must be a non-empty 2D array');
    }
    this.grid = grid;
    this.rows = grid.length;
    this.cols = grid[0].length;
    this.connectN = connectN;
    this.reset();
  }

  reset() {
    this._windows = buildWindows(this.rows, this.cols, this.connectN);
    this._cursor = 0;
    this._winner = null;
    this._winningCells = [];
    this._done = false;
    this._events = [];
    return this.state;
  }

  get state() {
    return {
      cursor: this._cursor,
      totalWindows: this._windows.length,
      winner: this._winner,
      winningCells: [...this._winningCells],
      done: this._done,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  step() {
    if (this._done) return { done: true, events: [] };

    const window = this._windows[this._cursor];
    this._cursor += 1;

    const values = window.cells.map(({ row, col }) => this.grid[row][col]);
    const first = values[0];
    // 0 means empty: never a win, no matter how many empty cells line up.
    const isWin = first !== 0 && values.every((v) => v === first);

    const events = [{ type: 'scan', direction: window.direction, cells: window.cells }];

    if (isWin) {
      this._winner = first;
      this._winningCells = window.cells;
      this._done = true;
      events.push({ type: 'win', player: first, cells: window.cells });
    } else if (this._cursor >= this._windows.length) {
      this._done = true;
      events.push({ type: 'exhausted' });
    }

    this._events.push(...events);
    return { done: this._done, events };
  }
}
