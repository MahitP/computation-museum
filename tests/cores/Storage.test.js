import { describe, it, expect } from 'vitest';
import { safeLocalStorage, readJSON, writeJSON } from '../../src/core/Storage.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    map,
  };
}

describe('safeLocalStorage', () => {
  it('returns working storage and leaves no probe key behind', () => {
    const s = memoryStorage();
    expect(safeLocalStorage({ localStorage: s })).toBe(s);
    expect(s.map.size).toBe(0);
  });

  it('returns null when reading the localStorage property itself throws', () => {
    const win = {};
    Object.defineProperty(win, 'localStorage', { get() { throw new Error('SecurityError'); } });
    expect(safeLocalStorage(win)).toBeNull();
  });

  it('returns null when storage exists but every write throws', () => {
    const s = { ...memoryStorage(), setItem() { throw new Error('QuotaExceededError'); } };
    expect(safeLocalStorage({ localStorage: s })).toBeNull();
  });

  it('returns null when there is no storage at all', () => {
    expect(safeLocalStorage({})).toBeNull();
    expect(safeLocalStorage(null)).toBeNull();
  });
});

describe('readJSON / writeJSON', () => {
  it('round-trips a value', () => {
    const s = memoryStorage();
    expect(writeJSON(s, 'k', { a: 1, b: [true] })).toBe(true);
    expect(readJSON(s, 'k')).toEqual({ a: 1, b: [true] });
  });

  it('falls back on missing, corrupt or absent storage', () => {
    const s = memoryStorage();
    expect(readJSON(s, 'missing', 7)).toBe(7);
    s.setItem('bad', '{not json');
    expect(readJSON(s, 'bad', 'fb')).toBe('fb');
    expect(readJSON(null, 'k', 3)).toBe(3);
  });

  it('reports a failed write instead of throwing', () => {
    const s = { ...memoryStorage(), setItem() { throw new Error('full'); } };
    expect(writeJSON(s, 'k', 1)).toBe(false);
    expect(writeJSON(null, 'k', 1)).toBe(false);
  });
});
