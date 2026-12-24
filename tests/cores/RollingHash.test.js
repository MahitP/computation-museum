import { describe, it, expect } from 'vitest';
import { RollingHash } from '../../src/exhibits/spellChecker/core/RollingHash.js';

describe('RollingHash', () => {
  it('produces a known, fixed value for a given base/modulus (regression against a real run)', () => {
    // A small modulus is deliberate here: 'cat' under base 31 must actually
    // wrap around the modulus more than once for this value to depend on
    // the modulus being exactly right, rather than passing by coincidence
    // because every intermediate value happened to stay below it.
    const rh = new RollingHash({ base: 31, modulus: 97 });
    expect(rh.hash('cat')).toBe(1);
  });

  it('produces a known, fixed value under a larger modulus too', () => {
    const rh = new RollingHash({ base: 31, modulus: 1000003 });
    expect(rh.hash('cat')).toBe(98262);
  });

  it('is deterministic: the same word always hashes the same', () => {
    const rh = new RollingHash({ base: 31, modulus: 1000003 });
    expect(rh.hash('spell')).toBe(rh.hash('spell'));
    const other = new RollingHash({ base: 31, modulus: 1000003 });
    expect(other.hash('spell')).toBe(rh.hash('spell'));
  });

  it('usually hashes different words to different values', () => {
    const rh = new RollingHash({ base: 31, modulus: 1000003 });
    const words = ['cat', 'dog', 'museum', 'algorithm', 'checker', 'penguin', 'hash', 'table'];
    const values = new Set(words.map((w) => rh.hash(w)));
    expect(values.size).toBe(words.length);
  });

  it('feed()-ing one character at a time reaches the same value as hash() for the whole word', () => {
    const word = 'algorithm';
    const whole = new RollingHash({ base: 31, modulus: 1000003 }).hash(word);

    const incremental = new RollingHash({ base: 31, modulus: 1000003 });
    for (const char of word) incremental.feed(char);
    expect(incremental.value).toBe(whole);
  });

  it('the running value never exceeds the modulus', () => {
    const modulus = 101;
    const rh = new RollingHash({ base: 31, modulus });
    for (const char of 'a wildly long word chosen to force many wraps of the modulus') {
      rh.feed(char);
      expect(rh.value).toBeGreaterThanOrEqual(0);
      expect(rh.value).toBeLessThan(modulus);
    }
  });

  it('hashes the empty string to 0', () => {
    const rh = new RollingHash({ base: 31, modulus: 1000003 });
    expect(rh.hash('')).toBe(0);
  });

  it('records one step per character, each with the correct code point', () => {
    const rh = new RollingHash({ base: 31, modulus: 1000003 });
    rh.hash('cat');
    expect(rh.steps).toHaveLength(3);
    expect(rh.steps.map((s) => s.char)).toEqual(['c', 'a', 't']);
    expect(rh.steps.map((s) => s.code)).toEqual([99, 97, 116]);
  });

  it('reset() clears the running value and the recorded steps', () => {
    const rh = new RollingHash({ base: 31, modulus: 1000003 });
    rh.feed('x');
    rh.reset();
    expect(rh.value).toBe(0);
    expect(rh.steps).toEqual([]);
  });

  it('produces a real, deliberately-constructed collision pair', () => {
    // Found by exhaustively hashing every 3-letter lowercase word under this
    // exact base/modulus and picking the first genuine collision — not a
    // mocked or hand-forced equality.
    const rh = new RollingHash({ base: 31, modulus: 1009 });
    const a = rh.hash('aaa');
    const b = rh.hash('bbr');
    expect(a).toBe(b);
    expect('aaa').not.toBe('bbr');
  });

  it('requires a modulus', () => {
    expect(() => new RollingHash({ base: 31 })).toThrow();
  });
});
