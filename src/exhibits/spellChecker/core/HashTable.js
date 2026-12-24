/**
 * From-scratch hash table with separate chaining: each bucket holds an
 * array ("chain") of the words that hashed there, so two colliding words
 * both stay retrievable instead of one clobbering the other.
 */
export class HashTable {
  constructor({ buckets, hashFn }) {
    if (!Number.isInteger(buckets) || buckets < 1) {
      throw new Error('HashTable: buckets must be a positive integer');
    }
    if (typeof hashFn !== 'function') {
      throw new Error('HashTable: hashFn is required');
    }
    this.buckets = buckets;
    this.hashFn = hashFn;
    this.reset();
  }

  reset() {
    this._chains = Array.from({ length: this.buckets }, () => []);
    this._size = 0;
    this._events = [];
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  get size() { return this._size; }

  get loadFactor() { return this._size / this.buckets; }

  get bucketSizes() { return this._chains.map((chain) => chain.length); }

  chainAt(i) { return [...this._chains[i]]; }

  _bucketFor(word) {
    const value = this.hashFn(word);
    const bucket = ((value % this.buckets) + this.buckets) % this.buckets;
    this._events.push({ type: 'hash', word, value, bucket });
    return bucket;
  }

  /** Walks a bucket's chain looking for `word`, emitting one probe event per entry visited. */
  _probe(bucket, word) {
    const chain = this._chains[bucket];
    for (let depth = 0; depth < chain.length; depth += 1) {
      const match = chain[depth] === word;
      this._events.push({ type: 'probe', bucket, depth, word: chain[depth], match });
      if (match) return depth;
    }
    return -1;
  }

  insert(word) {
    const bucket = this._bucketFor(word);
    const existingDepth = this._probe(bucket, word);

    if (existingDepth !== -1) {
      // Duplicate: already present, so do not double-count into `size`.
      this._events.push({ type: 'found', bucket, depth: existingDepth });
      return { inserted: false, bucket, depth: existingDepth };
    }

    const depth = this._chains[bucket].length;
    this._chains[bucket].push(word);
    this._size += 1;
    this._events.push({ type: 'insert', bucket, depth });
    return { inserted: true, bucket, depth };
  }

  lookup(word) {
    const bucket = this._bucketFor(word);
    const depth = this._probe(bucket, word);

    if (depth !== -1) {
      this._events.push({ type: 'found', bucket, depth });
      return { found: true, bucket, depth };
    }

    const probes = this._chains[bucket].length;
    this._events.push({ type: 'absent', bucket, probes });
    return { found: false, bucket, probes };
  }
}
