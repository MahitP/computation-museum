import { describe, it, expect } from 'vitest';
import {
  TraceMap, LAYOUT, edgeKey,
} from '../../src/exhibits/blackjackArchitecture/core/TraceMap.js';
import { CLASSES } from '../../src/exhibits/blackjackArchitecture/core/Table.js';

/**
 * The map's job is to make an absence visible. That only works if every pair the
 * six classes *could* talk through is drawn, and if a channel lights only when
 * that pair actually carries a message — so both are asserted here rather than
 * left to a screenshot, where a missing channel looks identical to a dark one.
 */
describe('TraceMap — the absences are the point', () => {
  it('draws a channel for every pair of the six classes', () => {
    const map = new TraceMap();
    const n = Object.keys(LAYOUT).length;
    expect(n).toBe(6);
    // 6 choose 2 = 15. Drawing only the seven that carry traffic would leave
    // nothing for a visitor to notice staying dark.
    expect(map.edgeKeys.length).toBe((n * (n - 1)) / 2);
  });

  it('lays out exactly the classes the core names', () => {
    const map = new TraceMap();
    expect(Object.keys(LAYOUT).sort()).toEqual([...CLASSES].sort());
  });

  it('places no three classes on a line', () => {
    // A message A -> C crossing straight through B would be indistinguishable
    // from two messages A -> B -> C.
    const names = Object.keys(LAYOUT);
    for (let i = 0; i < names.length; i += 1) {
      for (let j = i + 1; j < names.length; j += 1) {
        for (let k = j + 1; k < names.length; k += 1) {
          const [a, b, c] = [LAYOUT[names[i]], LAYOUT[names[j]], LAYOUT[names[k]]];
          expect(TraceMap.collinearity(a, b, c), `${names[i]}/${names[j]}/${names[k]} collinear`)
            .toBeGreaterThan(0.02);
        }
      }
    }
  });

  it('starts with every channel dark', () => {
    const map = new TraceMap();
    map.tick(0.016);
    for (const key of map.edgeKeys) expect(map.edgeIntensity(key), key).toBe(0);
    expect(map.usedEdges()).toHaveLength(0);
  });

  it('lights only the channel that carried the message', () => {
    const map = new TraceMap();
    map.send('Round', 'Deck');
    map.tick(0.016);
    expect(map.usedEdges()).toEqual([edgeKey('Round', 'Deck')]);
    for (const key of map.edgeKeys) {
      if (key === edgeKey('Round', 'Deck')) expect(map.edgeIntensity(key)).toBeGreaterThan(0);
      else expect(map.edgeIntensity(key), key).toBe(0);
    }
  });

  it('is direction-agnostic in geometry but keeps the channel lit either way', () => {
    const map = new TraceMap();
    map.send('Deck', 'Round');
    expect(map.usedEdges()).toEqual([edgeKey('Round', 'Deck')]);
  });

  it('keeps a used channel glowing after its flash decays', () => {
    const map = new TraceMap();
    map.send('Round', 'Deck');
    map.tick(10); // long past the flash
    expect(map.edgeFlash(edgeKey('Round', 'Deck'))).toBe(0);
    // The architecture has to accumulate on the map, not reset every frame — and
    // the residue has to be actually visible, so this asserts a concrete floor
    // rather than comparing against USED_FLOOR. Reading the constant back would
    // make the assertion move with any mutation of it and pin nothing.
    expect(map.edgeIntensity(edgeKey('Round', 'Deck'))).toBeGreaterThan(0.1);
    // And an untouched channel stays fully dark, so the two are distinguishable.
    expect(map.edgeIntensity(edgeKey('Deck', 'Player'))).toBe(0);
  });

  it('ignores a message naming something that is not one of the six', () => {
    const map = new TraceMap();
    expect(map.send('visitor', 'Round')).toBe(false);
    expect(map.send('Round', 'Round')).toBe(false);
    expect(map.usedEdges()).toHaveLength(0);
  });

  it('animates a travelling dot from sender to receiver', () => {
    const map = new TraceMap();
    map.send('Round', 'Player');
    const dot = map.dots.find((d) => d.active);
    expect(dot).toBeDefined();
    map.tick(0.21); // about half the travel time
    expect(dot.x).toBeGreaterThan(Math.min(LAYOUT.Round.x, LAYOUT.Player.x));
    expect(dot.x).toBeLessThan(Math.max(LAYOUT.Round.x, LAYOUT.Player.x));
    map.tick(1);
    expect(dot.active).toBe(false);
  });

  it('reuses its dot pool rather than allocating per message', () => {
    const map = new TraceMap();
    const before = map.dots.length;
    for (let i = 0; i < 60; i += 1) map.send('Round', 'Hand');
    expect(map.dots.length).toBe(before);
  });

  it('clear() darkens everything, so a reset is visible', () => {
    const map = new TraceMap();
    map.send('Round', 'Deck');
    map.send('Dealer', 'Hand');
    map.tick(0.016);
    expect(map.usedEdges()).toHaveLength(2);
    map.clear();
    map.tick(0.016);
    expect(map.usedEdges()).toHaveLength(0);
    for (const key of map.edgeKeys) expect(map.edgeIntensity(key), key).toBe(0);
  });
});

describe('TraceMap — usedCount', () => {
  it('counts the used channels without building the list, and clears with them', () => {
    const m = new TraceMap();
    expect(m.usedCount).toBe(0);
    m.send('Table', 'Round');
    m.send('Round', 'Deck');
    m.send('Table', 'Round');
    expect(m.usedCount).toBe(m.usedEdges().length);
    expect(m.usedCount).toBe(2);
    m.clear();
    expect(m.usedCount).toBe(0);
  });
});
