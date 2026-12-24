/**
 * The linked list: the same linear-scan cost as the array, but walked one
 * genuine pointer hop at a time rather than one array index at a time —
 * built as real nodes so the "hop" is real, not a re-skin of indexing.
 * Its step count is identical in shape to the array's; the race exists to
 * make that equivalence, and the hash table's departure from it, visible.
 */

class Node {
  constructor(key, next) {
    this.key = key;
    this.next = next;
  }
}

export class ListLookup {
  constructor({ items }) {
    this._head = null;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      this._head = new Node(items[i], this._head);
    }
    this.reset();
  }

  reset() {
    this._target = null;
    this._current = this._head;
    this._index = 0;
    this._found = null;
    this._done = true;
    this._events = [];
  }

  submit(key) {
    this._target = key;
    this._current = this._head;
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

    if (this._current === null) {
      this._done = true;
      this._found = false;
      events.push({ type: 'absent', index: 0 });
      this._events.push(...events);
      return { done: true, events };
    }

    const match = this._current.key === this._target;
    events.push({ type: 'visit', index: this._index, key: this._current.key, match });

    if (match) {
      this._found = true;
      this._done = true;
      events.push({ type: 'found', index: this._index });
    } else if (this._current.next === null) {
      this._done = true;
      this._found = false;
      events.push({ type: 'absent', index: this._index + 1 });
    } else {
      this._current = this._current.next;
      this._index += 1;
    }

    this._events.push(...events);
    return { done: this._done, events };
  }
}
