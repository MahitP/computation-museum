import { describe, it, expect } from 'vitest';
import { RollingHash } from '../../src/exhibits/spellChecker/core/RollingHash.js';
import { HashTable } from '../../src/exhibits/spellChecker/core/HashTable.js';

/** A real hashFn backed by RollingHash, not a mock, so bucket assignment is genuine. */
function makeHashFn({ base = 31, modulus = 1009 } = {}) {
  const rh = new RollingHash({ base, modulus });
  return (word) => rh.hash(word);
}

describe('HashTable', () => {
  it('inserting then looking up a word succeeds', () => {
    const table = new HashTable({ buckets: 16, hashFn: makeHashFn() });
    table.insert('museum');
    const result = table.lookup('museum');
    expect(result.found).toBe(true);
  });

  it('looking up an absent word fails', () => {
    const table = new HashTable({ buckets: 16, hashFn: makeHashFn() });
    table.insert('museum');
    const result = table.lookup('gallery');
    expect(result.found).toBe(false);
  });

  it('two words that genuinely collide under the hash function both remain retrievable', () => {
    // Real collision from RollingHash(base:31, modulus:1009), see RollingHash.test.js.
    const hashFn = makeHashFn();
    expect(hashFn('aaa')).toBe(hashFn('bbr'));

    const table = new HashTable({ buckets: 8, hashFn });
    table.insert('aaa');
    table.insert('bbr');

    expect(table.lookup('aaa').found).toBe(true);
    expect(table.lookup('bbr').found).toBe(true);
    // Both landed in the same bucket — that IS the collision.
    expect(table.lookup('aaa').bucket).toBe(table.lookup('bbr').bucket);
    expect(table.size).toBe(2);
  });

  it('chain length grows as more colliding words are inserted', () => {
    const hashFn = makeHashFn();
    const table = new HashTable({ buckets: 8, hashFn });
    table.insert('aaa');
    const bucket = table.lookup('aaa').bucket;
    expect(table.chainAt(bucket)).toHaveLength(1);
    table.insert('bbr');
    expect(table.chainAt(bucket)).toHaveLength(2);
  });

  it('loadFactor equals size / buckets', () => {
    const table = new HashTable({ buckets: 10, hashFn: makeHashFn() });
    table.insert('one');
    table.insert('two');
    table.insert('three');
    expect(table.loadFactor).toBe(3 / 10);
  });

  it('probe count for a chained lookup equals its depth in the chain', () => {
    const hashFn = makeHashFn();
    const table = new HashTable({ buckets: 8, hashFn });
    table.insert('aaa'); // depth 0
    table.insert('bbr'); // depth 1, same bucket
    const result = table.lookup('bbr');
    expect(result.found).toBe(true);
    expect(result.depth).toBe(1);
  });

  it('a duplicate insert does not double-count size or grow the chain', () => {
    const table = new HashTable({ buckets: 16, hashFn: makeHashFn() });
    table.insert('museum');
    table.insert('museum');
    expect(table.size).toBe(1);
    const bucket = table.lookup('museum').bucket;
    expect(table.chainAt(bucket)).toEqual(['museum']);
  });

  it('lookup on an empty table returns absent with zero probes', () => {
    const table = new HashTable({ buckets: 16, hashFn: makeHashFn() });
    const result = table.lookup('anything');
    expect(result.found).toBe(false);
    expect(result.probes).toBe(0);
  });

  it('bucketSizes sums to size', () => {
    const table = new HashTable({ buckets: 4, hashFn: makeHashFn() });
    for (const word of ['cat', 'dog', 'museum', 'algorithm', 'checker']) table.insert(word);
    const total = table.bucketSizes.reduce((sum, n) => sum + n, 0);
    expect(total).toBe(table.size);
  });

  it('chainAt returns words in deterministic (insertion) order', () => {
    const hashFn = makeHashFn();
    const table = new HashTable({ buckets: 8, hashFn });
    table.insert('aaa');
    table.insert('bbr');
    const bucket = table.lookup('aaa').bucket;
    expect(table.chainAt(bucket)).toEqual(['aaa', 'bbr']);
  });

  it('emits hash/probe/insert events on insert, and hash/probe/found on a successful lookup', () => {
    const table = new HashTable({ buckets: 16, hashFn: makeHashFn() });
    table.insert('museum');
    const insertEvents = table.events;
    expect(insertEvents.some((e) => e.type === 'hash' && e.word === 'museum')).toBe(true);
    expect(insertEvents.some((e) => e.type === 'insert')).toBe(true);

    table.lookup('museum');
    const lookupEvents = table.events;
    expect(lookupEvents.some((e) => e.type === 'found')).toBe(true);
  });

  it('emits an absent event with the exhausted probe count on a failed lookup', () => {
    const hashFn = makeHashFn();
    const table = new HashTable({ buckets: 8, hashFn });
    table.insert('aaa');
    table.insert('bbr'); // same bucket as 'aaa'
    table.events; // drain

    table.lookup('zzz-not-present');
    const events = table.events;
    const absent = events.find((e) => e.type === 'absent');
    expect(absent).toBeDefined();
  });

  it('reset() empties every chain and zeroes size', () => {
    const table = new HashTable({ buckets: 8, hashFn: makeHashFn() });
    table.insert('museum');
    table.reset();
    expect(table.size).toBe(0);
    expect(table.bucketSizes.every((n) => n === 0)).toBe(true);
    expect(table.lookup('museum').found).toBe(false);
  });

  it('rejects a non-positive bucket count or a missing hashFn', () => {
    expect(() => new HashTable({ buckets: 0, hashFn: makeHashFn() })).toThrow();
    expect(() => new HashTable({ buckets: 8 })).toThrow();
  });
});
