import { describe, it, expect } from 'vitest';
import { Board } from '../../src/exhibits/game2048/core/Board.js';

/** Lays out an exact grid (row-major, 0 = empty) onto a fresh board, bypassing spawn. */
function layout(board, rows) {
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < rows[r].length; c += 1) {
      board._grid[r][c] = rows[r][c];
    }
  }
}

describe('Board (2048)', () => {
  it('the merge-once invariant: [2,2,4] slid left becomes [4,4], not [8]', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 2, 4, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    board.step('left');
    expect(board.state.grid[0].slice(0, 2)).toEqual([4, 4]);
    expect(board.state.grid[0].slice(2)).toEqual([0, 0]);
  });

  it('merge-once invariant holds moving right', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [0, 4, 2, 2],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    board.step('right');
    expect(board.state.grid[0].slice(2)).toEqual([4, 4]);
    expect(board.state.grid[0].slice(0, 2)).toEqual([0, 0]);
  });

  it('merge-once invariant holds moving up (column)', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 0, 0, 0],
      [2, 0, 0, 0],
      [4, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    board.step('up');
    expect([board.state.grid[0][0], board.state.grid[1][0]]).toEqual([4, 4]);
    expect([board.state.grid[2][0], board.state.grid[3][0]]).toEqual([0, 0]);
  });

  it('merge-once invariant holds moving down (column)', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [0, 0, 0, 0],
      [4, 0, 0, 0],
      [2, 0, 0, 0],
      [2, 0, 0, 0],
    ]);
    board.step('down');
    expect([board.state.grid[2][0], board.state.grid[3][0]]).toEqual([4, 4]);
    expect([board.state.grid[0][0], board.state.grid[1][0]]).toEqual([0, 0]);
  });

  it('score accumulates by the merged tile value, once per merge', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 2, 4, 4],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    board.step('left');
    // [2,2,4,4] -> [4,8], score = 4 + 8 = 12.
    expect(board.state.score).toBe(12);
  });

  it('a move that changes nothing does not award score and does not spawn a tile', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 4, 8, 16],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    const before = board.state.grid.flat().filter((v) => v !== 0).length;
    board.step('left'); // already fully slid left, no merges possible
    const after = board.state.grid.flat().filter((v) => v !== 0).length;
    expect(board.state.score).toBe(0);
    expect(after).toBe(before); // no new tile spawned
  });

  it('spawns exactly one new tile (value 2 or 4) after a move that changes the board', () => {
    const board = new Board({ size: 4, seed: 7 });
    layout(board, [
      [0, 0, 0, 2],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    board.step('left');
    const filled = board.state.grid.flat().filter((v) => v !== 0);
    expect(filled).toHaveLength(2); // the slid 2, plus one spawn
    const spawnEvent = board.events.find((e) => e.type === 'spawn');
    expect(spawnEvent).toBeDefined();
    expect([2, 4]).toContain(spawnEvent.value);
  });

  it('reset() seeds exactly two starting tiles', () => {
    const board = new Board({ size: 4, seed: 3 });
    const filled = board.state.grid.flat().filter((v) => v !== 0);
    expect(filled).toHaveLength(2);
  });

  it('the same seed reproduces the identical starting board and the identical spawn after the same move', () => {
    const a = new Board({ size: 4, seed: 99 });
    const b = new Board({ size: 4, seed: 99 });
    expect(a.state.grid).toEqual(b.state.grid);

    layout(a, [[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
    layout(b, [[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
    a.step('left');
    b.step('left');
    expect(a.state.grid).toEqual(b.state.grid);
  });

  it('a different seed can produce a different starting board', () => {
    const a = new Board({ size: 4, seed: 1 });
    const b = new Board({ size: 4, seed: 2 });
    expect(a.state.grid).not.toEqual(b.state.grid);
  });

  it('detects game over when the board is full with no possible merges', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
    ]);
    // A move in any direction changes nothing on this checkerboard, so no
    // spawn occurs and gameOver must already be recognised.
    board.step('left');
    expect(board.state.gameOver).toBe(true);
  });

  it('is not game over when the board is full but a merge is still possible', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 2, 4, 2],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
    ]);
    expect(board.state.gameOver).toBe(false);
  });

  it('is not game over as long as an empty cell remains', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 0],
    ]);
    expect(board.state.gameOver).toBe(false);
  });

  it('rejects an unknown direction', () => {
    const board = new Board({ size: 4, seed: 1 });
    expect(() => board.step('sideways')).toThrow();
  });

  it('exposes the lock state in `state`, latched only on cells that merged this move', () => {
    const board = new Board({ size: 4, seed: 1 });
    layout(board, [
      [2, 2, 4, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    board.step('left');
    expect(board.state.lock[0][0]).toBe(true); // the cell the merge landed on
    expect(board.state.lock[0][1]).toBe(false);
  });

  it('reset() returns the board to its initial state and clears events', () => {
    const board = new Board({ size: 4, seed: 5 });
    layout(board, [[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
    board.step('left');
    board.reset();
    expect(board.events).toEqual([]);
    expect(board.state.score).toBe(0);
    expect(board.state.gameOver).toBe(false);
  });

  it('events are structurally cloneable', () => {
    const board = new Board({ size: 4, seed: 5 });
    layout(board, [[2, 2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
    board.step('left');
    expect(() => structuredClone(board.events)).not.toThrow();
  });

  it('exposes reset/step/state/events per the registry core contract', () => {
    const board = new Board({ size: 4, seed: 1 });
    expect(typeof board.reset).toBe('function');
    expect(typeof board.step).toBe('function');
    expect(board.state).toBeDefined();
    expect(board.events).toBeDefined();
  });
});
