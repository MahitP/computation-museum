import { describe, it, expect, vi } from 'vitest';
import { MotionPreference, detectReducedMotion } from '../../src/core/Motion.js';

describe('MotionPreference', () => {
  it('starts from the value it is given', () => {
    expect(new MotionPreference({ reduced: true }).reduced).toBe(true);
    expect(new MotionPreference({}).reduced).toBe(false);
  });

  it('follows the system preference until overridden', () => {
    const m = new MotionPreference({ reduced: false });
    m.setSystem(true);
    expect(m.reduced).toBe(true);
    expect(m.overridden).toBe(false);
  });

  it('lets the visitor override the system either way', () => {
    const m = new MotionPreference({ reduced: true });
    m.setOverride(false);
    expect(m.reduced).toBe(false);
    expect(m.overridden).toBe(true);
    m.setOverride(true);
    expect(m.reduced).toBe(true);
  });

  it('keeps the override when the system changes under it', () => {
    // A visitor who has explicitly asked for motion should not have it taken away
    // because the OS setting flipped.
    const m = new MotionPreference({ reduced: true });
    m.setOverride(false);
    m.setSystem(true);
    expect(m.reduced).toBe(false);
  });

  it('hands control back to the system when the override is cleared', () => {
    const m = new MotionPreference({ reduced: false });
    m.setOverride(true);
    m.setSystem(false);
    m.setOverride(null);
    expect(m.overridden).toBe(false);
    expect(m.reduced).toBe(false);
  });

  it('emits only on a real change', () => {
    const m = new MotionPreference({ reduced: false });
    const seen = vi.fn();
    m.onChange.on(seen);
    m.setSystem(false);
    expect(seen).not.toHaveBeenCalled();
    m.setSystem(true);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalledWith({ reduced: true });
    m.setOverride(true);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('collapses a duration to zero when reduced, not merely shortens it', () => {
    // A fast animation is still an animation. The setting exists for visitors for
    // whom movement itself is the problem.
    const m = new MotionPreference({ reduced: true });
    expect(m.duration(1.1)).toBe(0);
    m.setOverride(false);
    expect(m.duration(1.1)).toBe(1.1);
  });

  it('coerces its inputs rather than storing them raw', () => {
    const m = new MotionPreference({ reduced: 'yes' });
    expect(m.reduced).toBe(true);
    m.setOverride(0);
    expect(m.reduced).toBe(false);
  });
});

describe('detectReducedMotion', () => {
  it('reports the media query result', () => {
    expect(detectReducedMotion({ matchMedia: () => ({ matches: true }) })).toBe(true);
    expect(detectReducedMotion({ matchMedia: () => ({ matches: false }) })).toBe(false);
  });

  it('queries the reduce preference specifically', () => {
    const matchMedia = vi.fn(() => ({ matches: false }));
    detectReducedMotion({ matchMedia });
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
  });

  it('reports false where matchMedia is unavailable rather than throwing', () => {
    expect(detectReducedMotion({})).toBe(false);
    expect(detectReducedMotion({ matchMedia: () => { throw new Error('nope'); } })).toBe(false);
  });
});
