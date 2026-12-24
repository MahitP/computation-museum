import { describe, it, expect, vi } from 'vitest';

/**
 * The real wing builders construct troika text, which needs a worker that Node does
 * not have, so each is replaced by a stand-in that records its turn and returns a
 * sector. What is under test is the loader's own contract: build order, one
 * progress tick per wing, and that a tick's promise is awaited before the next
 * wing starts, which is what lets the page paint the bar between wings.
 */
const log = vi.hoisted(() => []);
const wing = (name) => async () => {
  log.push(`build:${name}`);
  return { sector: { id: name } };
};

vi.mock('../../src/world/wings/Atrium.js', () => ({ buildAtrium: wing('atrium') }));
vi.mock('../../src/world/wings/Archive.js', () => ({ buildArchive: wing('archive') }));
vi.mock('../../src/world/wings/Foundations.js', () => ({ buildFoundations: wing('foundations') }));
vi.mock('../../src/world/wings/Algorithms.js', () => ({ buildAlgorithms: wing('algorithms') }));
vi.mock('../../src/world/wings/DataStructures.js', () => ({ buildDataStructures: wing('dataStructures') }));
vi.mock('../../src/world/wings/Graphics.js', () => ({ buildGraphics: wing('graphics') }));
vi.mock('../../src/world/wings/ArtificialIntelligence.js', () => ({
  buildArtificialIntelligence: wing('artificialIntelligence'),
}));
vi.mock('../../src/world/wings/SoftwareArchitecture.js', () => ({
  buildSoftwareArchitecture: wing('softwareArchitecture'),
}));
vi.mock('../../src/world/wings/Gallery.js', () => ({ buildGallery: wing('gallery') }));
vi.mock('../../src/world/wings/FutureExperiments.js', () => ({ buildFutureExperiments: wing('futureExperiments') }));

const { loadWings } = await import('../../src/world/WingLoader.js');

const museumStub = () => ({ addSector: (sector) => log.push(`add:${sector.id}`) });

describe('loadWings', () => {
  it('ticks once per wing, in build order, ending at exactly 1', async () => {
    log.length = 0;
    const ticks = [];
    const sectors = await loadWings({ museum: museumStub(), onProgress: (f) => { ticks.push(f); } });
    expect(sectors).toHaveLength(10);
    expect(ticks).toHaveLength(10);
    expect(ticks.at(-1)).toBe(1);
    for (let i = 0; i < ticks.length; i += 1) expect(ticks[i]).toBeCloseTo((i + 1) / 10, 12);
  });

  it('waits for a tick before building the next wing', async () => {
    log.length = 0;
    let release = null;
    const done = loadWings({
      museum: museumStub(),
      onProgress: (f) => {
        log.push(`tick:${f}`);
        // Hold the first tick open: nothing more may build until it resolves.
        if (f === 0.1) return new Promise((resolve) => { release = resolve; });
        return undefined;
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toEqual(['build:atrium', 'add:atrium', 'tick:0.1']);
    release();
    await done;
    expect(log.slice(3, 6)).toEqual(['build:archive', 'add:archive', 'tick:0.2']);
  });

  it('works without a progress callback', async () => {
    log.length = 0;
    const sectors = await loadWings({ museum: museumStub() });
    expect(sectors.map((s) => s.id)[0]).toBe('atrium');
    expect(sectors.map((s) => s.id).at(-1)).toBe('futureExperiments');
  });
});
