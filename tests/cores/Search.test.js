import { describe, it, expect } from 'vitest';
import { Grid } from '../../src/exhibits/mazeExplorer/core/Grid.js';
import { Search, STRATEGY } from '../../src/exhibits/mazeExplorer/core/Search.js';

function openGrid(width, height) {
  return new Grid({ width, height });
}

function wallGrid(width, height, wallCoords) {
  const cells = new Array(width * height).fill(false);
  const grid = new Grid({ width, height, cells });
  for (const [x, y] of wallCoords) grid.cells[grid.index(x, y)] = true;
  return grid;
}

/** Runs a Search to completion, returning the final state and every event seen. */
function runToCompletion(search) {
  const events = [];
  let done = false;
  let guard = 0;
  while (!done && guard < 100000) {
    const result = search.step();
    events.push(...result.events);
    done = result.done;
    guard += 1;
  }
  return { state: search.state, events };
}

describe('Search — BFS', () => {
  it('finds a shortest path on a uniform open grid', () => {
    const grid = openGrid(5, 5);
    const start = { x: 0, y: 0 };
    const goal = { x: 4, y: 0 };
    const { state } = runToCompletion(new Search({ grid, start, goal, strategy: STRATEGY.BFS }));
    // Open grid, no diagonal moves: the true shortest path has exactly
    // manhattan(start, goal) + 1 cells.
    expect(state.path).toHaveLength(5);
    expect(state.path[0]).toEqual(start);
    expect(state.path.at(-1)).toEqual(goal);
  });
});

describe('Search — DFS', () => {
  it('finds a path, but not necessarily the shortest one', () => {
    const grid = openGrid(5, 5);
    const start = { x: 0, y: 0 };
    const goal = { x: 4, y: 0 };
    const bfs = runToCompletion(new Search({ grid, start, goal, strategy: STRATEGY.BFS }));
    const dfs = runToCompletion(new Search({ grid, start, goal, strategy: STRATEGY.DFS }));

    expect(dfs.state.path[0]).toEqual(start);
    expect(dfs.state.path.at(-1)).toEqual(goal);
    // DFS's fixed neighbour order sends it plunging down the left column
    // before it ever tries right, on this exact open grid — demonstrably
    // longer than BFS's shortest path, not merely "different".
    expect(dfs.state.path.length).toBeGreaterThan(bfs.state.path.length);
  });
});

describe('Search — A* optimality and efficiency', () => {
  it('finds a path of the same length as BFS (optimality under an admissible heuristic)', () => {
    // An open grid can't tell admissible apart from inadmissible — both
    // reach the goal optimally there. This specific wall layout was found
    // by brute-force search specifically because an inflated (x3) Manhattan
    // heuristic commits to an 11-cell detour that looks cheap early and
    // returns a 13-cell path here, while the true admissible heuristic
    // (and BFS) both find the real 11-cell shortest path. That makes this
    // grid an actual test of admissibility, not just of "A* runs".
    const grid = wallGrid(6, 6, [
      [3, 3], [4, 2], [0, 3], [1, 3], [4, 1], [1, 1], [2, 1], [4, 3], [5, 0],
    ]);
    const start = { x: 0, y: 0 };
    const goal = { x: 5, y: 5 };
    const bfs = runToCompletion(new Search({ grid, start, goal, strategy: STRATEGY.BFS }));
    const astar = runToCompletion(new Search({ grid, start, goal, strategy: STRATEGY.ASTAR }));
    expect(astar.state.path).toHaveLength(bfs.state.path.length);
  });

  it('expands strictly fewer nodes than BFS on an open grid with a distant goal', () => {
    const grid = openGrid(15, 15);
    const start = { x: 0, y: 0 };
    const goal = { x: 14, y: 14 };
    const bfs = runToCompletion(new Search({ grid, start, goal, strategy: STRATEGY.BFS }));
    const astar = runToCompletion(new Search({ grid, start, goal, strategy: STRATEGY.ASTAR }));

    // Same-length path (optimality holds here too) but A* touches far fewer cells.
    expect(astar.state.path).toHaveLength(bfs.state.path.length);
    expect(astar.state.expansions).toBeLessThan(bfs.state.expansions);
  });

  it('populates g/h/f on expand events for A*, but leaves them null for BFS', () => {
    const grid = openGrid(3, 3);
    const start = { x: 0, y: 0 };
    const goal = { x: 2, y: 2 };

    const astar = new Search({ grid, start, goal, strategy: STRATEGY.ASTAR });
    const { events: astarEvents } = runToCompletion(astar);
    const astarExpand = astarEvents.find((e) => e.type === 'expand' && e.cell.x === 0 && e.cell.y === 0);
    expect(astarExpand.g).toBe(0);
    expect(astarExpand.h).toBe(4);
    expect(astarExpand.f).toBe(4);

    const bfs = new Search({ grid, start, goal, strategy: STRATEGY.BFS });
    const { events: bfsEvents } = runToCompletion(bfs);
    const bfsExpand = bfsEvents.find((e) => e.type === 'expand');
    expect(bfsExpand.h).toBeNull();
    expect(bfsExpand.f).toBeNull();
  });
});

describe.each(Object.values(STRATEGY))('Search — shared behaviour (%s)', (strategy) => {
  it('returns exhausted with no path when the goal is unreachable', () => {
    // A wall of solid cells across the whole row y=1 seals off the goal below it.
    const grid = wallGrid(5, 5, [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1]]);
    const start = { x: 0, y: 0 };
    const goal = { x: 0, y: 4 };
    const { state, events } = runToCompletion(new Search({ grid, start, goal, strategy }));

    expect(state.path).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'exhausted' });
    expect(state.openSetSize).toBe(0);
  });

  it('returns a single-cell path immediately when start equals goal', () => {
    const grid = openGrid(3, 3);
    const cell = { x: 1, y: 1 };
    const search = new Search({ grid, start: cell, goal: cell, strategy });
    const result = search.step();

    expect(result.done).toBe(true);
    expect(search.state.path).toEqual([cell]);
  });

  it('never expands a wall cell', () => {
    // A wall column at x=1 with a single gap at y=1 forces the search
    // through a narrow corridor, so a bug that expanded walls would show up.
    const grid = wallGrid(5, 5, [[1, 0], [1, 2], [1, 3], [1, 4]]);
    const start = { x: 0, y: 0 };
    const goal = { x: 4, y: 4 };
    const { events } = runToCompletion(new Search({ grid, start, goal, strategy }));
    const expandedWallCells = events.filter((e) => e.type === 'expand' && grid.isWall(e.cell.x, e.cell.y));
    expect(expandedWallCells).toEqual([]);
    expect(events.some((e) => e.type === 'goal')).toBe(true);
  });

  it('never expands the same cell twice', () => {
    const grid = openGrid(6, 6);
    const start = { x: 0, y: 0 };
    const goal = { x: 5, y: 5 };
    const { events } = runToCompletion(new Search({ grid, start, goal, strategy }));
    const expandedKeys = events.filter((e) => e.type === 'expand').map((e) => `${e.cell.x},${e.cell.y}`);
    expect(new Set(expandedKeys).size).toBe(expandedKeys.length);
  });

  it('keeps openSetSize non-negative throughout, reaching zero when exhausted', () => {
    const grid = wallGrid(4, 4, [[0, 1], [1, 1], [2, 1], [3, 1]]);
    const start = { x: 0, y: 0 };
    const goal = { x: 0, y: 3 };
    const search = new Search({ grid, start, goal, strategy });

    let done = false;
    let guard = 0;
    while (!done && guard < 1000) {
      const result = search.step();
      expect(search.state.openSetSize).toBeGreaterThanOrEqual(0);
      done = result.done;
      guard += 1;
    }
    expect(search.state.openSetSize).toBe(0);
  });

  it('returns a contiguous path whose endpoints are exactly start and goal', () => {
    const grid = openGrid(6, 4);
    const start = { x: 0, y: 3 };
    const goal = { x: 5, y: 0 };
    const { state } = runToCompletion(new Search({ grid, start, goal, strategy }));

    expect(state.path[0]).toEqual(start);
    expect(state.path.at(-1)).toEqual(goal);
    for (let i = 1; i < state.path.length; i += 1) {
      const a = state.path[i - 1];
      const b = state.path[i];
      const stepDistance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      expect(stepDistance).toBe(1);
    }
  });

  it('reset() returns to the initial state and a re-run produces the identical event sequence', () => {
    const grid = openGrid(5, 5);
    const start = { x: 0, y: 0 };
    const goal = { x: 4, y: 4 };
    const search = new Search({ grid, start, goal, strategy });

    const first = runToCompletion(search);
    search.reset();
    expect(search.state.expansions).toBe(0);
    expect(search.state.visited.size).toBe(0);
    expect(search.state.path).toEqual([]);

    const second = runToCompletion(search);
    expect(second.events).toEqual(first.events);
  });

  it('emits only structurally-cloneable events', () => {
    const grid = openGrid(4, 4);
    const start = { x: 0, y: 0 };
    const goal = { x: 3, y: 3 };
    const { events } = runToCompletion(new Search({ grid, start, goal, strategy }));
    expect(() => structuredClone(events)).not.toThrow();
    expect(events.length).toBeGreaterThan(0);
  });
});
