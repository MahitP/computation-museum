import { describe, it, expect } from 'vitest';
import { SectorGraph } from '../../src/world/SectorGraph.js';

/** The real museum topology, used so the tests assert against the actual layout. */
function museumGraph() {
  const g = new SectorGraph();
  g.add('atrium', ['foundations']);
  g.add('foundations', ['atrium', 'centralHall']);
  g.add('centralHall', ['foundations', 'algorithms', 'dataStructures', 'graphics']);
  g.add('algorithms', ['centralHall']);
  g.add('dataStructures', ['centralHall']);
  g.add('graphics', ['centralHall', 'ai']);
  g.add('ai', ['graphics', 'architecture']);
  g.add('architecture', ['ai', 'gallery']);
  g.add('gallery', ['architecture', 'future']);
  g.add('future', ['gallery']);
  return g;
}

describe('SectorGraph', () => {
  it('registers a sector', () => {
    const g = new SectorGraph();
    g.add('atrium');
    expect(g.has('atrium')).toBe(true);
    expect(g.has('nowhere')).toBe(false);
  });

  it('links neighbors symmetrically even when declared on one side only', () => {
    const g = new SectorGraph();
    g.add('a', ['b']);
    g.add('b');
    expect(g.neighborsOf('a')).toContain('b');
    expect(g.neighborsOf('b')).toContain('a');
  });

  it('creates a referenced sector implicitly so declaration order does not matter', () => {
    const g = new SectorGraph();
    g.add('a', ['b']);
    expect(g.has('b')).toBe(true);
  });

  it('does not duplicate a repeated link', () => {
    const g = new SectorGraph();
    g.add('a', ['b', 'b']);
    g.link('a', 'b');
    expect(g.neighborsOf('a')).toEqual(['b']);
  });

  it('ignores a self link', () => {
    const g = new SectorGraph();
    g.add('a', ['a']);
    expect(g.neighborsOf('a')).toEqual([]);
  });

  it('returns an empty neighbor list for an unknown sector', () => {
    expect(new SectorGraph().neighborsOf('ghost')).toEqual([]);
  });

  it('includes the sector itself and its immediate neighbors at depth 1', () => {
    const g = museumGraph();
    expect(g.visibleFrom('centralHall', 1)).toEqual(
      new Set(['centralHall', 'foundations', 'algorithms', 'dataStructures', 'graphics']),
    );
  });

  it('returns only the sector itself at depth 0', () => {
    expect(museumGraph().visibleFrom('gallery', 0)).toEqual(new Set(['gallery']));
  });

  it('expands transitively at depth 2', () => {
    const visible = museumGraph().visibleFrom('atrium', 2);
    expect(visible).toEqual(new Set(['atrium', 'foundations', 'centralHall']));
  });

  it('does not include a sector three hops away at depth 1', () => {
    expect(museumGraph().visibleFrom('atrium', 1).has('centralHall')).toBe(false);
  });

  it('keeps every wing reachable from the atrium', () => {
    const g = museumGraph();
    for (const id of g.ids) expect(g.path('atrium', id)).not.toBeNull();
  });

  it('returns a shortest path including both endpoints', () => {
    expect(museumGraph().path('atrium', 'algorithms'))
      .toEqual(['atrium', 'foundations', 'centralHall', 'algorithms']);
  });

  it('returns a single-element path for identical endpoints', () => {
    expect(museumGraph().path('gallery', 'gallery')).toEqual(['gallery']);
  });

  it('returns null when no path exists', () => {
    const g = new SectorGraph();
    g.add('a');
    g.add('island');
    expect(g.path('a', 'island')).toBeNull();
  });

  it('returns null for an unknown endpoint', () => {
    expect(museumGraph().path('atrium', 'basement')).toBeNull();
  });

  it('handles a cycle without looping forever', () => {
    const g = new SectorGraph();
    g.add('a', ['b']);
    g.add('b', ['c']);
    g.add('c', ['a']);
    expect(g.visibleFrom('a', 5).size).toBe(3);
    expect(g.path('a', 'c')).toEqual(['a', 'c']);
  });

  it('lists every registered id', () => {
    expect(museumGraph().ids).toHaveLength(10);
  });

  it('never renders the whole museum at depth 1 from any sector', () => {
    const g = museumGraph();
    for (const id of g.ids) {
      expect(g.visibleFrom(id, 1).size).toBeLessThan(g.ids.length);
    }
  });
});

/**
 * The topology `WingLoader` actually builds: an east-running enfilade with the
 * Archive as a branch off the atrium's west wall.
 */
function enfilade() {
  const g = new SectorGraph();
  g.add('atrium');
  g.add('archive', ['atrium']);
  g.add('foundations', ['atrium']);
  g.add('algorithms', ['foundations']);
  g.add('dataStructures', ['algorithms']);
  g.add('graphics', ['dataStructures']);
  g.add('artificialIntelligence', ['graphics']);
  g.add('softwareArchitecture', ['artificialIntelligence']);
  g.add('gallery', ['softwareArchitecture']);
  g.add('futureExperiments', ['gallery']);
  return g;
}

describe('SectorGraph.hopTwo', () => {
  it('finds the room beyond the next one down a chain, through that next one', () => {
    const g = enfilade();
    expect(g.hopTwo('foundations')).toEqual(new Map([
      ['archive', ['atrium']],
      ['dataStructures', ['algorithms']],
    ]));
    expect(g.hopTwo('dataStructures')).toEqual(new Map([
      ['foundations', ['algorithms']],
      ['artificialIntelligence', ['graphics']],
    ]));
  });

  it('has one side only at the end of the chain', () => {
    expect(enfilade().hopTwo('futureExperiments')).toEqual(new Map([['softwareArchitecture', ['gallery']]]));
  });

  it('reaches both arms of a branch', () => {
    // From the Archive, the atrium is the only neighbour and Foundations is the
    // only room behind it; from Algorithms the branch is three hops and absent.
    expect(enfilade().hopTwo('archive')).toEqual(new Map([['foundations', ['atrium']]]));
    expect(enfilade().hopTwo('algorithms').has('archive')).toBe(false);
    // A hub fans out: every arm beyond its neighbours, each through its own.
    expect(museumGraph().hopTwo('atrium')).toEqual(new Map([['centralHall', ['foundations']]]));
    expect(museumGraph().hopTwo('foundations')).toEqual(new Map([
      ['algorithms', ['centralHall']],
      ['dataStructures', ['centralHall']],
      ['graphics', ['centralHall']],
    ]));
  });

  it('records every neighbour a hop-2 sector is reached through', () => {
    // A diamond: d is behind both b and c, and either shared wall can reveal it.
    const g = new SectorGraph();
    g.add('a', ['b', 'c']);
    g.add('d', ['b', 'c']);
    expect(g.hopTwo('a')).toEqual(new Map([['d', ['b', 'c']]]));
  });

  it('excludes the sector itself and anything already a neighbour', () => {
    // In a triangle everyone is one hop away, so nothing is at exactly two.
    const g = new SectorGraph();
    g.add('a', ['b', 'c']);
    g.link('b', 'c');
    expect(g.hopTwo('a').size).toBe(0);
  });

  it('agrees with visibleFrom: depth 2 minus depth 1, for every sector', () => {
    for (const g of [enfilade(), museumGraph()]) {
      for (const id of g.ids) {
        const one = g.visibleFrom(id, 1);
        const expected = [...g.visibleFrom(id, 2)].filter((s) => !one.has(s)).sort();
        expect([...g.hopTwo(id).keys()].sort(), id).toEqual(expected);
      }
    }
  });

  it('returns an empty map for an unknown or isolated sector', () => {
    const g = new SectorGraph();
    g.add('island');
    expect(g.hopTwo('island').size).toBe(0);
    expect(g.hopTwo('ghost').size).toBe(0);
  });
});
