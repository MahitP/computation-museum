import { describe, it, expect } from 'vitest';
import { shellGate, wantsTouch } from '../../src/core/ShellGate.js';

const desk = { width: 1440, height: 900 };

describe('shellGate', () => {
  it('lets a desktop window through, and turns away one too small to read', () => {
    expect(shellGate(desk)).toBe(null);
    expect(shellGate({ ...desk, width: 844, height: 390 })).toBe('size');
    expect(shellGate({ ...desk, width: 690 })).toBe('size');
    expect(shellGate({ ...desk, height: 480 })).toBe('size');
  });

  it('lets a phone in on its side, where a pinch makes up for the size', () => {
    // iPhone 17, iPhone SE with Safari's bars showing, and a small Android phone.
    for (const [width, height] of [[874, 402], [667, 280], [640, 360]]) {
      expect(shellGate({ width, height, touch: true }), `${width}x${height}`).toBe(null);
    }
  });

  it('asks an upright phone to turn, and lets an upright tablet in', () => {
    expect(shellGate({ width: 402, height: 874, touch: true })).toBe('turn');
    expect(shellGate({ width: 820, height: 1180, touch: true })).toBe(null);
  });

  it('turns away a phone screen split too small to use', () => {
    expect(shellGate({ width: 430, height: 400, touch: true })).toBe('size');
    expect(shellGate({ width: 800, height: 200, touch: true })).toBe('size');
  });

  it('says nothing about a window size it cannot read', () => {
    expect(shellGate({ width: NaN, height: NaN })).toBe(null);
    expect(shellGate()).toBe(null);
  });
});

describe('wantsTouch', () => {
  it('follows the main pointer', () => {
    expect(wantsTouch({ coarsePointer: true, maxTouchPoints: 5 })).toBe(true);
    expect(wantsTouch({ coarsePointer: false, maxTouchPoints: 10 })).toBe(false); // a touch-screen laptop
    expect(wantsTouch({ coarsePointer: true, maxTouchPoints: 0 })).toBe(false); // a TV remote
    expect(wantsTouch()).toBe(false);
  });
});
