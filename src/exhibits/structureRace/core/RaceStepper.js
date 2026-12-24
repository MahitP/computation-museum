import { ArrayLookup } from './ArrayLookup.js';
import { ListLookup } from './ListLookup.js';
import { TableLookup } from './TableLookup.js';

/**
 * The exhibit's own driving core. None of ArrayLookup/ListLookup/TableLookup
 * alone satisfies the museum's registry contract as a *single* object (every
 * registered exhibit's `core` must expose one `reset()`/`step()`/`state`/
 * `events` — see tests/cores/ExhibitCoreContract.test.js), and this exhibit's
 * whole point is running all three side by side against the same query. This
 * is the thin adapter the presenter report calls for: it imports only the
 * three real lookups, stays pure, and steps all three lanes in lockstep —
 * each `step()` advances every lane that isn't already done, so a lane that
 * finishes early (the hash table, almost always) simply idles while the
 * others keep working, exactly the contrast the race exists to show.
 */
export class RaceStepper {
  constructor({ items, buckets }) {
    this.items = items;
    this.array = new ArrayLookup({ items });
    this.list = new ListLookup({ items });
    this.table = new TableLookup({ items, buckets });
    this.reset();
  }

  reset() {
    this.array.reset();
    this.list.reset();
    this.table.reset();
    this._events = [];
    return this.state;
  }

  get state() {
    return {
      array: this.array.state,
      list: this.list.state,
      table: this.table.state,
      done: this.done,
    };
  }

  /**
   * Every lane finished. A field read per lane, not a snapshot: `step()` and the
   * presenter ask it on every race step, and each lane's `state` was built twice
   * a step only to read one boolean off it (audit-6, per-step snapshots).
   */
  get done() { return this.array.done && this.list.done && this.table.done; }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** Begins a new race for `key` on every lane at once. */
  submit(key) {
    this.array.submit(key);
    this.list.submit(key);
    this.table.submit(key);
    // TableLookup.submit emits its own 'hash' event immediately (the hash is
    // computed at submit time, not on the first step) — drain it now so it
    // isn't silently lost between submit() and the first step().
    for (const e of this.table.events) this._events.push({ lane: 'table', ...e });
  }

  /** Advances every lane that isn't already done by one of its own steps. */
  step() {
    const events = [];

    if (!this.array.done) {
      const r = this.array.step();
      for (const e of r.events) events.push({ lane: 'array', ...e });
    }
    if (!this.list.done) {
      const r = this.list.step();
      for (const e of r.events) events.push({ lane: 'list', ...e });
    }
    if (!this.table.done) {
      const r = this.table.step();
      for (const e of r.events) events.push({ lane: 'table', ...e });
    }

    const { done } = this;
    this._events.push(...events);
    return { done, events };
  }
}
