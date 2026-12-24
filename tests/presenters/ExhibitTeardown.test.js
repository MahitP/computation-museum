import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { kitCacheSize } from '../../src/world/build/Kit.js';
import { allDiegeticTexts } from '../../src/ui3d/DiegeticText.js';

/**
 * Every exhibit gives back what it built: the kit's shared geometry, its texts and
 * its own materials. Blackjack Architecture collected its casework for disposal and
 * then never disposed it, and nothing noticed.
 */
const root = resolve('src/exhibits');
const modules = readdirSync(root, { recursive: true }).map(String)
  .filter((path) => /presenter\/[^/]+(Exhibit|Pedestal)\.js$/.test(path));

let sync;
const laidOut = new WeakSet();
beforeAll(() => {
  sync = vi.spyOn(Text.prototype, 'sync').mockImplementation(function stubSync() {
    // Hello World's build waits for a text's layout. Once a text only: some handlers
    // sync again, which would never end.
    if (!laidOut.has(this)) {
      laidOut.add(this);
      queueMicrotask(() => this.dispatchEvent({ type: 'synccomplete' }));
    }
    return this;
  });
});
afterAll(() => { sync.mockRestore(); });

const materialsUnder = (group) => {
  const found = new Set();
  group.traverse((n) => { if (n.isMesh && !(n instanceof Text)) for (const m of [n.material].flat()) found.add(m); });
  return found;
};

describe('exhibit teardown', () => {
  it('covers all sixteen', () => { expect(modules).toHaveLength(16); });

  it.each(modules)('%s', async (path) => {
    const Klass = Object.values(await import(pathToFileURL(join(root, path)).href))
      .find((k) => typeof k === 'function' && Object.hasOwn(k.prototype ?? {}, 'build'));
    const materials = new MaterialLibrary(null);
    const lent = [vi.spyOn(materials, 'get'), vi.spyOn(materials, 'withRepeat')];
    const geometries = kitCacheSize();
    const texts = allDiegeticTexts().size;

    const exhibit = new Klass({ position: { x: 0, y: 0, z: 0 } });
    await exhibit.build({ materials, motion: { reduced: false } });
    expect(kitCacheSize()).toBeGreaterThan(geometries);
    const shared = new Set(lent.flatMap((spy) => spy.mock.results.map((r) => r.value)));
    const own = [...materialsUnder(exhibit.group)].filter((m) => !shared.has(m));
    const gone = new Set();
    for (const m of own) m.addEventListener('dispose', () => gone.add(m));

    // Sector.dispose's order.
    exhibit.dispose();
    exhibit.disposeBriefing();
    expect(kitCacheSize(), 'kit geometry still held').toBe(geometries);
    expect(allDiegeticTexts().size, 'texts still live').toBe(texts);
    expect(own.filter((m) => !gone.has(m)).map((m) => `${m.type} #${m.color?.getHexString()}`), 'materials never disposed').toEqual([]);
  });
});
