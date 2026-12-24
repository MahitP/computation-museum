import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { EngagePlate, ENGAGE_PEAK_EMISSIVE } from '../../src/ui3d/EngagePlate.js';
import { allDiegeticTexts } from '../../src/ui3d/DiegeticText.js';

/**
 * The plate's label swap and its teardown.
 *
 * A real plate cannot be built in Node without stubbing troika (`createText` syncs
 * through troika's worker, which needs a browser; the glow tests below stub it). Here
 * the plate is assembled the way the constructor leaves it,
 * with a stand-in text that records what is done to it, and the methods under test run
 * on that. The constructor's own contract (`_label` set from `label`) is checked in its
 * source.
 */
function plateWith(label = 'PLAY  [E]') {
  const plate = Object.create(EngagePlate.prototype);
  plate._label = label;
  plate._text = { text: label, sync: vi.fn(), dispose: vi.fn(), parent: null };
  plate._material = new THREE.MeshStandardMaterial();
  plate._geometry = new THREE.BoxGeometry(0.5, 0.1, 0.012);
  return plate;
}

describe('EngagePlate.setLabel', () => {
  it('changes the words and re-typesets once', () => {
    const plate = plateWith();
    plate.setLabel('PLAY  [WASD]');
    expect(plate.label).toBe('PLAY  [WASD]');
    expect(plate._text.text).toBe('PLAY  [WASD]');
    expect(plate._text.sync).toHaveBeenCalledTimes(1);
  });

  it('does not re-typeset an unchanged label, which would be a worker round-trip for nothing', () => {
    const plate = plateWith();
    plate.setLabel('PLAY  [E]');
    expect(plate._text.sync).not.toHaveBeenCalled();
  });

  it('ignores an empty label rather than blanking the plate', () => {
    const plate = plateWith();
    for (const text of ['', null, undefined]) plate.setLabel(text);
    expect(plate.label).toBe('PLAY  [E]');
    expect(plate._text.sync).not.toHaveBeenCalled();
  });

  it('swaps back and forth, as engage and release will', () => {
    const plate = plateWith();
    plate.setLabel('PLAY  [WASD]');
    plate.setLabel('PLAY  [E]');
    expect(plate._text.text).toBe('PLAY  [E]');
    expect(plate._text.sync).toHaveBeenCalledTimes(2);
  });

  it('records the constructor label, so the first swap back is recognised as a no-op', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/ui3d/EngagePlate.js', 'utf8');
    const ctor = source.slice(source.indexOf('constructor('), source.indexOf('setActive('));
    expect(ctor).toMatch(/this\._label = worded\(label\);/);
    expect(ctor).toMatch(/text: this\._label,/);
  });
});

describe('EngagePlate.dispose', () => {
  it('disposes its material and geometry, and its text through disposeText', () => {
    const plate = plateWith();
    const live = allDiegeticTexts();
    live.add(plate._text); // as createText would have
    const parent = new THREE.Group();
    plate._text.parent = parent;
    parent.remove = vi.fn();
    const material = vi.fn();
    const geometry = vi.fn();
    plate._material.addEventListener('dispose', material);
    plate._geometry.addEventListener('dispose', geometry);

    plate.dispose();

    expect(material).toHaveBeenCalledTimes(1);
    expect(geometry).toHaveBeenCalledTimes(1);
    expect(plate._text.dispose).toHaveBeenCalledTimes(1);
    expect(live.has(plate._text)).toBe(false); // out of the culler's live set
    expect(parent.remove).toHaveBeenCalledWith(plate._text);
  });
});

/**
 * The engage plate's glow is set by one exported constant, which the bloom
 * budget reads; this pins that the plate really uses it.
 */
const settle = (plate, { elapsed = 0, reduced = true } = {}) => {
  for (let i = 0; i < 240; i += 1) plate.tick(1 / 60, elapsed, reduced);
};

describe('EngagePlate glow', () => {
  // troika's `sync()` is stubbed because it would fetch the font; the plate is
  // otherwise built for real, through createText.
  let sync;
  beforeAll(() => {
    sync = vi.spyOn(Text.prototype, 'sync').mockImplementation(function stubSync() { return this; });
  });
  afterAll(() => { sync.mockRestore(); });

  it('peaks at ENGAGE_PEAK_EMISSIVE once active', () => {
    expect(ENGAGE_PEAK_EMISSIVE).toBe(1);
    const plate = new EngagePlate();
    plate.setActive(true);
    settle(plate);
    expect(plate._material.emissiveIntensity).toBeCloseTo(ENGAGE_PEAK_EMISSIVE, 6);
    plate.dispose();
  });

  it('only ever breathes below the peak', () => {
    const plate = new EngagePlate();
    plate.setActive(true);
    settle(plate);
    let max = 0;
    let min = Infinity;
    for (let t = 0; t < 6; t += 1 / 60) {
      plate.tick(1 / 60, t, false);
      max = Math.max(max, plate._material.emissiveIntensity);
      min = Math.min(min, plate._material.emissiveIntensity);
    }
    expect(max).toBeLessThanOrEqual(ENGAGE_PEAK_EMISSIVE + 1e-9);
    expect(min).toBeCloseTo(0.7 * ENGAGE_PEAK_EMISSIVE, 2);
    plate.dispose();
  });

  it('goes dark again when the visitor leaves', () => {
    const plate = new EngagePlate();
    plate.setActive(true);
    settle(plate);
    plate.setActive(false);
    settle(plate);
    expect(plate._material.emissiveIntensity).toBeLessThan(1e-6);
    plate.dispose();
  });

  /** The spread of the emissive over a few seconds of an active plate. */
  const swing = (plate, reduced) => {
    let max = 0;
    let min = Infinity;
    for (let t = 0; t < 6; t += 1 / 60) {
      if (reduced === undefined) plate.tick(1 / 60, t);
      else plate.tick(1 / 60, t, reduced);
      max = Math.max(max, plate._material.emissiveIntensity);
      min = Math.min(min, plate._material.emissiveIntensity);
    }
    return max - min;
  };

  it('holds still for a reduced-motion visitor when the call site passes nothing', () => {
    // The six presenters audit-6 found calling tick(dt, elapsed) with no third
    // argument: the plate's own motion setting now decides.
    const plate = new EngagePlate({ motion: { reduced: true } });
    plate.setActive(true);
    settle(plate);
    expect(swing(plate)).toBeLessThan(1e-9);
    plate.dispose();
  });

  it('still breathes for everyone else', () => {
    const plate = new EngagePlate({ motion: { reduced: false } });
    plate.setActive(true);
    settle(plate);
    expect(swing(plate)).toBeGreaterThan(0.25);
    plate.dispose();
  });

  it('reads the setting live, so changing it mid-visit takes effect', () => {
    const motion = { reduced: false };
    const plate = new EngagePlate();
    plate.setMotion(motion);
    plate.setActive(true);
    settle(plate);
    expect(swing(plate)).toBeGreaterThan(0.25);
    motion.reduced = true;
    expect(swing(plate)).toBeLessThan(1e-9);
    plate.dispose();
  });

  it('lets an explicit argument win over the plate setting', () => {
    const plate = new EngagePlate({ motion: { reduced: true } });
    plate.setActive(true);
    settle(plate);
    expect(swing(plate, false)).toBeGreaterThan(0.25);
    plate.dispose();
  });
});
