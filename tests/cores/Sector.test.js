import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { Sector } from '../../src/world/Sector.js';

function bounds({ minX = -5, minY = -1, minZ = -5, maxX = 5, maxY = 5, maxZ = 5 } = {}) {
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
}

function fakeExhibit(id) {
  return { id, tick: vi.fn(), group: new THREE.Object3D() };
}

describe('Sector', () => {
  it('defaults to the atrium light preset and starts with no exhibits', () => {
    const sector = new Sector({ id: 'a', bounds: bounds() });
    expect(sector.lightPreset).toBe('atrium');
    expect(sector.exhibits).toEqual([]);
  });

  it('names its group after the sector id and starts hidden', () => {
    const sector = new Sector({ id: 'gallery', bounds: bounds() });
    expect(sector.group.name).toBe('sector:gallery');
    expect(sector.visible).toBe(false);
  });

  it('add() adds an object to the group and returns itself for chaining', () => {
    const sector = new Sector({ id: 'a', bounds: bounds() });
    const obj = new THREE.Object3D();
    obj.name = 'wall';
    const result = sector.add(obj);
    expect(sector.group.children).toContain(obj);
    expect(result).toBe(sector);
  });

  it('addExhibit() tracks the exhibit and adds its group to the sector group', () => {
    const sector = new Sector({ id: 'a', bounds: bounds() });
    const exhibit = fakeExhibit('x');
    const result = sector.addExhibit(exhibit);
    expect(sector.exhibits).toEqual([exhibit]);
    expect(sector.group.children).toContain(exhibit.group);
    expect(result).toBe(sector);
  });

  it('setVisible toggles the group visibility', () => {
    const sector = new Sector({ id: 'a', bounds: bounds() });
    sector.setVisible(true);
    expect(sector.visible).toBe(true);
    sector.setVisible(false);
    expect(sector.visible).toBe(false);
  });

  describe('contains', () => {
    it('is true for a point inside the bounds', () => {
      const sector = new Sector({ id: 'a', bounds: bounds() });
      expect(sector.contains({ x: 0, y: 0, z: 0 })).toBe(true);
    });

    it('is true for a point exactly on the boundary', () => {
      const sector = new Sector({ id: 'a', bounds: bounds() });
      expect(sector.contains({ x: 5, y: 5, z: 5 })).toBe(true);
    });

    it('is false for a point outside the horizontal bounds', () => {
      const sector = new Sector({ id: 'a', bounds: bounds() });
      expect(sector.contains({ x: 50, y: 0, z: 0 })).toBe(false);
    });

    it('is false for a point outside the vertical bounds (a different floor)', () => {
      const sector = new Sector({ id: 'a', bounds: bounds() });
      expect(sector.contains({ x: 0, y: 50, z: 0 })).toBe(false);
    });
  });

  describe('tick', () => {
    it('does nothing when the sector is not active', () => {
      const sector = new Sector({ id: 'a', bounds: bounds() });
      const exhibit = fakeExhibit('x');
      sector.addExhibit(exhibit);

      sector.tick(0.016, { active: false });

      expect(exhibit.tick).not.toHaveBeenCalled();
    });

    it('ticks every exhibit when active', () => {
      const sector = new Sector({ id: 'a', bounds: bounds() });
      const one = fakeExhibit('one');
      const two = fakeExhibit('two');
      sector.addExhibit(one);
      sector.addExhibit(two);

      sector.tick(0.016, { active: true });

      expect(one.tick).toHaveBeenCalledWith(0.016, { docked: false });
      expect(two.tick).toHaveBeenCalledWith(0.016, { docked: false });
    });

    it('marks only the docked exhibit as docked', () => {
      const sector = new Sector({ id: 'a', bounds: bounds() });
      const one = fakeExhibit('one');
      const two = fakeExhibit('two');
      sector.addExhibit(one);
      sector.addExhibit(two);

      sector.tick(0.016, { active: true, dockedExhibit: two });

      expect(one.tick).toHaveBeenCalledWith(0.016, { docked: false });
      expect(two.tick).toHaveBeenCalledWith(0.016, { docked: true });
    });
  });
});
