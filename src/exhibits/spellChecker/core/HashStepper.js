import { RollingHash } from './RollingHash.js';
import { HashTable } from './HashTable.js';

/**
 * The exhibit's own driving core. `RollingHash` and `HashTable` are the
 * from-scratch data structures this exhibit exists to show off, but neither
 * one alone satisfies the museum's registry contract (every registered
 * exhibit's `core` must expose `reset()`/`step()`/`state`/`events` — see
 * tests/cores/ExhibitCoreContract.test.js): `RollingHash` has `feed()`, not
 * `step()`, and no `state`; `HashTable` has no `step()` or `state` at all,
 * only `insert()`/`lookup()`. This is the thin adapter the presenter report
 * calls for — it imports only the two real cores, stays pure, and turns "hash
 * one word, then probe a bucket for it" into a single stepped process.
 *
 * A run has two phases:
 *   'hashing'  — one `step()` per character, feeding RollingHash exactly the
 *                way the wheel presenter turns one digit at a time.
 *   'probing'  — once every character is fed, the underlying HashTable
 *                operation (insert or lookup) is run — genuinely eagerly,
 *                the same trace-protocol contract every other core in this
 *                museum honours — and its ordered probe/found/absent events
 *                are then walked one per `step()`, so the chain walk reads as
 *                incremental even though the table itself already knows the
 *                answer.
 */
export class HashStepper {
  constructor({ buckets, base = 31, modulus }) {
    this.buckets = buckets;
    this.base = base;
    this.modulus = modulus;

    this.wheel = new RollingHash({ base, modulus });
    // A private RollingHash the table uses for its own bucket assignment —
    // kept separate from `this.wheel` so the table's internal hashing never
    // disturbs the wheel's visible running value/steps mid-animation.
    const tableHash = new RollingHash({ base, modulus });
    this.table = new HashTable({ buckets, hashFn: (word) => tableHash.hash(word) });

    this.reset();
  }

  reset() {
    this.table.reset();
    this.wheel.reset();
    this._phase = 'idle';
    this._pendingWord = null;
    this._pendingAction = null;
    this._charQueue = [];
    this._probeQueue = [];
    this._events = [];
    this._lastOutcome = null;
    this._lastProbeCount = null;
    return this.state;
  }

  /** Inserts `word` directly, bypassing the stepped wheel/probe animation. Used to preload the dictionary. */
  preload(word) {
    this.table.insert(word);
    this.table.events; // drain — preloading is setup, not a visible run
  }

  get state() {
    return {
      phase: this._phase,
      word: this._pendingWord,
      action: this._pendingAction,
      wheelValue: this.wheel.value,
      wheelSteps: this.wheel.steps,
      charsRemaining: this._charQueue.length,
      buckets: this.table.buckets,
      size: this.table.size,
      loadFactor: this.table.loadFactor,
      bucketSizes: this.table.bucketSizes,
      chains: Array.from({ length: this.table.buckets }, (_, i) => this.table.chainAt(i)),
      lastOutcome: this._lastOutcome,
      lastProbeCount: this._lastProbeCount,
    };
  }

  /**
   * The run's phase, 'idle' | 'hashing' | 'probing' | 'done', without a `state`
   * snapshot. The presenter's step loop asks it on every iteration, and `state`
   * copies all 157 chains and the bucket sizes each time (audit-6).
   */
  get phase() { return this._phase; }

  /** The last run's probe count (null before one), likewise without a snapshot. */
  get lastProbeCount() { return this._lastProbeCount; }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** Begins a new stepped run: hash `word`, then either 'insert' or 'lookup' it. */
  submit(word, action = 'lookup') {
    this._pendingWord = word;
    this._pendingAction = action;
    this.wheel.reset();
    this._charQueue = [...word];
    this._probeQueue = [];
    this._lastOutcome = null;
    this._lastProbeCount = null;

    if (this._charQueue.length === 0) {
      this._runTableOperation();
      this._phase = this._probeQueue.length > 0 ? 'probing' : 'done';
    } else {
      this._phase = 'hashing';
    }
  }

  _runTableOperation() {
    const result = this._pendingAction === 'insert'
      ? this.table.insert(this._pendingWord)
      : this.table.lookup(this._pendingWord);
    this._probeQueue = this.table.events;
    this._lastOutcome = result;
    this._lastProbeCount = probeCountFor(result);
  }

  step() {
    if (this._phase === 'hashing') {
      const char = this._charQueue.shift();
      const value = this.wheel.feed(char);
      const event = { type: 'wheel', char, code: char.codePointAt(0), value };
      this._events.push(event);

      if (this._charQueue.length === 0) {
        this._runTableOperation();
        this._phase = this._probeQueue.length > 0 ? 'probing' : 'done';
      }
      return { done: this._phase === 'done', events: [event] };
    }

    if (this._phase === 'probing') {
      const event = this._probeQueue.shift();
      if (this._probeQueue.length === 0) this._phase = 'done';
      return { done: this._phase === 'done', events: event ? [event] : [] };
    }

    return { done: true, events: [] };
  }
}

/**
 * The number of probe events a run's outcome corresponds to — exactly the
 * count of 'probe' events HashTable._probe emitted for that call, derived
 * from the result shape rather than re-counted, so a chained lookup's probe
 * count is provably tied to the same probe walk the chain visualisation
 * replays.
 */
function probeCountFor(result) {
  if ('found' in result) return result.found ? result.depth + 1 : result.probes;
  if ('inserted' in result) return result.inserted ? result.depth : result.depth + 1;
  return null;
}
