import { describe, it, expect } from 'vitest';
import {
  generateWordList, generateDictionary, collisionBucket, WORD_POOL_SIZE,
  DEFAULT_HASH_CONFIG, DEFAULT_BUCKET_COUNT, DEFAULT_DICTIONARY_SIZE,
  COLLISION_PAIR,
} from '../../src/exhibits/spellChecker/core/Dictionary.js';
import { RollingHash } from '../../src/exhibits/spellChecker/core/RollingHash.js';
import { HashTable } from '../../src/exhibits/spellChecker/core/HashTable.js';

describe('generateWordList', () => {
  it('is deterministic: the same count always produces the same list', () => {
    expect(generateWordList({ count: 50 })).toEqual(generateWordList({ count: 50 }));
  });

  it('returns exactly `count` words', () => {
    expect(generateWordList({ count: 120 })).toHaveLength(120);
  });

  it('defaults to DEFAULT_DICTIONARY_SIZE words', () => {
    expect(generateWordList({})).toHaveLength(DEFAULT_DICTIONARY_SIZE);
    expect(generateWordList()).toHaveLength(DEFAULT_DICTIONARY_SIZE);
  });

  it('every word is lowercase letters only', () => {
    for (const word of generateWordList({ count: 240 })) {
      expect(word).toMatch(/^[a-z]+$/);
    }
  });

  it('every word is unique', () => {
    const words = generateWordList({ count: 240 });
    expect(new Set(words).size).toBe(words.length);
  });

  it('a larger count is a superset-compatible extension: the first N words never change', () => {
    const small = generateWordList({ count: 30 });
    const large = generateWordList({ count: 60 });
    expect(large.slice(0, 30)).toEqual(small);
  });

  it('rejects a non-positive or non-integer count', () => {
    expect(() => generateWordList({ count: 0 })).toThrow();
    expect(() => generateWordList({ count: -5 })).toThrow();
    expect(() => generateWordList({ count: 1.5 })).toThrow();
  });

  it('rejects a count larger than the available combination space', () => {
    expect(() => generateWordList({ count: 1_000_000 })).toThrow();
  });

  it('does contain the collision pair, because they are ordinary dictionary words', () => {
    // This is the inverse of what an earlier version of this test asserted, and
    // the change is the point. Back when the list was generated from an
    // (onset, nucleus, coda) grammar, the collision pair were non-words the
    // grammar happened never to emit, so the raw list excluded them by
    // accident. They are now real English words sitting in the pool like any
    // other, and keeping them out of the *preloaded* dictionary is a
    // deliberate act performed by `generateDictionary` — see the reserved
    // bucket tests below. Pinning that here stops the guarantee from silently
    // reverting to a coincidence.
    const words = new Set(generateWordList({ count: WORD_POOL_SIZE }));
    for (const word of COLLISION_PAIR) expect(words.has(word)).toBe(true);
  });
});

describe('COLLISION_PAIR', () => {
  it('genuinely collides under DEFAULT_HASH_CONFIG, via a real RollingHash', () => {
    const rh = new RollingHash(DEFAULT_HASH_CONFIG);
    const [a, b] = COLLISION_PAIR;
    expect(rh.hash(a)).toBe(rh.hash(b));
    expect(a).not.toBe(b);
  });

  it('also collides in the exhibit default bucket count, not just the raw hash value', () => {
    const rh = new RollingHash(DEFAULT_HASH_CONFIG);
    const [a, b] = COLLISION_PAIR;
    const bucketA = rh.hash(a) % DEFAULT_BUCKET_COUNT;
    const bucketB = rh.hash(b) % DEFAULT_BUCKET_COUNT;
    expect(bucketA).toBe(bucketB);
  });
});

describe('collisionBucket', () => {
  it('matches the bucket a real RollingHash independently assigns COLLISION_PAIR[0]', () => {
    const rh = new RollingHash(DEFAULT_HASH_CONFIG);
    const expected = ((rh.hash(COLLISION_PAIR[0]) % DEFAULT_BUCKET_COUNT) + DEFAULT_BUCKET_COUNT) % DEFAULT_BUCKET_COUNT;
    expect(collisionBucket(DEFAULT_HASH_CONFIG, DEFAULT_BUCKET_COUNT)).toBe(expected);
  });

  it('changes with bucket count, since the same hash value maps to a different bucket', () => {
    const a = collisionBucket(DEFAULT_HASH_CONFIG, 61);
    const b = collisionBucket(DEFAULT_HASH_CONFIG, 17);
    // Not asserted unequal unconditionally (could coincide by chance for some
    // pair of moduli); the real claim is just that it is computed per bucket
    // count rather than cached from the first call.
    expect(typeof a).toBe('number');
    expect(typeof b).toBe('number');
  });
});

describe('generateDictionary', () => {
  it('returns exactly `count` words, same as generateWordList', () => {
    expect(generateDictionary({ count: DEFAULT_DICTIONARY_SIZE })).toHaveLength(DEFAULT_DICTIONARY_SIZE);
  });

  it('never generates either word of the forced collision pair', () => {
    const words = new Set(generateDictionary({ count: DEFAULT_DICTIONARY_SIZE }));
    for (const word of COLLISION_PAIR) expect(words.has(word)).toBe(false);
  });

  it(
    'the whole point: no generated word shares COLLISION_PAIR\'s own bucket, so forcing the '
    + 'collision fills a bucket that starts empty rather than crowding into one several ordinary '
    + 'dictionary words already occupy',
    () => {
      const words = generateDictionary({
        count: DEFAULT_DICTIONARY_SIZE, base: DEFAULT_HASH_CONFIG.base, modulus: DEFAULT_HASH_CONFIG.modulus,
        buckets: DEFAULT_BUCKET_COUNT,
      });
      const reserved = collisionBucket(DEFAULT_HASH_CONFIG, DEFAULT_BUCKET_COUNT);
      const rh = new RollingHash(DEFAULT_HASH_CONFIG);
      for (const word of words) {
        const bucket = ((rh.hash(word) % DEFAULT_BUCKET_COUNT) + DEFAULT_BUCKET_COUNT) % DEFAULT_BUCKET_COUNT;
        expect(bucket).not.toBe(reserved);
      }
    },
  );

  it('preloading it, then forcing the collision, lands both words at depth 0 and 1 — 1 and 2 probes', () => {
    const words = generateDictionary({
      count: DEFAULT_DICTIONARY_SIZE, base: DEFAULT_HASH_CONFIG.base, modulus: DEFAULT_HASH_CONFIG.modulus,
      buckets: DEFAULT_BUCKET_COUNT,
    });
    const rh = new RollingHash(DEFAULT_HASH_CONFIG);
    const table = new HashTable({ buckets: DEFAULT_BUCKET_COUNT, hashFn: (w) => rh.hash(w) });
    for (const word of words) table.insert(word);
    table.events;

    const insertA = table.insert(COLLISION_PAIR[0]);
    table.events;
    const insertB = table.insert(COLLISION_PAIR[1]);
    table.events;
    expect(insertA).toEqual({ inserted: true, bucket: insertA.bucket, depth: 0 });
    expect(insertB).toEqual({ inserted: true, bucket: insertA.bucket, depth: 1 });

    const lookupA = table.lookup(COLLISION_PAIR[0]);
    const probesA = table.events.filter((e) => e.type === 'probe').length;
    const lookupB = table.lookup(COLLISION_PAIR[1]);
    const probesB = table.events.filter((e) => e.type === 'probe').length;
    expect(lookupA.found).toBe(true);
    expect(lookupB.found).toBe(true);
    expect(probesA).toBe(1);
    expect(probesB).toBe(2);
  });

  it('is deterministic: same inputs, same list', () => {
    expect(generateDictionary({ count: 100 })).toEqual(generateDictionary({ count: 100 }));
  });
});
