/**
 * The map's state and arithmetic, with no renderer.
 *
 * Split out for the same reason every exhibit here has a pure core: the claims
 * worth pinning are not about materials. That all fifteen channels exist, that no
 * three classes sit on a line, that a channel lights only when its own pair
 * carries a message, that a used channel keeps glowing afterwards — all of it is
 * bookkeeping and lerps, and none of it needs a canvas.
 *
 * It is also what makes those claims testable at all. `ClassMap` builds troika
 * text for its labels, which needs a DOM; a test of the rendered object could
 * only run under a browser environment this project does not otherwise need.
 * Here the topology is checked directly, and `ClassMap` is left doing nothing but
 * mapping these numbers onto meshes.
 *
 * Pure: no three.js, no DOM, no clock. Time arrives as `dt`.
 */

/**
 * Where each class sits on the panel, in panel-local units.
 *
 * Deliberately not a tidy grid. A message A -> C travelling along a line that
 * passes straight through B is indistinguishable from two messages A -> B -> C,
 * and this exhibit's whole subject is who talks to whom, so no three of these may
 * be collinear. `TraceMap.collinearity` measures it and a test enforces it.
 */
export const LAYOUT = {
  Table: { x: 0.00, y: 0.38 },
  Round: { x: -0.05, y: 0.10 },
  Deck: { x: -1.30, y: 0.16 },
  Dealer: { x: -0.85, y: -0.34 },
  Player: { x: 0.85, y: -0.34 },
  Hand: { x: 1.30, y: 0.16 },
};

/** Seconds a travelling light takes to cross a channel. */
export const DOT_SECONDS = 0.42;
const DOT_POOL = 12;
/** Glow a channel keeps once it has ever carried a message. */
export const USED_FLOOR = 0.22;
const FLASH_DECAY = 2.2;
const BLOCK_DECAY = 3.0;
const BLOCK_FLOOR = 0.1;

/** Sorted, so one channel is one entry regardless of direction. */
export function edgeKey(a, b) { return [a, b].sort().join('|'); }

/** Every unordered pair of the given names, as sorted keys. */
export function allEdgeKeys(names) {
  const out = [];
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) out.push(edgeKey(names[i], names[j]));
  }
  return out;
}

export class TraceMap {
  constructor({ layout = LAYOUT } = {}) {
    this.layout = layout;
    this.names = Object.keys(layout);
    this._edges = new Map();
    for (const key of allEdgeKeys(this.names)) {
      this._edges.set(key, { used: false, flash: 0 });
    }
    this._blocks = new Map(this.names.map((n) => [n, { flash: 0 }]));
    this._dots = Array.from({ length: DOT_POOL }, () => ({
      active: false, t: 0, from: null, to: null, x: 0, y: 0,
    }));
    this._next = 0;
  }

  /** All channel keys, lit or not. */
  get edgeKeys() { return [...this._edges.keys()]; }

  /** Channels that have carried traffic. The architecture, as drawn by itself. */
  usedEdges() {
    return [...this._edges.entries()].filter(([, e]) => e.used).map(([k]) => k);
  }

  /** How many channels have carried a message, without building the list. */
  get usedCount() {
    let n = 0;
    for (const e of this._edges.values()) if (e.used) n += 1;
    return n;
  }

  /**
   * Records a message. Returns false for a name outside the six, or a self-send:
   * the map draws these classes and does not claim to show anything else.
   */
  send(from, to) {
    if (!this.layout[from] || !this.layout[to] || from === to) return false;
    const edge = this._edges.get(edgeKey(from, to));
    if (edge) { edge.used = true; edge.flash = 1; }
    const block = this._blocks.get(to);
    if (block) block.flash = 1;

    // Round-robin. One `step()` can emit half a dozen messages, and overwriting
    // the oldest in flight beats allocating inside the render loop.
    const dot = this._dots[this._next];
    this._next = (this._next + 1) % this._dots.length;
    dot.from = this.layout[from];
    dot.to = this.layout[to];
    dot.t = 0;
    dot.active = true;
    dot.x = dot.from.x;
    dot.y = dot.from.y;
    return true;
  }

  clear() {
    for (const e of this._edges.values()) { e.used = false; e.flash = 0; }
    for (const b of this._blocks.values()) b.flash = 0;
    for (const d of this._dots) d.active = false;
  }

  tick(dt) {
    for (const e of this._edges.values()) {
      if (e.flash > 0) e.flash = Math.max(0, e.flash - dt * FLASH_DECAY);
    }
    for (const b of this._blocks.values()) {
      if (b.flash > 0) b.flash = Math.max(0, b.flash - dt * BLOCK_DECAY);
    }
    for (const d of this._dots) {
      if (!d.active) continue;
      d.t += dt / DOT_SECONDS;
      if (d.t >= 1) { d.active = false; continue; }
      d.x = d.from.x + (d.to.x - d.from.x) * d.t;
      d.y = d.from.y + (d.to.y - d.from.y) * d.t;
    }
  }

  /** Emissive intensity for a channel: a floor once used, plus its fading flash. */
  edgeIntensity(key) {
    const e = this._edges.get(key);
    if (!e) return 0;
    return (e.used ? USED_FLOOR : 0) + e.flash * 1.5;
  }

  edgeFlash(key) { return this._edges.get(key)?.flash ?? 0; }

  blockIntensity(name) {
    return BLOCK_FLOOR + (this._blocks.get(name)?.flash ?? 0) * 1.1;
  }

  /** Live travelling lights, for the presenter to position meshes from. */
  get dots() { return this._dots; }

  /**
   * Twice the triangle area for three named classes — zero when they are
   * collinear. Exposed so the layout's own constraint is checkable rather than
   * merely intended.
   */
  static collinearity(a, b, c) {
    return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  }
}
