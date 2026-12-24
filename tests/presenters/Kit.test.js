import {
  describe, it, expect, vi, beforeEach,
} from 'vitest';
import * as THREE from 'three';
import * as Kit from '../../src/world/build/Kit.js';
import { MaterialLibrary, SURFACE_REPEAT_PER_M } from '../../src/world/build/Materials.js';

const size = (geometry) => {
  geometry.computeBoundingBox();
  return geometry.boundingBox.getSize(new THREE.Vector3()).toArray();
};
const close = (actual, expected, digits = 6) => {
  expected.forEach((v, i) => expect(actual[i], `axis ${i}`).toBeCloseTo(v, digits));
};
/** The bounds of an object's meshes in its own frame. */
const bounds = (object) => {
  object.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(object);
};

let materials;
beforeEach(() => { materials = new MaterialLibrary(null); });

describe('Kit geometry — outer sizes are exact', () => {
  it.each([
    ['roundedBox', () => Kit.roundedBox(0.4, 0.1, 0.2, 0.015), [0.4, 0.1, 0.2]],
    ['roundedPanel', () => Kit.roundedPanel(1.6, 1.1, 0.03, 0.006), [1.6, 1.1, 0.03]],
    ['chamferedSlab', () => Kit.chamferedSlab(0.9, 0.025, 0.5, 0.004), [0.9, 0.025, 0.5]],
    ['frame', () => Kit.frame(0.6, 0.4, 0.012, 0.02), [0.6, 0.4, 0.012]],
    ['tube', () => Kit.tube(0.019, 1.0), [0.038, 1.0, 0.038]],
    ['discPlate', () => Kit.discPlate(0.2, 0.012), [0.4, 0.012, 0.4]],
    ['standoff', () => Kit.standoff(0.006, 0.018), [0.012, 0.012, 0.018]],
    ['keyCap', () => Kit.keyCap(0.05, 0.05, 0.02), [0.05, 0.02, 0.05]],
    ['knob', () => Kit.knob(0.02, 0.025), [0.04, 0.025, 0.04]],
    ['pushButton', () => Kit.pushButton(0.015, 0.012), [0.03, 0.012, 0.03]],
  ])('%s', (name, make, expected) => {
    // Lathed and knurled parts are polygons: the extreme vertex sits on the radius
    // only where a segment lands on the axis, so x and z are checked to 0.2 mm.
    const digits = ['tube', 'discPlate', 'standoff', 'knob', 'pushButton'].includes(name) ? 3 : 6;
    close(size(make()), expected, digits);
  });

  it('puts parts that stand on something on y = 0, and the rest on the origin', () => {
    for (const g of [Kit.tube(0.02, 1), Kit.discPlate(), Kit.keyCap(0.04, 0.04, 0.02), Kit.knob(0.02, 0.03), Kit.pushButton(0.015, 0.01)]) {
      expect(g.boundingBox.min.y).toBeCloseTo(0, 6);
    }
    const box = Kit.roundedBox(0.3, 0.2, 0.1).boundingBox.getCenter(new THREE.Vector3());
    close(box.toArray(), [0, 0, 0]);
    expect(Kit.standoff().boundingBox.min.z).toBeCloseTo(0, 6);
  });

  it('dishes a key cap\'s top without changing its outer size', () => {
    const cap = Kit.keyCap(0.05, 0.05, 0.02, { dish: 0.0015 });
    const pos = cap.getAttribute('position');
    const nrm = cap.getAttribute('normal');
    let centreTop = -Infinity;
    let tilted = 0;
    for (let i = 0; i < pos.count; i += 1) {
      if (Math.abs(pos.getX(i)) < 0.004 && Math.abs(pos.getZ(i)) < 0.015 && pos.getY(i) > 0.015) centreTop = Math.max(centreTop, pos.getY(i));
      if (pos.getY(i) > 0.0185 && pos.getY(i) < 0.0199 && Math.abs(nrm.getX(i)) > 0.01) tilted += 1;
    }
    expect(centreTop).toBeLessThan(0.02 - 0.0013);
    // The scoop is in the normals too, so it shades.
    expect(tilted).toBeGreaterThan(0);
    expect(cap.boundingBox.max.y).toBeCloseTo(0.02, 6);
  });

  it('knurls a knob\'s skirt and leaves the cap ring smooth', () => {
    const plain = Kit.knob(0.02, 0.03, { knurl: false });
    const knurled = Kit.knob(0.02, 0.03);
    expect(knurled).not.toBe(plain);
    const radii = (g, y0, y1) => {
      const pos = g.getAttribute('position');
      const out = new Set();
      for (let i = 0; i < pos.count; i += 1) {
        const y = pos.getY(i);
        if (y > y0 && y < y1) out.add(Math.hypot(pos.getX(i), pos.getZ(i)).toFixed(5));
      }
      return out;
    };
    expect(radii(plain, 0.001, 0.022).size).toBe(1);
    expect(radii(knurled, 0.001, 0.022).size).toBe(2);
  });
});

describe('Kit geometry — cache and disposal', () => {
  it('hands the same buffer to the same parameters, and a new one to new parameters', () => {
    const a = Kit.roundedBox(0.123, 0.2, 0.3, 0.01);
    const b = Kit.roundedBox(0.123, 0.2, 0.3, 0.01);
    expect(b).toBe(a);
    expect(Kit.roundedBox(0.124, 0.2, 0.3, 0.01)).not.toBe(a);
    // Two plinths of a size share every buffer.
    const p = Kit.plinth(materials, { width: 1.1, depth: 0.6, height: 0.9 });
    const q = Kit.plinth(materials, { width: 1.1, depth: 0.6, height: 0.9 });
    p.children.forEach((child, i) => expect(q.children[i].geometry).toBe(child.geometry));
  });

  it('disposes a geometry when its last user releases it, and drops it from the cache', () => {
    const g = Kit.roundedPanel(0.777, 0.5, 0.02);
    Kit.roundedPanel(0.777, 0.5, 0.02);
    const disposed = vi.fn();
    g.addEventListener('dispose', disposed);
    const before = Kit.kitCacheSize();
    expect(Kit.releaseGeometry(g)).toBe(false);
    expect(disposed).not.toHaveBeenCalled();
    expect(Kit.releaseGeometry(g)).toBe(true);
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(Kit.kitCacheSize()).toBe(before - 1);
    // A fresh call builds a fresh buffer.
    expect(Kit.roundedPanel(0.777, 0.5, 0.02)).not.toBe(g);
    // Not the kit's: ignored.
    expect(Kit.releaseGeometry(new THREE.BoxGeometry())).toBe(false);
  });

  it('disposePart releases each mesh once, leaving materials to the library', () => {
    const part = Kit.screen(materials, { width: 0.611, height: 0.4 });
    const geometries = [];
    part.traverse((n) => { if (n.isMesh) geometries.push(n.geometry); });
    const disposed = vi.fn();
    for (const g of geometries) g.addEventListener('dispose', disposed);
    const materialDisposed = vi.fn();
    materials.get('screen').addEventListener('dispose', materialDisposed);
    Kit.disposePart(part);
    Kit.disposePart(part);
    expect(disposed).toHaveBeenCalledTimes(geometries.length);
    expect(materialDisposed).not.toHaveBeenCalled();
  });
});

describe('Kit geometry — world-metre UVs', () => {
  it('maps one UV unit to one metre on every face, so a per-metre repeat is life-size', () => {
    const g = Kit.roundedBox(0.8, 0.5, 0.3, 0.01);
    const uv = g.getAttribute('uv');
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    let checked = 0;
    for (let i = 0; i < pos.count; i += 1) {
      // A vertex on the flat front face: u = x, v = y.
      if (nrm.getZ(i) > 0.99) {
        expect(uv.getX(i)).toBeCloseTo(pos.getX(i), 6);
        expect(uv.getY(i)).toBeCloseTo(pos.getY(i), 6);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(4);
    // So walnut (1 m tile) shows 0.8 of a tile across a 0.8 m front, and the
    // cast concrete (2.71 m) 0.3 of one.
    expect(0.8 * SURFACE_REPEAT_PER_M.walnut).toBeCloseTo(0.8, 6);
    expect(0.8 * SURFACE_REPEAT_PER_M.concrete).toBeCloseTo(0.8 / 2.71, 6);
  });

  it('gives every kit geometry a UV per vertex', () => {
    for (const g of [Kit.frame(0.5, 0.3, 0.01, 0.02), Kit.knob(0.02, 0.03), Kit.lever(0.12), Kit.chamferedSlab(1, 0.02, 0.5)]) {
      expect(g.getAttribute('uv').count).toBe(g.getAttribute('position').count);
    }
  });
});

describe('Kit parts', () => {
  it('builds a plinth to its outer size on a recessed toe-kick', () => {
    const p = Kit.plinth(materials, { width: 1.5, depth: 0.85, height: 1.0 });
    close(bounds(p).getSize(new THREE.Vector3()).toArray(), [1.5, 1.0, 0.85]);
    expect(bounds(p).min.y).toBeCloseTo(0, 6);
    const kick = p.getObjectByName('toeKick');
    const body = p.getObjectByName('plinthBody');
    close(size(kick.geometry), [1.5 - 2 * Kit.KIT.toeKick.inset, Kit.KIT.toeKick.height, 0.85 - 2 * Kit.KIT.toeKick.inset]);
    expect(kick.material).toBe(materials.get('shadowGap'));
    expect(body.material).toBe(materials.get('walnut'));
    expect([body.castShadow, body.receiveShadow]).toEqual([true, true]);
    expect(Kit.KIT.toeKick.height).toBeGreaterThanOrEqual(0.06);
    expect(Kit.KIT.toeKick.height).toBeLessThanOrEqual(0.08);
    expect(Kit.plinth(materials, { width: 1, depth: 1, height: 1, material: 'concrete' })
      .getObjectByName('plinthBody').material).toBe(materials.get('concrete'));
  });

  it('rakes a console body down toward the visitor', () => {
    const body = Kit.consoleBody(materials, { width: 1.2, depth: 0.6, frontHeight: 0.85, backHeight: 1.05 });
    close(size(body.geometry), [1.2, 1.05, 0.6], 5);
    const pos = body.geometry.getAttribute('position');
    let front = 0;
    let back = 0;
    for (let i = 0; i < pos.count; i += 1) {
      if (pos.getZ(i) > 0.29) front = Math.max(front, pos.getY(i));
      if (pos.getZ(i) < -0.29) back = Math.max(back, pos.getY(i));
    }
    expect(front).toBeLessThan(0.87);
    expect(back).toBeGreaterThan(1.0);
  });

  it('stands a deck top on its shadow gap', () => {
    const deck = Kit.deckTop(materials, { width: 1.0, depth: 0.5 });
    expect(deck.userData.top).toBeCloseTo(Kit.KIT.gap + 0.02, 9);
    const top = deck.getObjectByName('deck');
    expect(top.position.y - 0.01).toBeCloseTo(Kit.KIT.gap, 9);
    expect(deck.getObjectByName('shadowGap').material).toBe(materials.get('shadowGap'));
    expect(top.material).toBe(materials.get('graphite'));
    close(bounds(deck).getSize(new THREE.Vector3()).toArray(), [1.0, Kit.KIT.gap + 0.02, 0.5]);
  });

  it('seats the engage plate inside a brass bezel', () => {
    const strip = Kit.engageStrip(materials, { width: 0.5, height: 0.1 });
    expect(strip.getObjectByName('engageBezel').material).toBe(materials.get('brass'));
    const b = bounds(strip);
    close(b.getSize(new THREE.Vector3()).toArray().slice(0, 2), [0.516, 0.116]);
    expect(b.min.z).toBeCloseTo(0, 6);
    // The plate's front face (its centre + 0.006) stays behind the bezel's front.
    expect(strip.userData.plateZ + 0.006).toBeLessThan(b.max.z);
  });

  it('insets a screen\'s glass behind its bezel, with a face to mount text on', () => {
    const s = Kit.screen(materials, { width: 0.46, height: 0.36, depth: 0.04 });
    close(bounds(s).getSize(new THREE.Vector3()).toArray(), [0.46, 0.36, 0.04], 5);
    const glass = s.getObjectByName('screenGlass');
    expect(glass.material).toBe(materials.get('screen'));
    expect(0.02 - glass.position.z).toBeGreaterThan(Kit.KIT.bezel.inset * 0.8);
    expect(s.userData.glass.width).toBeCloseTo(0.46 - 2 * Kit.KIT.bezel.width, 9);
    expect(s.userData.face.position.z).toBeGreaterThan(glass.position.z);
    expect(s.userData.face.position.z).toBeLessThan(0.02);
  });

  it('stands a stem on a weighted base and hangs a plate on four stand-offs', () => {
    expect(Kit.stem(materials, { length: 0.9 }).material).toBe(materials.get('blackSteel'));
    const base = Kit.basePlate(materials);
    close(size(base.geometry).slice(1, 2), [Kit.KIT.base.thickness]);
    const offs = Kit.standoffs(materials, { width: 0.6, height: 0.4 });
    expect(offs.children).toHaveLength(4);
    expect(offs.children[0].material).toBe(materials.get('brushedSteel'));
    expect(offs.userData.plateZ).toBeGreaterThanOrEqual(0.015);
    expect(offs.userData.plateZ).toBeLessThanOrEqual(0.02);
    // Small hardware takes shadows but casts none.
    expect([offs.children[0].castShadow, offs.children[0].receiveShadow]).toEqual([false, true]);
  });
});

describe('Kit.basePlate', () => {
  it('is round by default and a rounded rectangle given a width and depth, on y = 0 either way', () => {
    const materials = new MaterialLibrary(null);
    const rect = Kit.basePlate(materials, { width: 0.56, depth: 0.38 });
    const b = new THREE.Box3().setFromObject(rect);
    const s = b.getSize(new THREE.Vector3());
    expect([s.x, s.y, s.z].map((v) => +v.toFixed(6))).toEqual([0.56, Kit.KIT.base.thickness, 0.38]);
    expect(b.min.y).toBeCloseTo(0, 6);
    expect(Kit.basePlate(materials).geometry.boundingBox.min.y).toBeCloseTo(0, 6);
  });
});
