import { describe, it, expect } from 'vitest';
import { WinScan } from '../../src/exhibits/connect4/core/WinScan.js';

/** Builds a 6x7 grid (rows x cols, 0 = empty) from an array of row strings, using
 * '.' for empty, '1'/'2' for a player's disc. */
function grid(rows) {
  return rows.map((row) => row.split('').map((ch) => (ch === '.' ? 0 : Number(ch))));
}

/** Runs step() to completion, collecting every event in order. */
function runToCompletion(scan) {
  const events = [];
  let done = false;
  let guard = 0;
  while (!done) {
    const result = scan.step();
    events.push(...result.events);
    done = result.done;
    guard += 1;
    if (guard > 10000) throw new Error('runToCompletion: scan never finished');
  }
  return events;
}

describe('WinScan', () => {
  it('detects a horizontal win touching the left edge', () => {
    const g = grid([
      '.......',
      '.......',
      '.......',
      '.......',
      '.......',
      '1111...',
    ]);
    const scan = new WinScan({ grid: g });
    runToCompletion(scan);
    expect(scan.state.winner).toBe(1);
    expect(scan.state.winningCells).toEqual([
      { row: 5, col: 0 }, { row: 5, col: 1 }, { row: 5, col: 2 }, { row: 5, col: 3 },
    ]);
  });

  it('detects a horizontal win touching the right edge', () => {
    const g = grid([
      '.......',
      '.......',
      '.......',
      '.......',
      '.......',
      '...2222',
    ]);
    const scan = new WinScan({ grid: g });
    runToCompletion(scan);
    expect(scan.state.winner).toBe(2);
    expect(scan.state.winningCells).toEqual([
      { row: 5, col: 3 }, { row: 5, col: 4 }, { row: 5, col: 5 }, { row: 5, col: 6 },
    ]);
  });

  it('detects a vertical win touching the bottom edge', () => {
    const g = grid([
      '.......',
      '.......',
      '1......',
      '1......',
      '1......',
      '1......',
    ]);
    const scan = new WinScan({ grid: g });
    runToCompletion(scan);
    expect(scan.state.winner).toBe(1);
    expect(scan.state.winningCells).toEqual([
      { row: 2, col: 0 }, { row: 3, col: 0 }, { row: 4, col: 0 }, { row: 5, col: 0 },
    ]);
  });

  it('detects a downward diagonal win (top-left to bottom-right)', () => {
    const g = grid([
      '2......',
      '.2.....',
      '..2....',
      '...2...',
      '.......',
      '.......',
    ]);
    const scan = new WinScan({ grid: g });
    runToCompletion(scan);
    expect(scan.state.winner).toBe(2);
    expect(scan.state.winningCells).toEqual([
      { row: 0, col: 0 }, { row: 1, col: 1 }, { row: 2, col: 2 }, { row: 3, col: 3 },
    ]);
  });

  it('detects an upward diagonal win (bottom-left to top-right)', () => {
    const g = grid([
      '.......',
      '.......',
      '...1...',
      '..1....',
      '.1.....',
      '1......',
    ]);
    const scan = new WinScan({ grid: g });
    runToCompletion(scan);
    expect(scan.state.winner).toBe(1);
    expect(scan.state.winningCells).toEqual([
      { row: 5, col: 0 }, { row: 4, col: 1 }, { row: 3, col: 2 }, { row: 2, col: 3 },
    ]);
  });

  it('an upward diagonal touching the top-right corner is still found', () => {
    const g = grid([
      '......1',
      '.....1.',
      '....1..',
      '...1...',
      '.......',
      '.......',
    ]);
    const scan = new WinScan({ grid: g });
    runToCompletion(scan);
    expect(scan.state.winner).toBe(1);
    expect(scan.state.winningCells).toEqual([
      { row: 3, col: 3 }, { row: 2, col: 4 }, { row: 1, col: 5 }, { row: 0, col: 6 },
    ]);
  });

  it('reports no winner on a near-miss (three in a row, blocked by the opponent)', () => {
    const g = grid([
      '.......',
      '.......',
      '.......',
      '.......',
      '.......',
      '1112...',
    ]);
    const scan = new WinScan({ grid: g });
    const events = runToCompletion(scan);
    expect(scan.state.winner).toBeNull();
    expect(events.some((e) => e.type === 'win')).toBe(false);
    expect(events.some((e) => e.type === 'exhausted')).toBe(true);
  });

  it('reports no winner on a three-in-a-row with an empty gap (not four in a row)', () => {
    const g = grid([
      '.......',
      '.......',
      '.......',
      '.......',
      '.......',
      '111.1..',
    ]);
    const scan = new WinScan({ grid: g });
    runToCompletion(scan);
    expect(scan.state.winner).toBeNull();
  });

  it('reports a full board with no four-in-a-row as exhausted, no winner (a draw)', () => {
    // A genuine full-board draw: verified by running WinScan itself over
    // this exact grid (see the search script this fixture was pulled from)
    // rather than hand-picking a pattern and assuming it has no run of four.
    // A naive checkerboard was tried first and rejected here for exactly
    // that reason — its diagonals turned out to be constant-valued.
    const g = grid([
      '2122212',
      '1222121',
      '2111222',
      '2221211',
      '2112221',
      '1112111',
    ]);
    const scan = new WinScan({ grid: g });
    const events = runToCompletion(scan);
    expect(scan.state.winner).toBeNull();
    expect(scan.state.winningCells).toEqual([]);
    expect(events.some((e) => e.type === 'exhausted')).toBe(true);
  });

  it('exposes the scan progression as events: one scan event per window examined', () => {
    const g = grid([
      '.......',
      '.......',
      '.......',
      '.......',
      '.......',
      '1111...',
    ]);
    const scan = new WinScan({ grid: g });
    const events = runToCompletion(scan);
    const scanEvents = events.filter((e) => e.type === 'scan');
    expect(scanEvents.length).toBeGreaterThan(0);
    expect(scanEvents.every((e) => Array.isArray(e.cells) && e.cells.length === 4)).toBe(true);
  });

  it('reset() replays the identical event sequence', () => {
    const g = grid([
      '.......',
      '.......',
      '.......',
      '.......',
      '.......',
      '1111...',
    ]);
    const scan = new WinScan({ grid: g });
    const first = runToCompletion(scan);
    scan.reset();
    const second = runToCompletion(scan);
    expect(second).toEqual(first);
  });

  it('every event is structurally cloneable', () => {
    const g = grid([
      '.......',
      '.......',
      '.......',
      '.......',
      '.......',
      '1111...',
    ]);
    const scan = new WinScan({ grid: g });
    const events = runToCompletion(scan);
    expect(() => structuredClone(events)).not.toThrow();
  });

  it('exposes reset/step/state/events per the registry core contract', () => {
    const g = grid(['.......', '.......', '.......', '.......', '.......', '.......']);
    const scan = new WinScan({ grid: g });
    expect(typeof scan.reset).toBe('function');
    expect(typeof scan.step).toBe('function');
    expect(scan.state).toBeDefined();
    expect(scan.events).toBeDefined();
  });
});
