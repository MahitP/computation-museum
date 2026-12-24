/**
 * Maze representation: a flat array of booleans, `true` meaning wall.
 *
 * Coordinates are (x, y) with x as column and y as row, both zero-based.
 * `neighbours` always visits in a fixed order (up, right, down, left) —
 * that fixed order is what makes Search's frontier order deterministic and
 * therefore testable exactly, not just "eventually correct".
 */

const DIRECTIONS = [
  { dx: 0, dy: -1 }, // up
  { dx: 1, dy: 0 }, // right
  { dx: 0, dy: 1 }, // down
  { dx: -1, dy: 0 }, // left
];

export class Grid {
  constructor({ width, height, cells }) {
    if (!Number.isInteger(width) || width < 1) throw new Error('Grid: width must be a positive integer');
    if (!Number.isInteger(height) || height < 1) throw new Error('Grid: height must be a positive integer');

    this.width = width;
    this.height = height;
    this.cells = cells ?? new Array(width * height).fill(false);

    if (this.cells.length !== width * height) {
      throw new Error(`Grid: cells length ${this.cells.length} does not match ${width}x${height}`);
    }
  }

  index(x, y) {
    return y * this.width + x;
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  /** Raw cell value (`true` = wall) at (x, y), or `undefined` if out of bounds. */
  get(x, y) {
    if (!this.inBounds(x, y)) return undefined;
    return this.cells[this.index(x, y)];
  }

  isWall(x, y) {
    return this.get(x, y) === true;
  }

  /** In-bounds, non-wall neighbours of (x, y), in fixed up/right/down/left order. */
  neighbours(x, y) {
    const result = [];
    for (const { dx, dy } of DIRECTIONS) {
      const nx = x + dx;
      const ny = y + dy;
      if (this.inBounds(nx, ny) && !this.isWall(nx, ny)) {
        result.push({ x: nx, y: ny });
      }
    }
    return result;
  }
}

/**
 * Deterministic 32-bit PRNG (mulberry32). Cores may not call Math.random(),
 * both because purity requires no hidden nondeterminism and because a
 * visitor must be able to regenerate byte-identical mazes from the same
 * seed to compare BFS against A* on equal footing.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace(array, rng) {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
}

/** Breadth-first reachability check used only during generation, to keep every maze solvable. */
function isReachable(grid, from, to) {
  const startKey = grid.index(from.x, from.y);
  const goalKey = grid.index(to.x, to.y);
  const seen = new Set([startKey]);
  const queue = [from];
  let head = 0;
  while (head < queue.length) {
    const cell = queue[head];
    head += 1;
    if (grid.index(cell.x, cell.y) === goalKey) return true;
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

const WALL_PROBABILITY = 0.35;

/**
 * Generates a seeded, deterministic maze. Start is the top-left corner,
 * goal the bottom-right corner.
 *
 * Approach: candidate cells (every cell but start/goal) are visited in a
 * seed-derived shuffled order; each is tentatively turned into a wall and
 * kept only if start can still reach goal afterwards. This guarantees a
 * generated maze is never unsolvable, by construction rather than by luck.
 */
export function generateMaze({ width, height, seed }) {
  const rng = mulberry32(seed);
  const start = { x: 0, y: 0 };
  const goal = { x: width - 1, y: height - 1 };

  const grid = new Grid({ width, height });

  const candidates = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((x === start.x && y === start.y) || (x === goal.x && y === goal.y)) continue;
      candidates.push({ x, y });
    }
  }
  shuffleInPlace(candidates, rng);

  for (const { x, y } of candidates) {
    if (rng() >= WALL_PROBABILITY) continue;
    const idx = grid.index(x, y);
    grid.cells[idx] = true;
    if (!isReachable(grid, start, goal)) {
      grid.cells[idx] = false;
    }
  }

  return { grid, start, goal };
}
