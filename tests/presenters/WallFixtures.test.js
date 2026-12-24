import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { wingMarker, markerBox } from '../../src/ui3d/WingMarker.js';
import { ControlsMonolith } from '../../src/ui3d/ControlsMonolith.js';
import { PrinciplePlinth } from '../../src/ui3d/PrinciplePlinth.js';
import { allDiegeticTexts } from '../../src/ui3d/DiegeticText.js';
import { kitCacheSize } from '../../src/world/build/Kit.js';
import { SIGN as architecture } from '../../src/world/wings/SoftwareArchitecture.js';
import { SIGN as gallery } from '../../src/world/wings/Gallery.js';
import { ATRIUM_CONTROLS, NORTH_WALL, ROOM as ATRIUM_ROOM } from '../../src/world/wings/Atrium.js';
import { SIGN as foundations } from '../../src/world/wings/Foundations.js';
import { wrapRowsSans } from '../../src/ui3d/TextMetrics.js';
import { PHILOSOPHY } from '../../src/exhibits/archive/story.js';
import { WallWord } from '../../src/ui3d/WallWord.js';
import { Plaque } from '../../src/ui3d/Plaque.js';
import {
  EMPTY_PLINTH, RESERVED_PLAQUE, reservedPlaqueSeat,
} from '../../src/world/wings/FutureExperiments.js';

/**
 * The wing sign, the controls monolith, the principle plinth and the Future
 * Experiments wing's Reserved plaque, built for real with troika's `sync` stubbed (it
 * needs a worker and a fetched font).
 */
let sync;
beforeAll(() => {
  sync = vi.spyOn(Text.prototype, 'sync').mockImplementation(function stubSync() { return this; });
});
afterAll(() => { sync.mockRestore(); });

const materials = { get: () => new THREE.MeshBasicMaterial() };
const textsUnder = (group) => {
  const found = [];
  group.traverse((node) => { if (node instanceof Text) found.push(node); });
  return found;
};
/** A sector's teardown sweep: `dispose()` on every node, parents first. */
const sweep = (group) => group.traverse((node) => node.dispose?.());

describe('wingMarker', () => {
  it('builds the plate markerBox describes, where it describes it', () => {
    for (const sign of [architecture, gallery]) {
      const { group } = wingMarker({ ...sign, materials });
      group.updateWorldMatrix(true, true);
      const plate = group.getObjectByName('wingSign');
      const built = new THREE.Box3().setFromObject(plate);
      const box = markerBox(sign);
      for (const k of ['x', 'y', 'z']) {
        expect(built.min[k], `${sign.wing} min ${k}`).toBeCloseTo(box.min[k], 6);
        expect(built.max[k], `${sign.wing} max ${k}`).toBeCloseTo(box.max[k], 6);
      }
    }
  });

  it('is torn down by a sector sweep: its texts leave the live set', () => {
    const { group } = wingMarker({ ...gallery, materials });
    const texts = textsUnder(group);
    expect(texts).toHaveLength(2);
    expect(texts.every((t) => allDiegeticTexts().has(t))).toBe(true);
    const parent = new THREE.Group();
    parent.add(group);
    sweep(parent);
    expect(texts.some((t) => allDiegeticTexts().has(t))).toBe(false);
  });

  it('disposes once, however it is reached', () => {
    const marker = wingMarker({ ...gallery, materials });
    const texts = textsUnder(marker.group);
    marker.dispose();
    const after = kitCacheSize();
    marker.group.dispose();
    // Every kit part released, once: the second call gives nothing more back.
    marker.group.traverse((node) => {
      if (node.isMesh && node.geometry?.userData?.kit) expect(node.userData.kitReleased, node.name).toBe(true);
    });
    expect(kitCacheSize()).toBe(after);
    expect(texts.some((t) => allDiegeticTexts().has(t))).toBe(false);
  });
});

describe('ControlsMonolith stand', () => {
  it('stands on the floor and reaches up behind the panel, holding it', () => {
    const monolith = new ControlsMonolith({ rows: ATRIUM_CONTROLS, width: 2.6, materials });
    monolith.place({ x: 0, y: 0, z: 0, height: 1.62 });
    monolith.group.updateWorldMatrix(true, true);
    const stand = new THREE.Box3().setFromObject(monolith._plinth);
    expect(stand.min.y).toBeCloseTo(0, 9);
    // Up into the panel, not short of it or past its top.
    expect(stand.max.y).toBeGreaterThan(1.62 - monolith.height / 2);
    expect(stand.max.y).toBeLessThan(1.62 + monolith.height / 2);
    // Inside the 0.35 m collider the atrium gives it.
    expect(stand.max.z).toBeLessThan(0.175);
    expect(stand.min.z).toBeGreaterThan(-0.175);
    monolith.dispose();
  });

  it('teaches the mute key', () => {
    expect(ATRIUM_CONTROLS.map((row) => row.keys)).toContain('[M]');
  });
});

describe('PrinciplePlinth', () => {
  it('is torn down by a sector sweep: its texts leave the live set', () => {
    const plinth = new PrinciplePlinth({ item: PHILOSOPHY[0], materials });
    const texts = textsUnder(plinth.group);
    expect(texts).toHaveLength(2);
    const parent = new THREE.Group();
    parent.add(plinth.group);
    sweep(parent);
    expect(texts.some((t) => allDiegeticTexts().has(t))).toBe(false);
  });
});

describe('the Reserved plaque', () => {
  /** Built and seated as the Future Experiments wing does, then measured. */
  const seated = (bodyHeight) => {
    const plaque = new Plaque({ ...RESERVED_PLAQUE, materials, anchor: 'bottom' });
    if (bodyHeight !== undefined) {
      Object.defineProperty(plaque._bodyText, 'textRenderInfo', {
        value: { blockBounds: [0, -bodyHeight, 1, 0] }, configurable: true,
      });
      plaque._bodyText.dispatchEvent({ type: 'synccomplete' });
    }
    const seat = reservedPlaqueSeat();
    plaque.group.position.set(seat.x, seat.y, seat.z);
    plaque.group.rotation.x = seat.rotationX;
    plaque.group.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(plaque._plate);
    plaque.dispose();
    return box;
  };
  const top = EMPTY_PLINTH.size.y;
  const half = { x: EMPTY_PLINTH.size.x / 2, z: EMPTY_PLINTH.size.z / 2 };

  it('rests on the plinth top instead of floating in front of it', () => {
    const box = seated();
    expect(box.min.y).toBeGreaterThanOrEqual(top - 1e-9);
    expect(box.min.y).toBeLessThan(top + 0.02);
  });

  it('stays within the plinth top, at the estimate and at any shorter measured size', () => {
    for (const bodyHeight of [undefined, 0.3, 0.5]) {
      const box = seated(bodyHeight);
      expect(box.min.x, String(bodyHeight)).toBeGreaterThanOrEqual(EMPTY_PLINTH.x - half.x);
      expect(box.max.x, String(bodyHeight)).toBeLessThanOrEqual(EMPTY_PLINTH.x + half.x);
      expect(box.min.z, String(bodyHeight)).toBeGreaterThanOrEqual(EMPTY_PLINTH.z - half.z);
      expect(box.max.z, String(bodyHeight)).toBeLessThanOrEqual(EMPTY_PLINTH.z + half.z);
    }
  });

  it('no longer says dynamic resolution scaling is still to come', () => {
    expect(RESERVED_PLAQUE.body).not.toMatch(/resolution/i);
  });
});

describe('the atrium\'s north wall', () => {
  it('sets the name in its three lines, clear of the Foundations sign and the ceiling', () => {
    const { title } = NORTH_WALL;
    const word = new WallWord({ word: title.text, width: title.width, at: { x: title.x, y: title.y, z: 0 } });
    expect(wrapRowsSans(title.text, Infinity, word.size)).toBe(3);
    // The sign hangs over the door on the same wall; the lettering starts after it ends.
    expect(title.x).toBeGreaterThan(markerBox(foundations).max.x + 0.1);
    expect(title.x + title.width).toBeLessThan(ATRIUM_ROOM.size.x / 2 - 0.2);
    expect(title.y).toBeLessThan(ATRIUM_ROOM.size.y - 0.5);
    word.dispose();
  });

  it('keeps Mahit\'s line above the sign, on the wall', () => {
    const { quote } = NORTH_WALL;
    const rows = wrapRowsSans('\u201cMaking computers do things, one commit at a time...\u201d', quote.width, quote.size);
    expect(quote.y - rows * quote.size * 1.12).toBeGreaterThan(markerBox(foundations).max.y);
    expect(quote.x).toBeGreaterThan(-ATRIUM_ROOM.size.x / 2 + 0.2);
    expect(quote.x + quote.width).toBeLessThan(NORTH_WALL.title.x);
  });
});
