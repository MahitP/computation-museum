import { describe, it, expect } from 'vitest';
import { Board } from '../../src/exhibits/connect4/core/Board.js';

describe('Board (Connect4)', () => {
  it('starts empty, player 1 to move, no winner', () => {
    const board = new Board({ rows: 6, cols: 7 });
    expect(board.state.grid.flat().every((v) => v === 0)).toBe(true);
    expect(board.state.currentPlayer).toBe(1);
    expect(board.state.winner).toBeNull();
    expect(board.state.gameOver).toBe(false);
  });

  it('a drop lands on the lowest empty row of its column, via gravity', () => {
    const board = new Board({ rows: 6, cols: 7 });
    board.step(3);
    expect(board.state.grid[5][3]).toBe(1);
    board.step(3);
    expect(board.state.grid[4][3]).toBe(2);
  });

  it('alternates the current player after a non-winning drop', () => {
    const board = new Board({ rows: 6, cols: 7 });
    board.step(0);
    expect(board.state.currentPlayer).toBe(2);
    board.step(1);
    expect(board.state.currentPlayer).toBe(1);
  });

  it('detects a horizontal win and stops the game, exposing the winning cells', () => {
    const board = new Board({ rows: 6, cols: 7 });
    // 1 drops in cols 0,1,2,3 (bottom row); 2 drops elsewhere in between.
    board.step(0); // 1
    board.step(0); // 2
    board.step(1); // 1
    board.step(1); // 2
    board.step(2); // 1
    board.step(2); // 2
    board.step(3); // 1 -> wins on row 5, cols 0-3
    expect(board.state.winner).toBe(1);
    expect(board.state.gameOver).toBe(true);
    expect(board.state.winningCells).toEqual([
      { row: 5, col: 0 }, { row: 5, col: 1 }, { row: 5, col: 2 }, { row: 5, col: 3 },
    ]);
  });

  it('detects a vertical win', () => {
    const board = new Board({ rows: 6, cols: 7 });
    board.step(0); // 1
    board.step(1); // 2
    board.step(0); // 1
    board.step(1); // 2
    board.step(0); // 1
    board.step(1); // 2
    board.step(0); // 1 -> four in column 0
    expect(board.state.winner).toBe(1);
    expect(board.state.winningCells).toEqual([
      { row: 2, col: 0 }, { row: 3, col: 0 }, { row: 4, col: 0 }, { row: 5, col: 0 },
    ]);
  });

  it('throws when dropping into a full column', () => {
    const board = new Board({ rows: 6, cols: 7 });
    for (let i = 0; i < 6; i += 1) board.step(0);
    expect(() => board.step(0)).toThrow();
  });

  it('reset() clears the board, score-equivalent state, and events', () => {
    const board = new Board({ rows: 6, cols: 7 });
    board.step(0);
    board.reset();
    expect(board.state.grid.flat().every((v) => v === 0)).toBe(true);
    expect(board.state.currentPlayer).toBe(1);
    expect(board.events).toEqual([]);
  });

  it('emits a drop event per move and a win event once the game ends', () => {
    const board = new Board({ rows: 6, cols: 7 });
    board.step(0);
    let events = board.events;
    expect(events.some((e) => e.type === 'drop' && e.col === 0 && e.player === 1)).toBe(true);

    board.step(1);
    board.step(0);
    board.step(1);
    board.step(0);
    board.step(1);
    board.step(0); // wins vertically
    events = board.events;
    expect(events.some((e) => e.type === 'win' && e.player === 1)).toBe(true);
  });

  it('a move after the game is already won is a no-op', () => {
    const board = new Board({ rows: 6, cols: 7 });
    board.step(0);
    board.step(1);
    board.step(0);
    board.step(1);
    board.step(0);
    board.step(1);
    board.step(0); // 1 wins
    expect(board.state.winner).toBe(1);
    const result = board.step(2);
    expect(result.done).toBe(true);
    expect(result.events).toEqual([]);
    expect(board.state.grid[5][2]).toBe(0); // nothing was dropped
  });

  it('recognises a full, unwon board as a draw', () => {
    const board = new Board({ rows: 6, cols: 7 });
    // A genuine full-board draw (verified independently in WinScan.test.js
    // via the same search script), laid out directly except its top-left
    // cell of column 1, which is filled by the final, real drop below so
    // the game's own win/draw check runs on a natural move.
    const fixture = [
      [2, 0, 2, 2, 2, 1, 2],
      [1, 2, 2, 2, 1, 2, 1],
      [2, 1, 1, 1, 2, 2, 2],
      [2, 2, 2, 1, 2, 1, 1],
      [2, 1, 1, 2, 2, 2, 1],
      [1, 1, 1, 2, 1, 1, 1],
    ];
    for (let r = 0; r < 6; r += 1) {
      for (let c = 0; c < 7; c += 1) board._grid[r][c] = fixture[r][c];
    }
    const result = board.step(1); // player 1's turn; fixture[0][1] === 1
    expect(result.done).toBe(true);
    expect(board.state.winner).toBeNull();
    expect(board.state.draw).toBe(true);
    expect(board.state.gameOver).toBe(true);
  });

  it('events are structurally cloneable', () => {
    const board = new Board({ rows: 6, cols: 7 });
    board.step(0);
    expect(() => structuredClone(board.events)).not.toThrow();
  });

  it('exposes reset/step/state/events per the registry core contract', () => {
    const board = new Board({ rows: 6, cols: 7 });
    expect(typeof board.reset).toBe('function');
    expect(typeof board.step).toBe('function');
    expect(board.state).toBeDefined();
    expect(board.events).toBeDefined();
  });
});
