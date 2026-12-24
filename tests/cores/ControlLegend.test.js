import { describe, it, expect } from 'vitest';
import { layoutControlLegend, legendGlyphWidth, legendFits, entryText, layoutEntry, MONO_ADVANCE } from '../../src/ui3d/ControlLegend.js';

describe('layoutControlLegend — pure control-strip layout arithmetic', () => {
  it('centres a single entry at x = 0', () => {
    const laid = layoutControlLegend({ entries: [{ keys: '[E]', label: 'ENGAGE' }], width: 1.2 });
    expect(laid).toHaveLength(1);
    expect(laid[0].x).toBeCloseTo(0, 10);
  });

  it('distributes two entries symmetrically about x = 0', () => {
    const laid = layoutControlLegend({
      entries: [{ keys: '[A]', label: 'A' }, { keys: '[B]', label: 'B' }],
      width: 2.0,
    });
    expect(laid[0].x).toBeCloseTo(-0.5, 10);
    expect(laid[1].x).toBeCloseTo(0.5, 10);
  });

  it('gives equal-length entries equal slots — even spacing as a special case', () => {
    const entries = [0, 1, 2, 3].map((i) => ({ keys: `[${i}]`, label: String(i) }));
    const laid = layoutControlLegend({ entries, width: 4.0 });
    const gaps = laid.slice(1).map((e, i) => e.x - laid[i].x);
    for (const gap of gaps) expect(gap).toBeCloseTo(1.0, 10);
    // Slots are proportional to entry length now, so equal lengths give equal
    // slots. These four are all five characters, which is why this still holds.
    expect(laid.every((e) => e.slotWidth === 1.0)).toBe(true);
  });

  it('preserves entry order and passes through extra fields untouched', () => {
    const entries = [
      { keys: '[1]', label: 'ONE', extra: 'x' },
      { keys: '[2]', label: 'TWO', extra: 'y' },
    ];
    const laid = layoutControlLegend({ entries, width: 2.0 });
    expect(laid.map((e) => e.label)).toEqual(['ONE', 'TWO']);
    expect(laid.map((e) => e.extra)).toEqual(['x', 'y']);
  });

  it('throws on an empty entries array', () => {
    expect(() => layoutControlLegend({ entries: [], width: 1 })).toThrow();
  });

  it('throws on a non-array entries value', () => {
    expect(() => layoutControlLegend({ entries: null, width: 1 })).toThrow();
  });

  it('throws on a non-positive width', () => {
    expect(() => layoutControlLegend({ entries: [{ keys: 'a', label: 'b' }], width: 0 })).toThrow();
    expect(() => layoutControlLegend({ entries: [{ keys: 'a', label: 'b' }], width: -1 })).toThrow();
  });
});

describe('layoutControlLegend — proportional slots', () => {
  /** The Spell Checker's own entries: the case that proved even slots wrong. */
  const UNEVEN = [
    { keys: '[TYPE][ENTER]', label: 'CHECK' },
    { keys: '[!]', label: 'COLLIDE' },
    { keys: '[/]', label: 'RESET' },
  ];
  const CAPTION = 0.055;

  it('gives a longer entry a wider slot', () => {
    const laid = layoutControlLegend({ entries: UNEVEN, width: 1.5, size: CAPTION });
    expect(laid[0].slotWidth).toBeGreaterThan(laid[1].slotWidth);
    expect(laid[1].slotWidth).toBeGreaterThan(laid[2].slotWidth);
  });

  it('gives every entry a slot at least as wide as its own text', () => {
    // The property that replaces eyeballing: if the whole strip fits, every
    // individual entry fits, so nothing can overlap.
    const laid = layoutControlLegend({ entries: UNEVEN, width: 1.5, size: CAPTION });
    expect(legendFits(UNEVEN, 1.5, CAPTION)).toBe(true);
    for (const e of laid) {
      const needed = entryText(e).length * MONO_ADVANCE * CAPTION;
      expect(e.slotWidth, entryText(e)).toBeGreaterThanOrEqual(needed - 1e-12);
    }
  });

  it('would have overlapped under equal slots, which is why this changed', () => {
    // Demonstrates the defect rather than asserting it away: the longest entry
    // needs more than an equal share of a 1.5 m strip.
    const equalSlot = 1.5 / UNEVEN.length;
    const longest = entryText(UNEVEN[0]).length * MONO_ADVANCE * CAPTION;
    expect(longest).toBeGreaterThan(equalSlot);
  });

  it('lays slots end to end with no gaps or overlaps between them', () => {
    const laid = layoutControlLegend({ entries: UNEVEN, width: 1.5, size: CAPTION });
    for (let i = 1; i < laid.length; i += 1) {
      const prevRight = laid[i - 1].x + laid[i - 1].slotWidth / 2;
      const thisLeft = laid[i].x - laid[i].slotWidth / 2;
      expect(thisLeft, `slot ${i}`).toBeCloseTo(prevRight, 10);
    }
  });

  it('spans exactly the width it was given, centred on zero', () => {
    const laid = layoutControlLegend({ entries: UNEVEN, width: 1.5, size: CAPTION });
    const left = laid[0].x - laid[0].slotWidth / 2;
    const right = laid[laid.length - 1].x + laid[laid.length - 1].slotWidth / 2;
    expect(left).toBeCloseTo(-0.75, 10);
    expect(right).toBeCloseTo(0.75, 10);
  });

  it('measures glyph width exactly, monospace being uniform', () => {
    const entries = [{ keys: '[A]', label: 'B' }]; // "[A] B" = 5 chars
    expect(legendGlyphWidth(entries, 0.1)).toBeCloseTo(5 * MONO_ADVANCE * 0.1, 10);
  });

  it('reports a legend that does not fit', () => {
    expect(legendFits(UNEVEN, 0.4, CAPTION)).toBe(false);
  });
});

describe('layoutEntry — key chips', () => {
  it('gives each key its own chip and keeps initials in capitals', () => {
    const laid = layoutEntry({ keys: '[-][=]', label: 'STALL UI', slotWidth: 2, size: 0.055 });
    expect(laid.chips.map((c) => c.text)).toEqual(['-', '=']);
    expect(laid.label).toBe('Stall UI');
    expect(laid.scale).toBe(1);
    expect(layoutEntry({ keys: '[WASD]', label: 'MOVE', slotWidth: 2, size: 0.055 }).chips[0].text).toBe('WASD');
    expect(layoutEntry({ keys: '[ENTER]', label: 'RUN', slotWidth: 2, size: 0.055 }).chips[0].text).toBe('Enter');
  });

  it('never overlaps a chip with the next or with the label, and shrinks into a narrow slot', () => {
    const laid = layoutEntry({ keys: '[TYPE][ENTER]', label: 'CHECK', slotWidth: 0.3, size: 0.055 });
    const [a, b] = laid.chips;
    expect(a.x + a.width / 2).toBeLessThan(b.x - b.width / 2);
    expect(b.x + b.width / 2).toBeLessThan(laid.labelX);
    expect(laid.width * laid.scale).toBeLessThan(0.3);
  });
});
