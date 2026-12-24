/**
 * The hash table: the design choice this whole exhibit exists to justify.
 * A lookup hashes the key straight to a bucket (one step, independent of
 * how many keys are stored) and then probes only that bucket's chain — so
 * its step count tracks the chain's length, not the whole structure's size.
 * With buckets kept proportional to the item count (the load factor a real
 * hash table maintains by resizing), that chain length stays small and
 * roughly flat as n grows, unlike the array and list beside it on the
 * track. See TableLookup.test.js for the measured counts this claim rests
 * on — they are not asserted on faith.
 *
 * The hash itself is a small inline polynomial rolling hash (base 31), the
 * same idea `spellChecker/core/RollingHash.js` uses, kept self-contained
 * here rather than imported so this exhibit's cores stand alone.
 */
function hashKey(key, modulus) {
  const str = String(key);
  let h = 0;
  for (let i = 0; i < str.length; i += 1) {
    h = (h * 31 + str.charCodeAt(i)) % modulus;
  }
  return h;
}

export class TableLookup {
  constructor({ items, buckets }) {
    if (!Number.isInteger(buckets) || buckets < 1) {
      throw new Error('TableLookup: buckets must be a positive integer');
    }
    this.buckets = buckets;
    this._items = [...items];
    this.reset();
  }

  reset() {
    this._chains = Array.from({ length: this.buckets }, () => []);
    for (const key of this._items) {
      this._chains[hashKey(key, this.buckets)].push(key);
    }
    this._target = null;
    this._bucket = null;
    this._depth = 0;
    this._found = null;
    this._done = true;
    this._events = [];
  }

  submit(key) {
    this._target = key;
    this._bucket = hashKey(key, this.buckets);
    this._depth = 0;
    this._found = null;
    this._done = false;
    this._events.push({ type: 'hash', key, bucket: this._bucket });
  }

  /**
   * Whether this lookup has finished, without building a `state` snapshot:
   * RaceStepper asks it of every lane on every step.
   */
  get done() { return this._done; }

  get state() {
    return {
      target: this._target,
      bucket: this._bucket,
      depth: this._depth,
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
    const chain = this._chains[this._bucket];

    if (chain.length === 0) {
      this._done = true;
      this._found = false;
      events.push({ type: 'absent', bucket: this._bucket, probes: 0 });
      this._events.push(...events);
      return { done: true, events };
    }

    const candidate = chain[this._depth];
    const match = candidate === this._target;
    events.push({
      type: 'probe', bucket: this._bucket, depth: this._depth, key: candidate, match,
    });

    if (match) {
      this._found = true;
      this._done = true;
      events.push({ type: 'found', bucket: this._bucket, depth: this._depth });
    } else if (this._depth === chain.length - 1) {
      this._done = true;
      this._found = false;
      events.push({ type: 'absent', bucket: this._bucket, probes: chain.length });
    } else {
      this._depth += 1;
    }

    this._events.push(...events);
    return { done: this._done, events };
  }
}
