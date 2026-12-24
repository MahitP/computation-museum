import { describe, it, expect } from 'vitest';
import { ArrayLookup } from '../../src/exhibits/structureRace/core/ArrayLookup.js';
import { ListLookup } from '../../src/exhibits/structureRace/core/ListLookup.js';
import { TableLookup } from '../../src/exhibits/structureRace/core/TableLookup.js';

/**
 * Runs a lookup to completion, returning the number of step() calls made
 * (the race's actual "step count") and the final found/index-or-depth state.
 */
function race(structure, key) {
  structure.submit(key);
  let steps = 0;
  let result = structure.step();
  steps += 1;
  while (!result.done) {
    result = structure.step();
    steps += 1;
  }
  return { steps, state: structure.state };
}

function keysOf(n) {
  return Array.from({ length: n }, (_, i) => `key-${i}`);
}

describe('Structure Race', () => {
  describe('array and list: O(n) in steps, and they agree with each other', () => {
    const n = 1000;
    const items = keysOf(n);
    const array = new ArrayLookup({ items });
    const list = new ListLookup({ items });

    it('a present key in the middle costs the same step count on both, equal to its 1-based position', () => {
      const target = items[500]; // 'key-500', at index 500
      const a = race(array, target);
      const l = race(list, target);
      expect(a.steps).toBe(501); // 500 mismatches, then the match: 501 comparisons
      expect(l.steps).toBe(501);
      expect(a.state.found).toBe(true);
      expect(l.state.found).toBe(true);
    });

    it('an absent key costs a full scan on both: exactly n steps', () => {
      const a = race(array, 'not-present-key');
      const l = race(list, 'not-present-key');
      expect(a.steps).toBe(n);
      expect(l.steps).toBe(n);
      expect(a.state.found).toBe(false);
      expect(l.state.found).toBe(false);
    });
  });

  describe("the hash table's step count is roughly independent of n", () => {
    // Buckets scale with n (load factor 1) — the sizing a real hash table
    // maintains by resizing — so chain length, and therefore step count,
    // stays small no matter how large the structure grows. These exact
    // figures were measured by actually running TableLookup at each size
    // (see the M3 light-cores report), not estimated: across a 400x range
    // of n (50 to 20000), present-key steps never exceed 4 and absent-key
    // steps never exceed 2, while the array/list beside it scale to n itself.
    const sizes = [50, 200, 1000, 5000, 20000];
    const measured = {
      50: { present: 2, absent: 1 },
      200: { present: 1, absent: 1 },
      1000: { present: 4, absent: 1 },
      5000: { present: 2, absent: 2 },
      20000: { present: 1, absent: 1 },
    };

    it.each(sizes)('at n=%i, present- and absent-key step counts match the measured, small figures', (n) => {
      const items = keysOf(n);
      const table = new TableLookup({ items, buckets: n });
      const present = race(table, items[n - 1]);
      const absent = race(table, 'not-present-key');
      expect(present.steps).toBe(measured[n].present);
      expect(absent.steps).toBe(measured[n].absent);
    });

    it('the largest step count across a 400x range of n is still far smaller than n itself', () => {
      // Deliberately re-measures live, rather than reading the `measured`
      // fixture above: a version of this test that only inspected the
      // hardcoded dictionary would pass even if TableLookup were mutated to
      // scan the whole table, since the dictionary itself never runs any
      // code. Re-running here is what makes this assertion able to fail.
      const worst = Math.max(
        ...sizes.flatMap((n) => {
          const items = keysOf(n);
          const table = new TableLookup({ items, buckets: n });
          const present = race(table, items[n - 1]).steps;
          const absent = race(table, 'not-present-key').steps;
          return [present, absent];
        }),
      );
      expect(worst).toBeLessThanOrEqual(4);
      expect(worst).toBeLessThan(sizes[0]); // smaller than even the *smallest* n tried
    });
  });

  describe('all three agree on the result for present and absent keys', () => {
    const n = 300;
    const items = keysOf(n);

    it.each(['key-0', 'key-149', 'key-299', 'does-not-exist', ''])('agree for key %j', (key) => {
      const array = new ArrayLookup({ items });
      const list = new ListLookup({ items });
      const table = new TableLookup({ items, buckets: n });

      const a = race(array, key);
      const l = race(list, key);
      const t = race(table, key);

      expect(a.state.found).toBe(l.state.found);
      expect(l.state.found).toBe(t.state.found);
    });
  });

  describe('exact step counts for a known input (n=10, buckets=10)', () => {
    // Hand-checkable via the polynomial hash's own arithmetic (see
    // TableLookup.js); also verified by direct execution — every key here
    // lands in its own bucket, so the table costs exactly one step no
    // matter which key is queried, present or absent.
    const items = keysOf(10);
    const array = new ArrayLookup({ items });
    const list = new ListLookup({ items });
    const table = new TableLookup({ items, buckets: 10 });

    it('the last item (present, worst case for a linear scan) costs the array/list all 10 steps, the table exactly 1', () => {
      expect(race(array, 'key-9').steps).toBe(10);
      expect(race(list, 'key-9').steps).toBe(10);
      expect(race(table, 'key-9').steps).toBe(1);
    });

    it('an absent key costs the array/list a full 10-step scan, the table exactly 1', () => {
      expect(race(array, 'nope').steps).toBe(10);
      expect(race(list, 'nope').steps).toBe(10);
      expect(race(table, 'nope').steps).toBe(1);
    });
  });

  describe('shared contract and hygiene', () => {
    it.each([
      ['ArrayLookup', () => new ArrayLookup({ items: ['a', 'b', 'c'] })],
      ['ListLookup', () => new ListLookup({ items: ['a', 'b', 'c'] })],
      ['TableLookup', () => new TableLookup({ items: ['a', 'b', 'c'], buckets: 3 })],
    ])('%s exposes reset/step/state/events per the registry core contract', (_name, make) => {
      const structure = make();
      expect(typeof structure.reset).toBe('function');
      expect(typeof structure.step).toBe('function');
      expect(structure.state).toBeDefined();
      expect(structure.events).toBeDefined();
    });

    it.each([
      ['ArrayLookup', () => new ArrayLookup({ items: ['a', 'b', 'c'] })],
      ['ListLookup', () => new ListLookup({ items: ['a', 'b', 'c'] })],
      ['TableLookup', () => new TableLookup({ items: ['a', 'b', 'c'], buckets: 3 })],
    ])('%s events are structurally cloneable', (_name, make) => {
      const structure = make();
      race(structure, 'b');
      expect(() => structuredClone(structure.events)).not.toThrow();
    });

    it.each([
      ['ArrayLookup', () => new ArrayLookup({ items: ['a', 'b', 'c'] })],
      ['ListLookup', () => new ListLookup({ items: ['a', 'b', 'c'] })],
      ['TableLookup', () => new TableLookup({ items: ['a', 'b', 'c'], buckets: 3 })],
    ])('%s reset() returns to idle and re-running produces the identical event sequence', (_name, make) => {
      const structure = make();
      const first = [];
      structure.submit('b');
      let r = structure.step();
      first.push(...r.events);
      while (!r.done) { r = structure.step(); first.push(...r.events); }

      structure.reset();
      expect(structure.state.done).toBe(true);

      const second = [];
      structure.submit('b');
      r = structure.step();
      second.push(...r.events);
      while (!r.done) { r = structure.step(); second.push(...r.events); }

      expect(second).toEqual(first);
    });

    it('TableLookup rejects a non-positive bucket count', () => {
      expect(() => new TableLookup({ items: ['a'], buckets: 0 })).toThrow();
    });
  });
});
