import {
  describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';
import { VisitLedger } from '../../src/story/VisitLedger.js';

/** In-memory localStorage double. */
function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    get size() { return map.size; },
  };
}

describe('VisitLedger', () => {
  it('starts empty with no stored state', () => {
    const ledger = new VisitLedger({ storage: memoryStorage() });
    expect(ledger.count).toBe(0);
    expect(ledger.has('hello-world')).toBe(false);
  });

  it('records an exhibit as operated', () => {
    const ledger = new VisitLedger({ storage: memoryStorage() });
    expect(ledger.markOperated('hello-world')).toBe(true);
    expect(ledger.has('hello-world')).toBe(true);
    expect(ledger.count).toBe(1);
  });

  it('reports false when re-marking an already-operated exhibit', () => {
    const ledger = new VisitLedger({ storage: memoryStorage() });
    ledger.markOperated('hello-world');
    expect(ledger.markOperated('hello-world')).toBe(false);
    expect(ledger.count).toBe(1);
  });

  it('persists to storage', () => {
    const storage = memoryStorage();
    new VisitLedger({ storage, key: 'k' }).markOperated('a');
    expect(JSON.parse(storage.getItem('k'))).toEqual(['a']);
  });

  it('rehydrates from storage', () => {
    const storage = memoryStorage({ k: JSON.stringify(['a', 'b']) });
    const ledger = new VisitLedger({ storage, key: 'k' });
    expect(ledger.count).toBe(2);
    expect(ledger.has('b')).toBe(true);
  });

  it('recovers from corrupt stored state rather than throwing', () => {
    const storage = memoryStorage({ k: '{not json' });
    const ledger = new VisitLedger({ storage, key: 'k' });
    expect(ledger.count).toBe(0);
  });

  it('ignores stored state that is not an array of strings', () => {
    const storage = memoryStorage({ k: JSON.stringify({ a: 1 }) });
    expect(new VisitLedger({ storage, key: 'k' }).count).toBe(0);
  });

  it('emits onChange only for a newly operated exhibit', () => {
    const ledger = new VisitLedger({ storage: memoryStorage() });
    const fn = vi.fn();
    ledger.onChange.on(fn);
    ledger.markOperated('a');
    ledger.markOperated('a');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith({ id: 'a', count: 1 });
  });

  it('reports a wing complete only when every exhibit is operated', () => {
    const ledger = new VisitLedger({ storage: memoryStorage() });
    ledger.markOperated('a');
    expect(ledger.wingComplete(['a', 'b'])).toBe(false);
    ledger.markOperated('b');
    expect(ledger.wingComplete(['a', 'b'])).toBe(true);
  });

  it('treats an empty wing as not complete, so no reveal fires spuriously', () => {
    expect(new VisitLedger({ storage: memoryStorage() }).wingComplete([])).toBe(false);
  });

  it('exposes operated ids as a copy that cannot mutate internal state', () => {
    const ledger = new VisitLedger({ storage: memoryStorage() });
    ledger.markOperated('a');
    ledger.operated.push('b');
    expect(ledger.count).toBe(1);
  });

  it('resets and clears storage', () => {
    const storage = memoryStorage();
    const ledger = new VisitLedger({ storage, key: 'k' });
    ledger.markOperated('a');
    ledger.reset();
    expect(ledger.count).toBe(0);
    expect(storage.getItem('k')).toBeNull();
  });

  it('works with no storage available, as in a privacy-restricted browser', () => {
    const ledger = new VisitLedger({ storage: null });
    expect(ledger.markOperated('a')).toBe(true);
    expect(ledger.count).toBe(1);
  });

  it('survives a storage that throws on write, as in Safari private mode', () => {
    const hostile = {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => {},
    };
    const ledger = new VisitLedger({ storage: hostile });
    expect(() => ledger.markOperated('a')).not.toThrow();
    expect(ledger.has('a')).toBe(true);
  });
});

/**
 * The default-argument path, which Bootstrap actually uses (`new VisitLedger({})`).
 * Every test above injects a storage double, so none of them could see that the
 * default itself was the crash: reading `localStorage` throws a SecurityError when
 * the visitor blocks site data, and it was read in the parameter list, outside any
 * try. These swap the real global, and put back exactly what was there.
 */
describe('VisitLedger default storage', () => {
  let saved;
  beforeEach(() => { saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'); });
  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  });

  it('boots when merely reading localStorage throws, as with site data blocked', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      get() { throw new Error('SecurityError'); },
      configurable: true,
    });
    let ledger;
    expect(() => { ledger = new VisitLedger(); }).not.toThrow();
    expect(ledger.storage).toBeNull();
    expect(ledger.markOperated('a')).toBe(true);
    expect(ledger.has('a')).toBe(true);
  });

  it('still persists through the real global when it works', () => {
    const storage = memoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage, configurable: true, writable: true,
    });
    new VisitLedger({ key: 'k' }).markOperated('a');
    expect(JSON.parse(storage.getItem('k'))).toEqual(['a']);
    expect(new VisitLedger({ key: 'k' }).has('a')).toBe(true);
  });
});
