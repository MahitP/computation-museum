import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sector } from '../../src/world/Sector.js';
import { Museum } from '../../src/world/Museum.js';
import { Quality, TIERS } from '../../src/core/Quality.js';

/**
 * Guard for the teardown chain.
 *
 * Roughly forty `dispose()` methods across the exhibits and their components were
 * correct and completely unreachable: nothing disposed an exhibit, a sector, or
 * the museum, so every one was dead code that looked load-bearing. These tests
 * exist so that cannot silently become true again — the chain is the only thing
 * making all of those methods mean anything.
 */
const stubExhibit = (id) => ({
  id,
  group: new THREE.Group(),
  dispose: vi.fn(),
  disposeBriefing: vi.fn(),
});

const sectorAt = (id) => new Sector({
  id,
  bounds: { min: { x: -1, y: -1, z: -1 }, max: { x: 1, y: 1, z: 1 } },
});

describe('Sector.dispose', () => {
  it('disposes each exhibit\'s briefing as well as the exhibit', () => {
    // Nine presenters override `dispose` without calling `super.dispose()`, so a
    // briefing built by the base class is only released if the sector asks for it
    // directly.
    const sector = sectorAt('test');
    const e = stubExhibit('a');
    sector.addExhibit(e);
    sector.dispose();
    expect(e.dispose).toHaveBeenCalledTimes(1);
    expect(e.disposeBriefing).toHaveBeenCalledTimes(1);
  });

  it('tolerates an exhibit with no briefing to dispose', () => {
    const sector = sectorAt('test');
    sector.addExhibit({ id: 'bare', group: new THREE.Group(), dispose: vi.fn() });
    expect(() => sector.dispose()).not.toThrow();
  });

  it('disposes every exhibit it holds', () => {
    const sector = sectorAt('test');
    const a = stubExhibit('a');
    const b = stubExhibit('b');
    sector.addExhibit(a);
    sector.addExhibit(b);

    sector.dispose();

    expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(b.dispose).toHaveBeenCalledTimes(1);
  });

  it('disposes the geometry of its own architecture', () => {
    const sector = sectorAt('test');
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial();
    sector.add(new THREE.Mesh(geometry, material));

    const geometryDisposed = vi.fn();
    geometry.addEventListener('dispose', geometryDisposed);

    sector.dispose();
    expect(geometryDisposed).toHaveBeenCalled();
  });

  it('leaves shared materials alone', () => {
    // Materials come from the shared MaterialLibrary. A sector disposing them
    // would blank every other sector that asked for the same concrete.
    const sector = sectorAt('test');
    const material = new THREE.MeshStandardMaterial();
    const materialDisposed = vi.fn();
    material.addEventListener('dispose', materialDisposed);
    sector.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));

    sector.dispose();
    expect(materialDisposed).not.toHaveBeenCalled();
  });

  it('empties itself, so a second call is harmless', () => {
    const sector = sectorAt('test');
    const exhibit = stubExhibit('a');
    sector.addExhibit(exhibit);

    sector.dispose();
    sector.dispose();

    expect(exhibit.dispose).toHaveBeenCalledTimes(1);
    expect(sector.exhibits).toHaveLength(0);
  });

  it('tolerates an exhibit with no dispose method', () => {
    const sector = sectorAt('test');
    sector.addExhibit({ id: 'bare', group: new THREE.Group() });
    expect(() => sector.dispose()).not.toThrow();
  });

  it('detaches its group from the scene graph', () => {
    const scene = new THREE.Scene();
    const sector = sectorAt('test');
    scene.add(sector.group);
    sector.dispose();
    expect(sector.group.parent).toBeNull();
  });
});

describe('Museum.dispose', () => {
  const museumWith = (...ids) => {
    const scene = new THREE.Scene();
    const museum = new Museum({ scene, quality: new Quality(TIERS.LOW) });
    const sectors = ids.map((id) => {
      const sector = sectorAt(id);
      museum.addSector(sector, []);
      return sector;
    });
    return { museum, sectors, scene };
  };

  it('reaches every exhibit in every sector', () => {
    // The end-to-end claim: one call at page teardown reaches the deepest
    // component dispose in the building.
    const { museum, sectors } = museumWith('one', 'two');
    const exhibits = sectors.map((s, i) => {
      const e = stubExhibit(`e${i}`);
      s.addExhibit(e);
      return e;
    });

    museum.dispose();

    for (const e of exhibits) expect(e.dispose).toHaveBeenCalledTimes(1);
  });

  it('forgets its sectors', () => {
    const { museum } = museumWith('one', 'two');
    museum.dispose();
    expect(museum.sectors.size).toBe(0);
  });

  it('removes the light rig from the scene', () => {
    const { museum, scene } = museumWith('one');
    const rig = museum.lightRig.group;
    expect(scene.children).toContain(rig);
    museum.dispose();
    expect(scene.children).not.toContain(rig);
  });

  it('removes the spot pool from the scene and frees its lights', () => {
    const { museum, scene } = museumWith('one');
    const pool = museum.spotPool.group;
    expect(scene.children).toContain(pool);
    const lights = museum.spotPool.lights;
    expect(lights.length).toBeGreaterThan(0);
    const disposed = lights.map((light) => vi.spyOn(light, 'dispose'));

    museum.dispose();

    expect(scene.children).not.toContain(pool);
    for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1);
    let stray = 0;
    scene.traverse((o) => { if (o.isLight) stray += 1; });
    expect(stray).toBe(0);
  });

  it('stops following the tier once disposed', () => {
    const scene = new THREE.Scene();
    const quality = new Quality(TIERS.LOW);
    const museum = new Museum({ scene, quality });
    museum.dispose();
    expect(quality.onChange.count).toBe(0);
    expect(() => quality.setTier(TIERS.HIGH)).not.toThrow();
  });

  it('is safe to call twice', () => {
    const { museum } = museumWith('one');
    museum.dispose();
    expect(() => museum.dispose()).not.toThrow();
  });
});
