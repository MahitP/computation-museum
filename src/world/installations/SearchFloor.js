import * as THREE from 'three';
import { generateMaze } from '../../exhibits/mazeExplorer/core/Grid.js';
import { Search, STRATEGY } from '../../exhibits/mazeExplorer/core/Search.js';
import { PALETTE } from '../build/Materials.js';

const CELL = 0.8;
const GAP = 0.035;
const RISE = 0.85;
/** Walls are flush with the floor this close to the visitor, and full height this far. */
const NEAR = 1.7;
const FAR = 4.4;
const STEPS_PER_SECOND = 48;
const HOLD_SECONDS = 2.6;

const COLOUR = {
  open: new THREE.Color(0x1b4a56),
  wall: new THREE.Color(PALETTE.porcelain),
  seen: new THREE.Color(0x3d88a3),
  edge: new THREE.Color(0xb9e0ea),
  path: new THREE.Color(PALETTE.amber),
};

/** How high a wall stands with the visitor `d` metres off: it lies down as they come. Pure. */
export function wallHeight(d) {
  const t = Math.min(1, Math.max(0, (d - NEAR) / (FAR - NEAR)));
  return RISE * t * t * (3 - 2 * t);
}

/** The cells joined to `from`, as a Set of indices. Pure. */
export function joined(grid, from) {
  const seen = new Set([grid.index(from.x, from.y)]);
  const queue = [from];
  while (queue.length > 0) {
    const cell = queue.pop();
    for (const n of grid.neighbours(cell.x, cell.y)) {
      const i = grid.index(n.x, n.y);
      if (!seen.has(i)) { seen.add(i); queue.push(n); }
    }
  }
  return seen;
}

/**
 * The Algorithms room's floor: a maze as wide as the room, whose walls sink out of the
 * visitor's way, and a breadth-first search that sets out across it, over and over,
 * for the square they are standing on.
 */
export class SearchFloor {
  /**
   * `size` is the floor it may cover, centred on `position`. `keepFlat(x, z)` says where
   * nothing may rise: under furniture, at a doorway, in front of an exhibit.
   */
  constructor({ position, size, seed = 7, motion }) {
    this.motion = motion;
    this.columns = Math.floor(size.x / CELL);
    this.rows = Math.floor(size.z / CELL);
    const { grid, start, goal } = generateMaze({ width: this.columns, height: this.rows, seed });
    this.grid = grid;
    this._ends = [start, goal];
    this._open = joined(grid, start);
    this.flat = new Uint8Array(this.columns * this.rows);

    this.group = new THREE.Group();
    this.group.name = 'searchFloor';
    this.group.position.set(position.x, position.y, position.z);
    this.material = new THREE.MeshStandardMaterial({ roughness: 0.5 });
    // The coloured squares carry some of their own light, so the search reads in a dark
    // room; the pale ones do not, or they bloom.
    this.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vColor.rgb * 0.28 * (1.0 - min(vColor.r, min(vColor.g, vColor.b)));',
      );
    };
    // Unit cube standing on y = 0, so a square's height is its scale.
    const box = new THREE.BoxGeometry(CELL - GAP, 1, CELL - GAP).translate(0, 0.5, 0);
    this.squares = new THREE.InstancedMesh(box, this.material, this.flat.length);
    this.squares.name = 'searchSquares';
    this.squares.receiveShadow = true;
    this.group.add(this.squares);

    this._heights = new Float32Array(this.flat.length);
    this._colours = Array.from(this.flat, (_, i) => (this._open.has(i) ? COLOUR.open : COLOUR.wall).clone());
    this._wants = this._colours.map((c) => c.clone());
    this._matrix = new THREE.Matrix4();
    this._visitor = new THREE.Vector3(0, 0, size.z);
    this._begin();
    this._place(1, 1, motion?.reduced === true);
    this.squares.computeBoundingSphere();
  }

  /** The middle of square `i`, in the room's own frame. */
  centre(i) {
    return {
      x: ((i % this.columns) - (this.columns - 1) / 2) * CELL,
      z: (Math.floor(i / this.columns) - (this.rows - 1) / 2) * CELL,
    };
  }

  /** Nothing rises within `margin` of a world-space box standing on the floor. */
  keepFlat(box, margin = 0.5) {
    for (let i = 0; i < this.flat.length; i += 1) {
      const { x, z } = this.centre(i);
      const [wx, wz] = [x + this.group.position.x, z + this.group.position.z];
      const m = margin + CELL / 2;
      if (wx > box.min.x - m && wx < box.max.x + m && wz > box.min.z - m && wz < box.max.z + m) this.flat[i] = 1;
    }
  }

  /** The open square nearest a point in the room's own frame, as a grid cell. */
  squareAt({ x, z }) {
    let best = 0;
    let least = Infinity;
    for (const i of this._open) {
      const c = this.centre(i);
      const d = (c.x - x) ** 2 + (c.z - z) ** 2;
      if (d < least) { least = d; best = i; }
    }
    return { x: best % this.columns, y: Math.floor(best / this.columns) };
  }

  _begin() {
    const goal = this.squareAt(this._visitor);
    const far = (c) => Math.abs(c.x - goal.x) + Math.abs(c.y - goal.y);
    const start = far(this._ends[0]) > far(this._ends[1]) ? this._ends[0] : this._ends[1];
    this.search = new Search({ grid: this.grid, start, goal, strategy: STRATEGY.BFS });
    this._done = false;
    this._owed = 0;
    this._held = 0;
    for (const i of this._open) this._wants[i].copy(COLOUR.open);
  }

  _step() {
    const { done, events } = this.search.step();
    for (const e of events) {
      const want = (cell, colour) => this._wants[this.grid.index(cell.x, cell.y)].copy(colour);
      if (e.type === 'enqueue') want(e.cell, COLOUR.edge);
      if (e.type === 'expand') want(e.cell, COLOUR.seen);
      if (e.type === 'path') e.cells.forEach((cell) => want(cell, COLOUR.path));
    }
    this._done = done;
  }

  tick(dt, { visitor }) {
    if (visitor) this._visitor.set(visitor.x, 0, visitor.z).sub(this.group.position);
    const still = this.motion?.reduced === true;
    if (this._done) {
      this._held += dt;
      if (this._held > HOLD_SECONDS) this._begin();
    }
    this._owed += dt * STEPS_PER_SECOND;
    // Reduced motion gets the answer without watching it spread.
    while (!this._done && (still || this._owed >= 1)) { this._owed -= 1; this._step(); }
    this._place(1 - Math.exp(-dt * 9), 1 - Math.exp(-dt * 10), still);
  }

  _place(ease, tint, still = false) {
    for (let i = 0; i < this.flat.length; i += 1) {
      const { x, z } = this.centre(i);
      const rises = !still && !this.flat[i] && !this._open.has(i);
      const want = rises ? wallHeight(Math.hypot(x - this._visitor.x, z - this._visitor.z)) : 0;
      this._heights[i] += (want - this._heights[i]) * ease;
      this._matrix.makeScale(1, this._heights[i] + 0.008, 1).setPosition(x, 0, z);
      this.squares.setMatrixAt(i, this._matrix);
      this.squares.setColorAt(i, this._colours[i].lerp(this._wants[i], tint));
    }
    this.squares.instanceMatrix.needsUpdate = true;
    this.squares.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.squares.dispose();
    this.material.dispose();
  }
}
