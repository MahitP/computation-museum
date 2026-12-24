import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Museum } from '../../src/world/Museum.js';
import { Sector } from '../../src/world/Sector.js';
import { Quality, TIER_SETTINGS } from '../../src/core/Quality.js';
import { LIGHT_PRESETS, SUN_GAIN, FORWARD_BIAS } from '../../src/world/build/LightRig.js';

function fakeScene() {
  return { add: vi.fn(), remove: vi.fn() };
}

function sector(id, { min, max }, lightPreset = 'atrium') {
  return new Sector({ id, bounds: { min, max }, lightPreset });
}

describe('Museum', () => {
  describe('sectorAt', () => {
    it('resolves a point to the sector whose bounds contain it', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('low') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } });
      const b = sector('b', { min: { x: 10, y: -1, z: -5 }, max: { x: 20, y: 5, z: 5 } });
      museum.addSector(a);
      museum.addSector(b);

      expect(museum.sectorAt({ x: 0, y: 0, z: 0 })).toBe('a');
      expect(museum.sectorAt({ x: 15, y: 0, z: 0 })).toBe('b');
    });

    it('falls back to the nearest sector centre when no bounds contain the point', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('low') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } }); // centre (0,2,0)
      const b = sector('b', { min: { x: 100, y: -1, z: 100 }, max: { x: 110, y: 5, z: 110 } }); // centre (105,2,105)
      museum.addSector(a);
      museum.addSector(b);

      // Well outside both boxes (a portal threshold, say), but much closer to a's centre.
      expect(museum.sectorAt({ x: 6, y: 0, z: 0 })).toBe('a');
    });

    it('returns null when there are no sectors at all', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('low') });
      expect(museum.sectorAt({ x: 0, y: 0, z: 0 })).toBeNull();
    });
  });

  describe('update', () => {
    it('applies visibility to only the active sector and its depth-1 neighbors', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('low') });
      // Chain: a - b - c - d. Active at b, so only a/b/c should be visible; d is 2 hops away.
      const a = sector('a', { min: { x: -30, y: -1, z: -5 }, max: { x: -20, y: 5, z: 5 } });
      const b = sector('b', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } });
      const c = sector('c', { min: { x: 20, y: -1, z: -5 }, max: { x: 30, y: 5, z: 5 } });
      const d = sector('d', { min: { x: 45, y: -1, z: -5 }, max: { x: 55, y: 5, z: 5 } });
      museum.addSector(a, ['b']);
      museum.addSector(b, ['a', 'c']);
      museum.addSector(c, ['b', 'd']);
      museum.addSector(d, ['c']);

      museum.update(0.016, { x: 0, y: 0, z: 0 }); // inside b

      expect(museum.activeSectorId).toBe('b');
      expect(a.visible).toBe(true);
      expect(b.visible).toBe(true);
      expect(c.visible).toBe(true);
      expect(d.visible).toBe(false);
    });

    it('ticks only the active sector, with the others gated off', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('low') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } });
      const b = sector('b', { min: { x: 20, y: -1, z: -5 }, max: { x: 30, y: 5, z: 5 } });
      museum.addSector(a);
      museum.addSector(b);
      vi.spyOn(a, 'tick');
      vi.spyOn(b, 'tick');

      museum.update(0.016, { x: 0, y: 0, z: 0 }); // inside a

      expect(a.tick).toHaveBeenCalledWith(0.016, { active: true, dockedExhibit: null, visitor: expect.anything() });
      expect(b.tick).toHaveBeenCalledWith(0.016, { active: false, dockedExhibit: null, visitor: expect.anything() });
    });

    it('forwards the docked exhibit to every sector tick', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('low') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } });
      museum.addSector(a);
      vi.spyOn(a, 'tick');
      const dockedExhibit = { id: 'x' };

      museum.update(0.016, { x: 0, y: 0, z: 0 }, { dockedExhibit });

      expect(a.tick).toHaveBeenCalledWith(0.016, { active: true, dockedExhibit, visitor: { x: 0, y: 0, z: 0 } });
    });

    it('emits onSectorChange only when the resolved sector actually changes', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('low') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } });
      museum.addSector(a);
      const onChange = vi.fn();
      museum.onSectorChange.on(onChange);

      museum.update(0.016, { x: 0, y: 0, z: 0 });
      museum.update(0.016, { x: 1, y: 0, z: 0 });

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith({ from: null, to: 'a' });
    });
  });

  describe('setLightPreset (I2)', () => {
    // The rig is persistent: a doorway re-targets it and LightRig.tick
    // cross-fades. Rebuilding it here used to pop the colour, reallocate the
    // shadow map, and freeze the tier's shadow settings at build time.
    it('re-targets the same rig when crossing into a wing with a different preset', () => {
      const scene = fakeScene();
      const museum = new Museum({ scene, quality: new Quality('medium') });
      const before = museum.lightRig;
      expect(before.preset).toBe('atrium');
      // Stand-in for the shadow map WebGLShadowMap allocates on the first frame.
      const map = { dispose: vi.fn() };
      before.sun.shadow.map = map;
      scene.add.mockClear();
      scene.remove.mockClear();

      museum.setLightPreset('foundations');

      expect(museum.lightRig).toBe(before);
      expect(museum.lightRig.preset).toBe('foundations');
      expect(scene.add).not.toHaveBeenCalled();
      expect(scene.remove).not.toHaveBeenCalled();
      expect(museum.lightRig.sun.shadow.map).toBe(map);
      expect(map.dispose).not.toHaveBeenCalled();
    });

    it('is a no-op — the early-out — when the preset has not changed', () => {
      const scene = fakeScene();
      const museum = new Museum({ scene, quality: new Quality('low') });
      const before = museum.lightRig;
      scene.add.mockClear();
      scene.remove.mockClear();

      museum.setLightPreset('atrium');

      expect(museum.lightRig).toBe(before);
      expect(scene.remove).not.toHaveBeenCalled();
      expect(scene.add).not.toHaveBeenCalled();
    });

    it('re-targets the rig automatically on crossing into a sector with a different preset', () => {
      const scene = fakeScene();
      const museum = new Museum({ scene, quality: new Quality('medium') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } }, 'atrium');
      const b = sector('b', { min: { x: 20, y: -1, z: -5 }, max: { x: 30, y: 5, z: 5 } }, 'foundations');
      museum.addSector(a);
      museum.addSector(b);

      museum.update(0.016, { x: 0, y: 0, z: 0 }); // enters a: still atrium
      expect(museum.lightRig.preset).toBe('atrium');
      const afterA = museum.lightRig;
      const map = { dispose: vi.fn() };
      afterA.sun.shadow.map = map;
      scene.add.mockClear();
      scene.remove.mockClear();

      museum.update(0.016, { x: 25, y: 0, z: 0 }); // enters b: foundations
      expect(museum.lightRig).toBe(afterA);
      expect(museum.lightRig.preset).toBe('foundations');
      expect(scene.add).not.toHaveBeenCalled();
      expect(scene.remove).not.toHaveBeenCalled();
      expect(museum.lightRig.sun.shadow.map).toBe(map);
    });

    it('does not reallocate the light rig on repeated ticks within the same sector', () => {
      const scene = fakeScene();
      const museum = new Museum({ scene, quality: new Quality('low') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } }, 'foundations');
      museum.addSector(a);

      museum.update(0.016, { x: 0, y: 0, z: 0 });
      const rigAfterEntry = museum.lightRig;

      museum.update(0.016, { x: 0.1, y: 0, z: 0 });
      museum.update(0.016, { x: 0.2, y: 0, z: 0 });

      expect(museum.lightRig).toBe(rigAfterEntry);
    });
  });

  describe('the light rig in update', () => {
    it('cross-fades toward the new wing over the following fixed steps', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('medium') });
      const a = sector('a', { min: { x: -5, y: -1, z: -5 }, max: { x: 5, y: 5, z: 5 } }, 'atrium');
      const b = sector('b', { min: { x: 5, y: -1, z: -5 }, max: { x: 15, y: 5, z: 5 } }, 'future');
      museum.addSector(a, ['b']);
      museum.addSector(b, ['a']);
      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      const start = LIGHT_PRESETS.atrium.sunIntensity * SUN_GAIN;
      const end = LIGHT_PRESETS.future.sunIntensity * SUN_GAIN;
      expect(museum.lightRig.sun.intensity).toBeCloseTo(start, 12);

      museum.update(1 / 60, { x: 10, y: 0, z: 0 });
      const first = museum.lightRig.sun.intensity;
      expect(first).toBeLessThan(start);
      expect(first).toBeGreaterThan(end);
      for (let i = 0; i < 180; i += 1) museum.update(1 / 60, { x: 10, y: 0, z: 0 });
      expect(museum.lightRig.sun.intensity).toBeCloseTo(end, 4);
    });

    it('leads the shadow frustum along the camera heading', () => {
      const camera = new THREE.PerspectiveCamera(58, 1.6, 0.1, 400);
      camera.position.set(0, 2.4, 5.4);
      camera.lookAt(0, 1, -10); // looking north, down -z
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('medium'), camera });
      const a = sector('a', { min: { x: -20, y: -1, z: -20 }, max: { x: 20, y: 5, z: 20 } });
      museum.addSector(a);

      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      const target = museum.lightRig.sun.target.position;
      const ideal = new THREE.Vector3(0, 0, -FORWARD_BIAS * 12);
      expect(target.distanceTo(ideal)).toBeLessThanOrEqual(museum.lightRig.texelSize);

      camera.lookAt(10, 2.4, 5.4); // now east, +x
      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      expect(target.distanceTo(new THREE.Vector3(FORWARD_BIAS * 12, 0, 0)))
        .toBeLessThanOrEqual(museum.lightRig.texelSize);
    });

    it('centres the frustum on the visitor when it has no camera', () => {
      const museum = new Museum({ scene: fakeScene(), quality: new Quality('medium') });
      museum.addSector(sector('a', { min: { x: -20, y: -1, z: -20 }, max: { x: 20, y: 5, z: 20 } }));
      museum.update(1 / 60, { x: 3, y: 0, z: -4 });
      expect(museum.lightRig.sun.target.position.distanceTo(new THREE.Vector3(3, 0, -4)))
        .toBeLessThanOrEqual(museum.lightRig.texelSize);
    });
  });

  describe('spot pool (B6)', () => {
    /** A sector with `n` exhibit spots, each in its own exhibit group as presenters build them. */
    const litSector = (id, x0, n, lightPreset = 'atrium') => {
      const s = sector(id, { min: { x: x0, y: -1, z: -10 }, max: { x: x0 + 20, y: 8, z: 10 } }, lightPreset);
      for (let i = 0; i < n; i += 1) {
        const exhibit = new THREE.Group();
        exhibit.position.set(x0 + 4 + i * 4, 0, -6);
        const spot = new THREE.SpotLight(0xe4ecf2, 8 + i, 6.5, 0.36, 0.75, 1.5);
        spot.position.set(0, 4.2, 0.9);
        spot.target.position.set(0, 1.2, -0.4);
        exhibit.add(spot, spot.target);
        s.add(exhibit);
      }
      return s;
    };
    const spotsUnder = (object) => {
      let n = 0;
      object.traverse((o) => { if (o.isSpotLight) n += 1; });
      return n;
    };
    /** A row a - b - c - d, 20 m apart and abutting, with 3, 2, 3 and 2 spots. */
    const row = (tier) => {
      const scene = new THREE.Scene();
      const museum = new Museum({ scene, quality: new Quality(tier) });
      const a = museum.addSector(litSector('a', -10, 3), ['b']);
      const b = museum.addSector(litSector('b', 10, 2), ['a', 'c']);
      const c = museum.addSector(litSector('c', 30, 3), ['b', 'd']);
      const d = museum.addSector(litSector('d', 50, 2), ['c']);
      return { scene, museum, a, b, c, d };
    };

    it('harvests every exhibit spot into the pool, in world space, leaving none in the sectors', () => {
      const { scene, museum, a, b, c, d } = row('medium');
      const before = a.group.children[0].children[0];
      before.updateWorldMatrix(true, false);
      const worldPosition = before.getWorldPosition(new THREE.Vector3());
      const worldTarget = before.target.getWorldPosition(new THREE.Vector3());

      expect(museum.harvestExhibitSpots()).toBe(10);

      for (const s of [a, b, c, d]) expect(spotsUnder(s.group)).toBe(0);
      expect(spotsUnder(scene)).toBe(TIER_SETTINGS.medium.spotPoolSize);
      const first = museum.spots[0];
      expect(first.sectorId).toBe('a');
      expect(first.position.distanceTo(worldPosition)).toBeLessThan(1e-12);
      expect(first.target.distanceTo(worldTarget)).toBeLessThan(1e-12);
      expect([first.intensity, first.distance, first.angle, first.penumbra, first.decay])
        .toEqual([8, 6.5, 0.36, 0.75, 1.5]);
      // A second call finds nothing left.
      expect(museum.harvestExhibitSpots()).toBe(0);
      expect(museum.spots).toHaveLength(10);
    });

    it('keeps the light count at spotPoolSize across sector changes', () => {
      const { scene, museum } = row('medium');
      museum.harvestExhibitSpots();
      const size = TIER_SETTINGS.medium.spotPoolSize;
      const lights = () => {
        let n = 0;
        scene.traverseVisible((o) => { if (o.isLight && o.isSpotLight) n += 1; });
        return n;
      };
      for (const x of [0, 20, 40, 60, 40]) {
        museum.update(1 / 60, { x, y: 0, z: 0 });
        expect(museum.spotPool.size).toBe(size);
        expect(lights()).toBe(size);
      }
    });

    it('lights the active sector and its nearest neighbours, never a sector out of reach', () => {
      const { museum } = row('low'); // four slots
      museum.harvestExhibitSpots();
      museum.update(1 / 60, { x: 20, y: 0, z: 0 }); // in b: a, b, c reachable (8 spots), d not
      const lit = museum.spotPool.occupants.filter(Boolean);
      expect(lit).toHaveLength(4);
      // b's own two always, then the nearest two neighbours'.
      expect(lit.filter((s) => s.sectorId === 'b')).toHaveLength(2);
      expect(lit.every((s) => s.sectorId !== 'd')).toBe(true);
      // The first assignment of the visit is lit at once, not faded in.
      const intensities = museum.spotPool.lights.map((l) => l.intensity).sort((p, q) => p - q);
      expect(intensities.every((v) => v >= 8)).toBe(true);
    });

    it('re-ranks within a sector every 30 fixed steps as the visitor walks', () => {
      const { museum } = row('low');
      museum.harvestExhibitSpots();
      museum.update(1 / 60, { x: 11, y: 0, z: 0 }); // b, at its west end: a's spots are nearest
      const nearA = museum.spotPool.occupants.filter(Boolean).map((s) => s.sectorId).sort();
      expect(nearA).toEqual(['a', 'a', 'b', 'b']);
      // b's east end. Within a second the ranking is redone and the fades finish.
      for (let i = 0; i < 29; i += 1) museum.update(1 / 60, { x: 29, y: 0, z: 0 });
      expect(museum.spotPool.occupants.filter(Boolean).map((s) => s.sectorId).sort()).toEqual(nearA);
      for (let i = 0; i < 60; i += 1) museum.update(1 / 60, { x: 29, y: 0, z: 0 });
      const nearC = museum.spotPool.occupants.filter(Boolean).map((s) => s.sectorId).sort();
      expect(nearC).toEqual(['b', 'b', 'c', 'c']);
      // b's spots kept their slots and their light throughout.
      museum.spotPool.occupants.forEach((s, i) => {
        if (s.sectorId === 'b') expect(museum.spotPool.lights[i].intensity).toBeCloseTo(s.intensity, 6);
      });
    });

    it('resizes the pool when the tier changes', () => {
      const { scene, museum } = row('medium');
      museum.harvestExhibitSpots();
      museum.update(1 / 60, { x: 20, y: 0, z: 0 });
      museum.quality.setTier('high');
      expect(museum.spotPool.size).toBe(TIER_SETTINGS.high.spotPoolSize);
      expect(spotsUnder(scene)).toBe(TIER_SETTINGS.high.spotPoolSize);
      museum.quality.setTier('low');
      expect(museum.spotPool.size).toBe(TIER_SETTINGS.low.spotPoolSize);
      expect(museum.spotPool.occupants.filter(Boolean)).toHaveLength(4);
    });
  });

  describe('portal visibility (B6)', () => {
    /** Abutting rooms along x: a [-30,-10], b [-10,10], c [10,30], d [30,50]. */
    const enfilade = (tier) => {
      const museum = new Museum({ scene: new THREE.Scene(), quality: new Quality(tier) });
      const box = (x0) => ({ min: { x: x0, y: -1, z: -8 }, max: { x: x0 + 20, y: 7, z: 8 } });
      const a = museum.addSector(sector('a', box(-30)), ['b']);
      const b = museum.addSector(sector('b', box(-10)), ['a', 'c']);
      const c = museum.addSector(sector('c', box(10)), ['b', 'd']);
      const d = museum.addSector(sector('d', box(30)), ['c']);
      return { museum, a, b, c, d };
    };
    const camera = () => {
      const cam = new THREE.PerspectiveCamera(58, 1.6, 0.1, 400);
      cam.position.set(0, 2.4, 0);
      return cam;
    };

    it('shows a sector two doorways away while its doorway is in view, and hides it when turned away', () => {
      const { museum, a, d } = enfilade('medium');
      museum.update(1 / 60, { x: 0, y: 0, z: 0 }); // in b; a and c are neighbours, d is two away
      expect(d.visible).toBe(false);
      const cam = camera();

      cam.lookAt(10, 2.4, 0); // east, toward c and through it to d
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(true);

      cam.lookAt(-10, 2.4, 0); // west: the c|d wall is behind the camera
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(false);
      expect(a.visible).toBe(true); // a neighbour is never culled by this
    });

    it('defaults to the camera it was given', () => {
      const cam = camera();
      const museum = new Museum({ scene: new THREE.Scene(), quality: new Quality('high'), camera: cam });
      const box = (x0) => ({ min: { x: x0, y: -1, z: -8 }, max: { x: x0 + 20, y: 7, z: 8 } });
      museum.addSector(sector('b', box(-10)), ['c']);
      museum.addSector(sector('c', box(10)), ['b', 'd']);
      const d = museum.addSector(sector('d', box(30)), ['c']);
      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      cam.lookAt(10, 2.4, 0);
      museum.updatePortalVisibility();
      expect(d.visible).toBe(true);
    });

    it('never shows a sector two doorways away on low (sectorDepth 1)', () => {
      const { museum, d } = enfilade('low');
      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      const cam = camera();
      cam.lookAt(10, 2.4, 0);
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(false);
    });

    it('drops hop-2 sectors when the tier falls to low, and takes them back on medium', () => {
      const { museum, d } = enfilade('medium');
      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      const cam = camera();
      cam.lookAt(10, 2.4, 0);
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(true);
      museum.quality.setTier('low');
      expect(d.visible).toBe(false);
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(false);
      museum.quality.setTier('medium');
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(true);
    });

    it('treats a pair whose bounds do not meet as in view, the safe way to be wrong', () => {
      const museum = new Museum({ scene: new THREE.Scene(), quality: new Quality('medium') });
      const box = (x0) => ({ min: { x: x0, y: -1, z: -5 }, max: { x: x0 + 10, y: 5, z: 5 } });
      museum.addSector(sector('b', box(-5)), ['c']);
      museum.addSector(sector('c', box(20)), ['b', 'd']); // gaps between all three
      const d = museum.addSector(sector('d', box(45)), ['c']);
      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      const cam = camera();
      cam.lookAt(-10, 2.4, 0); // facing away
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(true);
    });

    it('shows everything for the prewarm and puts it back afterwards', () => {
      const { museum, a, b, c, d } = enfilade('medium');
      museum.update(1 / 60, { x: 0, y: 0, z: 0 });
      const before = [a, b, c, d].map((s) => s.visible);
      expect(before).toEqual([true, true, true, false]);

      museum.showAllForPrewarm();
      expect([a, b, c, d].every((s) => s.visible)).toBe(true);
      // Portal culling stands down while prewarming.
      const cam = camera();
      cam.lookAt(-10, 2.4, 0);
      museum.updatePortalVisibility(cam);
      expect(d.visible).toBe(true);

      museum.restoreVisibility();
      expect([a, b, c, d].map((s) => s.visible)).toEqual(before);
    });

    it('restores a museum with no active sector yet (boot) to all hidden', () => {
      const { museum, a, b, c, d } = enfilade('medium');
      museum.showAllForPrewarm();
      museum.restoreVisibility();
      expect([a, b, c, d].map((s) => s.visible)).toEqual([false, false, false, false]);
      museum.restoreVisibility(); // harmless without a prewarm
    });
  });
});
