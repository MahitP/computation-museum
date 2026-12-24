import { describe, it, expect, vi } from 'vitest';
import { Signal } from '../../src/core/Signals.js';

describe('Signal', () => {
  it('delivers the payload to every listener', () => {
    const s = new Signal('test');
    const a = vi.fn();
    const b = vi.fn();
    s.on(a); s.on(b);
    s.emit({ v: 7 });
    expect(a).toHaveBeenCalledWith({ v: 7 });
    expect(b).toHaveBeenCalledWith({ v: 7 });
  });

  it('returns an unsubscribe function from on()', () => {
    const s = new Signal();
    const fn = vi.fn();
    const unsub = s.on(fn);
    unsub();
    s.emit(1);
    expect(fn).not.toHaveBeenCalled();
  });

  it('does not register the same listener twice', () => {
    const s = new Signal();
    const fn = vi.fn();
    s.on(fn); s.on(fn);
    s.emit(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(s.count).toBe(1);
  });

  it('once() fires exactly one time', () => {
    const s = new Signal();
    const fn = vi.fn();
    s.once(fn);
    s.emit('a'); s.emit('b');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('a');
    expect(s.count).toBe(0);
  });

  it('a listener unsubscribing during emit does not skip other listeners', () => {
    const s = new Signal();
    const calls = [];
    const first = () => { calls.push('first'); s.off(second); };
    const second = () => calls.push('second');
    const third = () => calls.push('third');
    s.on(first); s.on(second); s.on(third);
    s.emit();
    expect(calls).toEqual(['first', 'third']);
  });

  it('clear() removes all listeners', () => {
    const s = new Signal();
    s.on(() => {}); s.on(() => {});
    s.clear();
    expect(s.count).toBe(0);
  });
});
