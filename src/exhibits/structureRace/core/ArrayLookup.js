/**
 * The plain array: a linear scan, one comparison per step, from the front.
 * This is the baseline the race exists to make visible — every lookup, hit
 * or miss, costs one step per element examined, so its step count grows
 * directly with how many items are stored.
 */
export class ArrayLookup {
  constructor({ items }) {
    this._items = [...items];
    this.reset();
  }

  reset() {
    this._target = null;
    this._index = 0;
    this._found = null;
    this._done = true;
    this._events = [];
  }

  /** Begins a lookup for `key`; call step() repeatedly afterwards to advance it. */
  submit(key) {
    this._target = key;
    this._index = 0;
    this._found = null;
    this._done = false;
  }

  /**
   * Whether this lookup has finished, without building a `state` snapshot:
   * RaceStepper asks it of every lane on every step.
   */
  get done() { return this._done; }

  get state() {
    return {
      target: this._target,
      index: this._index,
      found: this._found,
      done: this._done,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  step() {
    if (this._done) return { done: true, events: [] };

    const events = [];

    if (this._items.length === 0) {
      this._done = true;
      this._found = false;
      events.push({ type: 'absent', index: 0 });
      this._events.push(...events);
      return { done: true, events };
    }

    const candidate = this._items[this._index];
    const match = candidate === this._target;
    events.push({ type: 'compare', index: this._index, key: candidate, match });

    if (match) {
      this._found = true;
      this._done = true;
      events.push({ type: 'found', index: this._index });
    } else if (this._index === this._items.length - 1) {
      this._done = true;
      this._found = false;
      events.push({ type: 'absent', index: this._index + 1 });
    } else {
      this._index += 1;
    }

    this._events.push(...events);
    return { done: this._done, events };
  }
}
