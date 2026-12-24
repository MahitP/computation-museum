import { describe, it, expect } from 'vitest';
import { Grid, generateMaze } from '../../src/exhibits/mazeExplorer/core/Grid.js';

describe('Grid', () => {
  it('exposes width/height and defaults every cell to open floor', () => {
    const grid = new Grid({ width: 3, height: 2 });
    expect(grid.width).toBe(3);
    expect(grid.height).toBe(2);
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 3; x += 1) expect(grid.isWall(x, y)).toBe(false);
    }
  });

  it('index() is row-major', () => {
    const grid = new Grid({ width: 4, height: 4 });
    expect(grid.index(0, 0)).toBe(0);
    expect(grid.index(3, 0)).toBe(3);
    expect(grid.index(0, 1)).toBe(4);
    expect(grid.index(2, 3)).toBe(14);
  });

  it('inBounds is exclusive of width/height and rejects negatives', () => {
    const grid = new Grid({ width: 3, height: 3 });
    expect(grid.inBounds(0, 0)).toBe(true);
    expect(grid.inBounds(2, 2)).toBe(true);
    expect(grid.inBounds(3, 0)).toBe(false);
    expect(grid.inBounds(0, 3)).toBe(false);
    expect(grid.inBounds(-1, 0)).toBe(false);
  });

  it('get()/isWall() reflect the supplied cells array', () => {
    const cells = [false, true, false, false];
    const grid = new Grid({ width: 2, height: 2, cells });
    expect(grid.get(1, 0)).toBe(true);
    expect(grid.isWall(1, 0)).toBe(true);
    expect(grid.isWall(0, 0)).toBe(false);
  });

  it('get() returns undefined out of bounds rather than throwing', () => {
    const grid = new Grid({ width: 2, height: 2 });
    expect(grid.get(5, 5)).toBeUndefined();
    expect(grid.isWall(5, 5)).toBe(false);
  });

  it('neighbours() excludes out-of-bounds and wall cells, in fixed up/right/down/left order', () => {
    // Open 3x3, centre cell (1,1) has all four neighbours available.
    const grid = new Grid({ width: 3, height: 3 });
    expect(grid.neighbours(1, 1)).toEqual([
      { x: 1, y: 0 }, // up
      { x: 2, y: 1 }, // right
      { x: 1, y: 2 }, // down
      { x: 0, y: 1 }, // left
    ]);
  });

  it('neighbours() at a corner only returns the two in-bounds directions', () => {
    const grid = new Grid({ width: 3, height: 3 });
    expect(grid.neighbours(0, 0)).toEqual([
      { x: 1, y: 0 }, // right
      { x: 0, y: 1 }, // down
    ]);
  });

  it('neighbours() never returns a wall cell', () => {
    const cells = [false, true, false, false, false, false, false, false, false];
    const grid = new Grid({ width: 3, height: 3, cells });
    // (1,0) is a wall, so from (0,0) only "down" should be returned, not "right".
    expect(grid.neighbours(0, 0)).toEqual([{ x: 0, y: 1 }]);
  });

  it('rejects a cells array of the wrong length', () => {
    expect(() => new Grid({ width: 2, height: 2, cells: [false] })).toThrow();
  });
});

describe('generateMaze', () => {
  it('is byte-identical across two generations with the same seed', () => {
    const a = generateMaze({ width: 12, height: 12, seed: 42 });
    const b = generateMaze({ width: 12, height: 12, seed: 42 });
    expect(a.grid.cells).toEqual(b.grid.cells);
    expect(a.start).toEqual(b.start);
    expect(a.goal).toEqual(b.goal);
  });

  it('produces different mazes for different seeds', () => {
    const a = generateMaze({ width: 12, height: 12, seed: 1 });
    const b = generateMaze({ width: 12, height: 12, seed: 2 });
    expect(a.grid.cells).not.toEqual(b.grid.cells);
  });

  it('never produces an unsolvable maze', () => {
    // Try enough seeds and sizes that generation getting solvability wrong
    // by construction (rather than by luck) would show up.
    for (let seed = 0; seed < 25; seed += 1) {
      const { grid, start, goal } = generateMaze({ width: 10, height: 10, seed });
      expect(isReachable(grid, start, goal)).toBe(true);
    }
  });

  it('places start at the top-left corner and goal at the bottom-right, both open', () => {
    const { grid, start, goal } = generateMaze({ width: 8, height: 8, seed: 7 });
    expect(start).toEqual({ x: 0, y: 0 });
    expect(goal).toEqual({ x: 7, y: 7 });
    expect(grid.isWall(start.x, start.y)).toBe(false);
    expect(grid.isWall(goal.x, goal.y)).toBe(false);
  });
});

/** Local BFS reachability check, independent of Search.js, for the maze-generation tests. */
function isReachable(grid, from, to) {
  const seen = new Set([grid.index(from.x, from.y)]);
  const queue = [from];
  let head = 0;
  while (head < queue.length) {
    const cell = queue[head];
    head += 1;
    if (cell.x === to.x && cell.y === to.y) return true;
    for (const n of grid.neighbours(cell.x, cell.y)) {
      const k = grid.index(n.x, n.y);
      if (!seen.has(k)) {
        seen.add(k);
        queue.push(n);
      }
    }
  }
  return false;
}
