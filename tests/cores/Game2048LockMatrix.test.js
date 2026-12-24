import { describe, it, expect } from 'vitest';
import { LockMatrix } from '../../src/exhibits/game2048/core/LockMatrix.js';

describe('LockMatrix', () => {
  it('starts with every cell unlocked', () => {
    const lock = new LockMatrix({ size: 4 });
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        expect(lock.isLocked(r, c)).toBe(false);
      }
    }
  });

  it('lock() marks exactly the requested cell', () => {
    const lock = new LockMatrix({ size: 4 });
    lock.lock(1, 2);
    expect(lock.isLocked(1, 2)).toBe(true);
    expect(lock.isLocked(2, 1)).toBe(false);
  });

  it('reset() clears every lock', () => {
    const lock = new LockMatrix({ size: 4 });
    lock.lock(0, 0);
    lock.lock(3, 3);
    lock.reset();
    expect(lock.isLocked(0, 0)).toBe(false);
    expect(lock.isLocked(3, 3)).toBe(false);
  });

  it('snapshot returns a plain 2D array matching current locks, independent of internal state', () => {
    const lock = new LockMatrix({ size: 2 });
    lock.lock(0, 1);
    const snap = lock.snapshot;
    expect(snap).toEqual([[false, true], [false, false]]);
    lock.lock(1, 1);
    // Earlier snapshot must not have been mutated by the later lock().
    expect(snap).toEqual([[false, true], [false, false]]);
  });

  it('rejects a non-positive size', () => {
    expect(() => new LockMatrix({ size: 0 })).toThrow();
  });
});
