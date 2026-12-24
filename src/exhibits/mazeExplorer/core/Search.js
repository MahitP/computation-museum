/**
 * One stepper, three strategies, over a Grid. The presenter drives it one
 * expansion at a time via step() and renders `state`/`events` — the core
 * never knows about frames or time.
 *
 * Heuristic note (load-bearing for the A* optimality claim this exhibit
 * teaches): `h` is Manhattan distance, |dx| + |dy|. On a 4-connected
 * uniform grid where every move costs exactly 1, Manhattan distance can
 * never overestimate the true remaining cost — it IS the true cost on an
 * open grid, and walls only ever make the true cost higher, never lower.
 * That admissibility is precisely why A* here is guaranteed to return a
 * shortest path (same length as BFS) while typically expanding fewer nodes.
 */

export const STRATEGY = { BFS: 'bfs', DFS: 'dfs', ASTAR: 'astar' };

function keyOf(cell) {
  return `${cell.x},${cell.y}`;
}

function cellFromKey(key) {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
}

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/**
 * Index of the open-set entry with the smallest f. Ties are broken by
 * smaller h — on an open grid, many cells along the same wavefront share an
 * equal f, and without this secondary key A* meanders sideways across the
 * whole wavefront just like BFS instead of heading at the goal, which would
 * quietly defeat the "A* expands fewer nodes" claim this exhibit teaches.
 */
function indexOfBestF(frontier) {
  let best = 0;
  for (let i = 1; i < frontier.length; i += 1) {
    const a = frontier[i];
    const b = frontier[best];
    if (a.f < b.f || (a.f === b.f && a.h < b.h)) best = i;
  }
  return best;
}

export class Search {
  constructor({ grid, start, goal, strategy }) {
    if (!Object.values(STRATEGY).includes(strategy)) {
      throw new Error(`Search: unknown strategy '${strategy}'`);
    }
    this.grid = grid;
    this.start = start;
    this.goal = goal;
    this.strategy = strategy;
    this.reset();
  }

  reset() {
    this._visited = new Set();
    this._cameFrom = new Map([[keyOf(this.start), null]]);
    this._gScore = new Map([[keyOf(this.start), 0]]);

    const h = this.strategy === STRATEGY.ASTAR ? manhattan(this.start, this.goal) : null;
    const f = h === null ? null : h;
    this._frontier = [{ cell: this.start, g: 0, h, f }];

    this._current = null;
    this._path = [];
    this._expansions = 0;
    this._done = false;
    this._events = [];

    return this.state;
  }

  get state() {
    return {
      visited: new Set(this._visited),
      frontier: this._frontier.map((n) => ({ ...n })),
      current: this._current,
      path: [...this._path],
      openSetSize: this._frontier.length,
      expansions: this._expansions,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  _popNext() {
    if (this.strategy === STRATEGY.BFS) return this._frontier.shift();
    if (this.strategy === STRATEGY.DFS) return this._frontier.pop();
    // A*: extract the open-set entry with smallest f.
    const idx = indexOfBestF(this._frontier);
    return this._frontier.splice(idx, 1)[0];
  }

  step() {
    if (this._done) return { done: true, events: [] };

    let node = null;
    // The open set can hold more than one entry for the same cell: two
    // not-yet-expanded frontier nodes can both discover a shared neighbour
    // before either of them is popped, and A*'s open set can additionally
    // hold a stale (superseded) entry for a cell whose gScore has since
    // improved. This loop, and the closed-set check inside it, is the only
    // thing standing between that and expanding the same cell twice —
    // remove the visited check and a converging pair of branches (or a
    // superseded A* entry) will each get expanded once, in full.
    while (this._frontier.length > 0) {
      const candidate = this._popNext();
      const key = keyOf(candidate.cell);
      if (this._visited.has(key)) continue;
      if (this._gScore.get(key) < candidate.g) continue; // stale A* entry
      node = candidate;
      break;
    }

    if (node === null) {
      this._done = true;
      const events = [{ type: 'exhausted' }];
      this._events.push(...events);
      return { done: true, events };
    }

    const key = keyOf(node.cell);
    this._visited.add(key); // the guard whose removal must break "no cell expanded twice"
    this._expansions += 1;
    this._current = node.cell;

    const events = [{ type: 'expand', cell: node.cell, g: node.g, h: node.h, f: node.f }];

    if (node.cell.x === this.goal.x && node.cell.y === this.goal.y) {
      this._path = this._buildPath(key);
      events.push({ type: 'goal', cell: node.cell });
      events.push({ type: 'path', cells: [...this._path] });
      this._done = true;
      this._events.push(...events);
      return { done: true, events };
    }

    for (const neighbour of this.grid.neighbours(node.cell.x, node.cell.y)) {
      const nKey = keyOf(neighbour);
      if (this._visited.has(nKey)) continue;

      const tentativeG = node.g + 1;

      if (this.strategy === STRATEGY.ASTAR) {
        const known = this._gScore.get(nKey);
        if (known !== undefined && tentativeG >= known) continue;
        this._gScore.set(nKey, tentativeG);
        this._cameFrom.set(nKey, key);
        const h = manhattan(neighbour, this.goal);
        const entry = { cell: neighbour, g: tentativeG, h, f: tentativeG + h };
        this._frontier.push(entry);
        events.push({ type: 'enqueue', cell: neighbour, g: entry.g, h: entry.h, f: entry.f });
      } else {
        // BFS/DFS deliberately keep no separate "already queued" set: a
        // cell may be pushed more than once if two frontier nodes share a
        // neighbour, and that is intentional — see the closed-set check in
        // step() above, which is what actually keeps each cell's expansion
        // singular.
        this._gScore.set(nKey, tentativeG);
        this._cameFrom.set(nKey, key);
        this._frontier.push({ cell: neighbour, g: tentativeG, h: null, f: null });
        events.push({ type: 'enqueue', cell: neighbour, g: tentativeG, h: null, f: null });
      }
    }

    this._events.push(...events);
    return { done: false, events };
  }

  _buildPath(goalKey) {
    const path = [];
    let key = goalKey;
    while (key !== null && key !== undefined) {
      path.push(cellFromKey(key));
      key = this._cameFrom.get(key);
    }
    return path.reverse();
  }
}
