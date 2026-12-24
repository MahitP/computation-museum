import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Plaque, layoutPlaque, estimatePlaque } from '../../src/ui3d/Plaque.js';
import { allDiegeticTexts } from '../../src/ui3d/DiegeticText.js';
import { PLAQUE as gallery } from '../../src/world/wings/Gallery.js';

/**
 * The wall plaque, sized to its text (audit-7: a constant 0.70 m plate, with the
 * Gallery's six-line body hanging 0.43 m below it).
 *
 * troika's `sync` is stubbed (it needs a worker and a fetched font); its result is
 * delivered by hand, as troika does, by setting `textRenderInfo` and dispatching
 * `synccomplete`.
 */
let sync;
beforeAll(() => {
  sync = vi.spyOn(Text.prototype, 'sync').mockImplementation(function stubSync() { return this; });
});
afterAll(() => { sync.mockRestore(); });

const materials = { get: () => new THREE.MeshBasicMaterial() };

/** Hands `text` troika's measurement of a block `height` tall, the way troika would. */
const deliver = (text, height) => {
  // A getter on Text; troika fills the field behind it.
  Object.defineProperty(text, 'textRenderInfo', {
    value: { blockBounds: [0, -height, 1, 0] }, configurable: true,
  });
  text.dispatchEvent({ type: 'synccomplete' });
};

/** The plate's vertical extent in the group's frame. */
const plateSpan = (plaque) => {
  const plate = plaque._plate;
  return { bottom: plate.position.y - plate.scale.y / 2, top: plate.position.y + plate.scale.y / 2 };
};

describe('layoutPlaque', () => {
  it('lays a one-row title out exactly as the plaque always was', () => {
    // 0.16 + label + 0.09 + body + 0.12, title at top - 0.08, body 0.195 below that.
    const laid = layoutPlaque({ titleRows: 1, bodyHeight: 0.3 });
    expect(laid.height).toBeCloseTo(0.16 + 0.105 + 0.09 + 0.3 + 0.12, 12);
    expect(laid.titleY).toBeCloseTo(laid.height / 2 - 0.08, 12);
    expect(laid.titleY - laid.bodyY).toBeCloseTo(0.105 + 0.09, 12);
    expect(laid.plateY).toBe(0);
  });

  it('pushes the rule and body down for a title that wraps', () => {
    const one = layoutPlaque({ titleRows: 1, bodyHeight: 0.3 });
    const two = layoutPlaque({ titleRows: 2, bodyHeight: 0.3 });
    expect(two.height - one.height).toBeCloseTo(0.105 * 1.45, 12);
    expect((two.titleY - two.ruleY) - (one.titleY - one.ruleY)).toBeCloseTo(0.105 * 1.45, 12);
  });

  it('keeps the bottom edge at the origin when anchored at the bottom', () => {
    for (const bodyHeight of [0.1, 0.5, 0.9]) {
      const laid = layoutPlaque({ titleRows: 1, bodyHeight, anchor: 'bottom' });
      expect(laid.plateY - laid.height / 2).toBeCloseTo(0, 12);
    }
  });
});

describe('estimatePlaque', () => {
  it('gives the Gallery plaque room for its six-line body, not two', () => {
    const laid = estimatePlaque(gallery);
    expect(laid.bodyHeight / (0.075 * 1.45)).toBeGreaterThanOrEqual(6);
    expect(laid.height).toBeGreaterThan(0.70 + 0.4);
  });
});

describe('Plaque', () => {
  it('is the estimated size before troika reports anything', () => {
    const plaque = new Plaque({ ...gallery, materials });
    const estimate = estimatePlaque(gallery);
    expect(plaque.height).toBeCloseTo(estimate.height, 12);
    expect(plaque._plate.scale.y).toBeCloseTo(estimate.height, 12);
    plaque.dispose();
  });

  it('resizes to troika\'s measured body, keeping its centre', () => {
    const plaque = new Plaque({ ...gallery, materials });
    deliver(plaque._bodyText, 0.5);
    expect(plaque.height).toBeCloseTo(layoutPlaque({ titleRows: 1, bodyHeight: 0.5 }).height, 12);
    const { top, bottom } = plateSpan(plaque);
    expect(top + bottom).toBeCloseTo(0, 12);
    // The body hangs from the top, inside the plate.
    expect(plaque._bodyText.position.y - 0.5).toBeGreaterThan(bottom);
    plaque.dispose();
  });

  it('counts the title\'s measured rows', () => {
    const plaque = new Plaque({ ...gallery, materials });
    const before = plaque.height;
    deliver(plaque._titleText, 2 * 0.105 * 1.45);
    expect(plaque.height - before).toBeCloseTo(0.105 * 1.45, 12);
    plaque.dispose();
  });

  it('grows upwards from its foot when anchored at the bottom', () => {
    const plaque = new Plaque({ ...gallery, materials, anchor: 'bottom' });
    deliver(plaque._bodyText, 0.8);
    expect(plateSpan(plaque).bottom).toBeCloseTo(0, 12);
    plaque.dispose();
  });

  it('is torn down by a sector sweep, which calls dispose on every node', () => {
    const plaque = new Plaque({ ...gallery, materials });
    const texts = [plaque._titleText, plaque._bodyText];
    const parent = new THREE.Group();
    parent.add(plaque.group);
    expect(texts.every((t) => allDiegeticTexts().has(t))).toBe(true);
    parent.traverse((node) => node.dispose?.());
    expect(texts.some((t) => allDiegeticTexts().has(t))).toBe(false);
    // Disposed, it ignores a late layout and a second dispose.
    const height = plaque.height;
    deliver(plaque._bodyText, 2);
    expect(plaque.height).toBe(height);
    expect(() => plaque.dispose()).not.toThrow();
  });
});
