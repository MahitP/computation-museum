import { describe, it, expect } from 'vitest';
import { assignSlots, KEEP_BONUS } from '../../src/world/SpotAssignment.js';

const c = (id, score) => ({ id, score });

describe('assignSlots', () => {
  it('fills slots best first from an empty pool', () => {
    const slots = assignSlots({ candidates: [c('far', 9), c('near', 1), c('mid', 4)], size: 2 });
    expect(slots).toEqual(['near', 'mid']);
  });

  it('is stable when nothing changes', () => {
    const candidates = [c('a', 3), c('b', 1), c('c', 2), c('d', 8)];
    const first = assignSlots({ candidates, size: 3 });
    const second = assignSlots({ previous: first, candidates, size: 3 });
    const third = assignSlots({ previous: second, candidates, size: 3 });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('always returns exactly `size` entries, padding with null', () => {
    // The pool's light count is constant whatever is visible: two spots in the
    // atrium, eight from Data Structures. That constant is the whole point.
    for (const size of [4, 6, 8]) {
      expect(assignSlots({ candidates: [c('a', 1), c('b', 2)], size })).toHaveLength(size);
      expect(assignSlots({ candidates: Array.from({ length: 12 }, (_, i) => c(`s${i}`, i)), size }))
        .toHaveLength(size);
    }
    expect(assignSlots({ candidates: [c('a', 1)], size: 3 })).toEqual(['a', null, null]);
  });

  it('never assigns the same id twice, even when the caller repeats it', () => {
    const slots = assignSlots({ candidates: [c('a', 1), c('a', 0.5), c('b', 2), c('a', 3)], size: 3 });
    expect(slots).toEqual(['a', 'b', null]);
  });

  it('keeps survivors in their slots and puts newcomers in the freed ones', () => {
    const previous = ['a', 'b', 'c', 'd'];
    // b and d walked out of range; e and f are new and closer than nothing.
    const slots = assignSlots({
      previous, candidates: [c('a', 1), c('c', 2), c('f', 3), c('e', 2.5)], size: 4,
    });
    expect(slots[0]).toBe('a');
    expect(slots[2]).toBe('c');
    // Freed slots 1 and 3 fill from the lowest index, best newcomer first.
    expect(slots[1]).toBe('e');
    expect(slots[3]).toBe('f');
  });

  describe('hysteresis', () => {
    const previous = ['held', 'other'];

    it('does not evict an incumbent for a newcomer 1 m closer', () => {
      const slots = assignSlots({
        previous, candidates: [c('other', 0), c('held', 5), c('rival', 4)], size: 2,
      });
      expect(slots).toEqual(['held', 'other']);
    });

    it('evicts it for a newcomer 3 m closer, into the same slot', () => {
      const slots = assignSlots({
        previous, candidates: [c('other', 0), c('held', 5), c('rival', 2)], size: 2,
      });
      expect(slots).toEqual(['rival', 'other']);
    });

    it('treats an exact tie at the bonus as a reason to stay', () => {
      const slots = assignSlots({
        previous, candidates: [c('other', 0), c('held', 5), c('rival', 5 - KEEP_BONUS)], size: 2,
      });
      expect(slots).toEqual(['held', 'other']);
    });

    it('can be switched off', () => {
      const slots = assignSlots({
        previous, candidates: [c('other', 0), c('held', 5), c('rival', 4)], size: 2, keepBonus: 0,
      });
      expect(slots).toEqual(['rival', 'other']);
    });
  });

  it('shrinks and grows without losing survivors', () => {
    const previous = ['a', 'b', 'c', 'd', 'e', 'f'];
    const candidates = previous.map((id, i) => c(id, i));
    // Down to 4 (medium to low): the best four survive, those still in range keep
    // their index.
    const down = assignSlots({ previous, candidates, size: 4 });
    expect(down).toEqual(['a', 'b', 'c', 'd']);
    // A survivor whose old index no longer exists moves into a free slot.
    const moved = assignSlots({ previous: ['x', null, null, null, null, 'a'], candidates, size: 4 });
    expect(moved).toContain('a');
    expect(moved).toHaveLength(4);
    // Up to 8 (high): existing slots are untouched, the extra ones start empty.
    const up = assignSlots({ previous: down, candidates: candidates.slice(0, 4), size: 8 });
    expect(up).toEqual(['a', 'b', 'c', 'd', null, null, null, null]);
  });

  it('ignores unrankable scores and degenerate sizes', () => {
    expect(assignSlots({ candidates: [c('nan', NaN), c('ok', 1)], size: 2 })).toEqual(['ok', null]);
    expect(assignSlots({ candidates: [c('a', 1)], size: 0 })).toEqual([]);
    expect(assignSlots({ candidates: [c('a', 1)], size: -3 })).toEqual([]);
    expect(assignSlots({ candidates: [c('a', 1)], size: 2.7 })).toEqual(['a', null]);
  });

  it('breaks score ties by the caller order, not by chance', () => {
    const candidates = [c('first', 1), c('second', 1), c('third', 1)];
    expect(assignSlots({ candidates, size: 2 })).toEqual(['first', 'second']);
  });
});
