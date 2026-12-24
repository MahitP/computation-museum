/**
 * The message bus behind the exploded class diagram.
 *
 * The exhibit's claim is about responsibility boundaries: `Deck` never talks to
 * `Player`, `Hand` never decides strategy. A claim like that is only worth
 * making if the trace is real, so this does not ask each class to report its own
 * calls. Hand-written `log.send('Deck', 'Round', 'deal')` lines are a second
 * description of the code that drifts from it the moment someone edits one and
 * not the other — and the drift always favours the diagram looking tidier than
 * the architecture is.
 *
 * Instead, `observe()` wraps an object in a Proxy and records the calls that
 * actually happen. The `from` end comes from an actor stack: entering a wrapped
 * method pushes that object's name, so whatever sits below the top of the stack
 * is genuinely the caller. If someone wires `Deck` to `Player` tomorrow, the
 * edge appears in the log without anyone remembering to log it, and the boundary
 * test fails. That is the property worth having.
 *
 * Only method calls are recorded. Reading a plain property is not a message, so
 * the six classes expose their queries as methods (`total()`, not `get total`) —
 * which is also how the Java source this reconstructs is written.
 *
 * A method calling a sibling on itself is not recorded, and that falls out of
 * the mechanism rather than being filtered: the wrapper applies the method to the
 * raw target, so an inner `this.other()` never re-enters the proxy. An earlier
 * version also filtered `from === name`, which was dead code for that case and
 * wrong for the case it did catch — two distinct instances sharing a diagram
 * name are messaging each other, and that is real traffic worth seeing.
 */
export class Bus {
  constructor() {
    this._stack = ['visitor'];
    this._entries = [];
    // The distinct `From→To` pairs, kept as messages arrive, in first-seen order.
    this._edges = new Set();
    this._drained = 0;
    this._proxies = new WeakMap();
    this._next = 0;
    this._silent = 0;
  }

  /** Every message recorded since construction, oldest first. */
  get entries() { return this._entries.map((e) => ({ ...e })); }

  /** How many messages have been recorded, without copying them. */
  get count() { return this._entries.length; }

  /** The distinct `from → to` pairs seen, as `'From→To'` strings, first seen first. */
  get edges() { return [...this._edges]; }

  /**
   * Runs `fn` without recording anything. Reading the game's state to draw it is
   * observation, not gameplay: if the presenter's own `state` reads were logged,
   * every frame would add `visitor → Hand` edges the architecture does not have,
   * and the diagram would describe the museum instead of the program.
   */
  silence(fn) {
    this._silent += 1;
    try { return fn(); } finally { this._silent -= 1; }
  }

  reset() {
    this._stack = ['visitor'];
    this._entries = [];
    this._edges.clear();
    this._drained = 0;
    this._next = 0;
  }

  /** Messages recorded since the previous drain. The presenter animates these. */
  drain() {
    const out = this._entries.slice(this._drained).map((e) => ({ ...e }));
    this._drained = this._entries.length;
    return out;
  }

  /**
   * Runs `fn` attributed to `name`, so calls it makes are recorded as coming
   * from there. `Table` uses this to enter the graph as itself rather than as
   * the anonymous outside caller.
   */
  as(name, fn) {
    this._stack.push(name);
    try { return fn(); } finally { this._stack.pop(); }
  }

  /**
   * Returns a recording proxy for `target`, stable per target so object
   * identity survives wrapping. Several instances may share a name — every
   * `Hand` is the same block in the diagram.
   */
  observe(name, target) {
    const existing = this._proxies.get(target);
    if (existing) return existing;

    const bus = this;
    const wrapped = new Map();
    const proxy = new Proxy(target, {
      get(obj, prop, receiver) {
        const value = Reflect.get(obj, prop, obj);
        if (typeof value !== 'function' || typeof prop !== 'string') return value;
        if (wrapped.has(prop)) return wrapped.get(prop);
        const fn = function (...args) {
          const from = bus._stack[bus._stack.length - 1];
          if (bus._silent === 0) {
            bus._entries.push({ index: bus._next, from, to: name, message: prop });
            bus._edges.add(`${from}→${name}`);
            bus._next += 1;
          }
          bus._stack.push(name);
          try { return value.apply(obj, args); } finally { bus._stack.pop(); }
        };
        wrapped.set(prop, fn);
        return fn;
      },
    });
    this._proxies.set(target, proxy);
    return proxy;
  }
}
