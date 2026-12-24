/**
 * The beat grid, as a dynamically resizable 2D array.
 *
 * The source project describes "a dynamically resizable 2D array to manage the
 * beat grid state", and the interesting part of that claim is what happens on
 * resize: a naive implementation reallocates and loses everything, which is the
 * bug `resize` is written and tested against here. Overlapping content survives;
 * only cells that fall outside the new bounds are dropped.
 */

export const MIN_STEPS = 4;
export const MAX_STEPS = 32;
export const MIN_TRACKS = 1;
export const MAX_TRACKS = 6;

export class Grid {
  constructor({ steps = 16, tracks = 4 } = {}) {
    this._steps = 0;
    this._tracks = 0;
    this._cells = [];
    // Bumped by every change to the cells, so a reader can tell "unchanged" from one
    // integer compare instead of copying the grid out and comparing it. The Music Box
    // used to read `cells` (five arrays) twice per docked step and then join it into a
    // string to discover that nothing had changed: about 900 short-lived objects a
    // second, all to learn the same answer.
    this._version = 0;
    this.resize(steps, tracks);
  }

  get steps() { return this._steps; }

  get tracks() { return this._tracks; }

  /** A counter that changes whenever any cell or the dimensions do. */
  get version() { return this._version; }

  /** Row-major copy, so callers cannot mutate internal state by reference. */
  get cells() { return this._cells.map((row) => [...row]); }

  isOn(step, track) {
    if (!this._inBounds(step, track)) return false;
    return this._cells[track][step] === 1;
  }

  toggle(step, track) {
    if (!this._inBounds(step, track)) return false;
    this._cells[track][step] = this._cells[track][step] ? 0 : 1;
    this._version += 1;
    return this._cells[track][step] === 1;
  }

  clear() {
    for (const row of this._cells) row.fill(0);
    this._version += 1;
  }

  _inBounds(step, track) {
    return Number.isInteger(step) && Number.isInteger(track)
      && step >= 0 && step < this._steps && track >= 0 && track < this._tracks;
  }

  /**
   * Resizes, preserving every cell that still fits.
   *
   * This is the whole point of the "dynamically resizable" claim: growing must
   * not clear the pattern a visitor just wrote, and shrinking must drop only
   * what genuinely no longer exists.
   */
  resize(steps, tracks) {
    const s = Math.max(MIN_STEPS, Math.min(MAX_STEPS, Math.round(steps)));
    const t = Math.max(MIN_TRACKS, Math.min(MAX_TRACKS, Math.round(tracks)));
    if (s === this._steps && t === this._tracks) return { steps: s, tracks: t };

    const next = Array.from({ length: t }, (_, track) => Array.from({ length: s }, (_, step) => (
      track < this._tracks && step < this._steps ? this._cells[track][step] : 0
    )));

    this._steps = s;
    this._tracks = t;
    this._cells = next;
    this._version += 1;
    return { steps: s, tracks: t };
  }

  /** Which tracks are on at `step` — what the scheduler turns into events. */
  activeAt(step) {
    const out = [];
    for (let track = 0; track < this._tracks; track += 1) {
      if (this._cells[track][step] === 1) out.push(track);
    }
    return out;
  }
}
