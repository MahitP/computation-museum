/**
 * Minimal typed event emitter shared by exhibit cores and presenters.
 * Iteration is over a snapshot so a listener may unsubscribe during emit
 * without perturbing delivery to the remaining listeners.
 */
export class Signal {
  constructor(name = 'signal') {
    this.name = name;
    this._listeners = new Set();
  }

  on(fn) {
    this._listeners.add(fn);
    return () => this.off(fn);
  }

  once(fn) {
    const wrapped = (payload) => {
      this.off(wrapped);
      fn(payload);
    };
    return this.on(wrapped);
  }

  off(fn) {
    this._listeners.delete(fn);
  }

  emit(payload) {
    for (const fn of [...this._listeners]) {
      if (this._listeners.has(fn)) fn(payload);
    }
  }

  clear() {
    this._listeners.clear();
  }

  get count() {
    return this._listeners.size;
  }
}
