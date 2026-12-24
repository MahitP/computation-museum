/**
 * Undirected adjacency over museum sectors.
 *
 * This is the whole basis of the performance strategy: only the active sector
 * and its neighbors are rendered or ticked, so an eight-wing building costs
 * about as much as two rooms. Kept pure and free of three.js so the topology
 * itself is testable.
 */
export class SectorGraph {
  constructor() {
    this._adjacency = new Map();
  }

  add(id, neighbors = []) {
    if (!this._adjacency.has(id)) this._adjacency.set(id, new Set());
    for (const other of neighbors) this.link(id, other);
    return this;
  }

  link(a, b) {
    if (a === b) return this;
    if (!this._adjacency.has(a)) this._adjacency.set(a, new Set());
    if (!this._adjacency.has(b)) this._adjacency.set(b, new Set());
    this._adjacency.get(a).add(b);
    this._adjacency.get(b).add(a);
    return this;
  }

  has(id) { return this._adjacency.has(id); }

  get ids() { return [...this._adjacency.keys()]; }

  neighborsOf(id) {
    return [...(this._adjacency.get(id) ?? [])];
  }

  /** Sectors within `depth` hops of `id`, inclusive of `id`. */
  visibleFrom(id, depth = 1) {
    const seen = new Set();
    if (!this._adjacency.has(id)) return seen;

    let frontier = [id];
    seen.add(id);
    for (let d = 0; d < depth; d += 1) {
      const next = [];
      for (const current of frontier) {
        for (const neighbor of this._adjacency.get(current) ?? []) {
          if (seen.has(neighbor)) continue;
          seen.add(neighbor);
          next.push(neighbor);
        }
      }
      if (next.length === 0) break;
      frontier = next;
    }
    return seen;
  }

  /**
   * The sectors exactly two hops from `id` (not `id`, not a neighbour), each
   * mapped to the neighbours of `id` it is reached through.
   *
   * This is what portal visibility needs. The doorways line up down the
   * enfilade, so from Foundations a visitor can look straight through
   * Algorithms into Data Structures; at depth 1 that line of sight ended in
   * the background gradient, a bright void. Showing every hop-2 sector all the
   * time costs the extra draws on frames that cannot see them, so the renderer
   * shows one only while a shared wall it is reached through (a `via` sector's
   * boundary with it) is in view. Recording every route, not just the first
   * found, keeps that test honest where two neighbours both lead to the same
   * room.
   *
   * @returns {Map<string, string[]>} hop-2 id → hop-1 ids it borders, in insertion order
   */
  hopTwo(id) {
    const result = new Map();
    const first = this._adjacency.get(id);
    if (!first) return result;
    for (const via of first) {
      for (const far of this._adjacency.get(via) ?? []) {
        if (far === id || first.has(far)) continue;
        if (!result.has(far)) result.set(far, []);
        result.get(far).push(via);
      }
    }
    return result;
  }

  /** Breadth-first shortest path, inclusive of both endpoints. */
  path(from, to) {
    if (!this._adjacency.has(from) || !this._adjacency.has(to)) return null;
    if (from === to) return [from];

    const previous = new Map([[from, null]]);
    const queue = [from];

    while (queue.length > 0) {
      const current = queue.shift();
      for (const neighbor of this._adjacency.get(current) ?? []) {
        if (previous.has(neighbor)) continue;
        previous.set(neighbor, current);
        if (neighbor === to) {
          const result = [to];
          let step = current;
          while (step !== null) {
            result.push(step);
            step = previous.get(step);
          }
          return result.reverse();
        }
        queue.push(neighbor);
      }
    }
    return null;
  }
}
