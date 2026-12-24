import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { ExhibitRegistry } from '../../src/exhibits/ExhibitRegistry.js';
import { loadWings } from '../../src/world/WingLoader.js';
import { RoomBuilder } from '../../src/world/build/RoomBuilder.js';

/**
 * After Escape, is the exhibit the visitor just used still the one E engages?
 *
 * audit-6 found every operatePosition beyond its exhibit's radius (the Maze's 4.96 m
 * against 3.4), so once released the visitor stood at the exhibit with its plate dark
 * and E doing nothing. Exhibit.js's OPERATE_CAPTURE (0.75 m around operatePosition)
 * was the fix. This checks it against all sixteen real exhibits where the wings put
 * them, not a stub: release leaves the character where engage stood it
 * (Interaction._release moves nothing), so the visitor's feet are at operatePosition.
 *
 * The presenters' own `build` is skipped (it needs troika, fonts and a GPU-shaped
 * world); position, operatePosition and radius are all set in their constructors.
 */
const presenterModules = () => {
  const root = resolve('src/exhibits');
  return readdirSync(root, { recursive: true })
    .map(String)
    .filter((path) => /presenter\/[^/]+(Exhibit|Pedestal)\.js$/.test(path))
    .map((path) => pathToFileURL(join(root, path)).href);
};

let sync;
const restores = [];
beforeAll(async () => {
  sync = vi.spyOn(Text.prototype, 'sync').mockImplementation(function stubSync() { return this; });
  for (const url of presenterModules()) {
    for (const Klass of Object.values(await import(url))) {
      if (typeof Klass !== 'function' || !Object.hasOwn(Klass.prototype, 'build')) continue;
      const original = Klass.prototype.build;
      Klass.prototype.build = async function skipBuild(ctx) { this.ctx = ctx; };
      restores.push(() => { Klass.prototype.build = original; });
    }
  }
});
afterAll(() => {
  for (const restore of restores) restore();
  sync.mockRestore();
});

describe('re-engaging after Escape', () => {
  it('offers every exhibit again from where it left the visitor', async () => {
    const warn = vi.spyOn(console, 'warn');
    const materials = { get: () => new THREE.MeshBasicMaterial() };
    const physics = new Proxy({}, { get: () => () => ({}) });
    const registry = new ExhibitRegistry();
    await loadWings({
      museum: { addSector: () => {} },
      rooms: new RoomBuilder({ materials, physics }),
      materials,
      registry,
      ctx: { physics, motion: { reduced: false } },
    });
    const exhibits = registry.all;
    expect(exhibits).toHaveLength(16);
    // Dressing.js leaves out, with a warning, any bench or plant that would stand in
    // a doorway, a walking line or an exhibit's operate point: none may, as placed.
    expect(warn.mock.calls.flat().filter((m) => /^Dressing/.test(String(m)))).toEqual([]);
    warn.mockRestore();

    const outsideRadius = [];
    for (const exhibit of exhibits) {
      const o = exhibit.operatePosition;
      const p = exhibit.position;
      if (Math.hypot(o.x - p.x, o.z - p.z) > exhibit.radius) outsideRadius.push(exhibit.id);
      const found = nearestExhibit({ x: o.x, y: o.y, z: o.z }, exhibits);
      expect(found?.exhibit.id, `${exhibit.id} from its operatePosition`).toBe(exhibit.id);
    }
    // The case the capture exists for is real, not hypothetical.
    expect(outsideRadius.length).toBeGreaterThan(0);
  });
});
