/**
 * Proximity + line-of-sight for the maze's enemies, ported from the
 * original scrolling-tile-maze project: an enemy alerts when it can both
 * reach the target within `maxRange` and see it with nothing solid between.
 */

/**
 * True when `to` is within `maxRange` of `from` on `grid` with no wall
 * cell between them.
 *
 * The line is sampled by linear interpolation rather than a directional
 * line-drawing algorithm (e.g. Bresenham) specifically so the result is
 * symmetric: the interpolated point at parameter `t` walking from -> to is
 * identical to the point at `1 - t` walking to -> from, for the same
 * sample count, so hasLineOfSight(g, a, b, r) === hasLineOfSight(g, b, a, r)
 * always — a directional algorithm can round differently depending on
 * which endpoint it starts from and would break that symmetry.
 */
export function hasLineOfSight(grid, from, to, maxRange) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance > maxRange) return false;

  const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 4;
  if (steps === 0) return true; // same cell

  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const x = Math.round(from.x + dx * t);
    const y = Math.round(from.y + dy * t);
    if (grid.isWall(x, y)) return false;
  }
  return true;
}

export const ENEMY_STATE = { PATROL: 'patrol', ALERTED: 'alerted' };

/**
 * Small state machine for one enemy: patrol <-> alerted, driven purely by
 * whether it currently has line of sight to the target.
 */
export class Enemy {
  constructor({ grid, position, maxRange }) {
    this.grid = grid;
    this.position = position;
    this.maxRange = maxRange;
    this.reset();
  }

  get state() { return this._state; }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  reset() {
    this._state = ENEMY_STATE.PATROL;
    this._events = [];
    return this._state;
  }

  /** One tick: re-evaluate visibility to `target` and transition if it changed. */
  step(target) {
    const visible = hasLineOfSight(this.grid, this.position, target, this.maxRange);
    const events = [];

    if (visible && this._state === ENEMY_STATE.PATROL) {
      this._state = ENEMY_STATE.ALERTED;
      events.push({ type: 'alerted', target });
    } else if (!visible && this._state === ENEMY_STATE.ALERTED) {
      this._state = ENEMY_STATE.PATROL;
      events.push({ type: 'patrol', target });
    }

    this._events.push(...events);
    return { done: false, events };
  }
}
