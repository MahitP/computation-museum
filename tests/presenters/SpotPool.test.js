import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SpotPool, SPOT_FADE_TAU, SPOT_SWAP_FRACTION } from '../../src/world/build/SpotPool.js';

const spot = (id, x, intensity = 8) => ({
  id,
  position: new THREE.Vector3(x, 4, -20),
  target: new THREE.Vector3(x, 1, -22),
  color: new THREE.Color(0xe4ecf2),
  intensity,
  distance: 6.5,
  angle: 0.38,
  penumbra: 0.35,
  decay: 1.6,
});

/** Lights three would collect: every SpotLight visible from the scene root. */
const visibleSpotCount = (scene) => {
  let n = 0;
  scene.traverseVisible((o) => { if (o.isSpotLight) n += 1; });
  return n;
};

const run = (pool, seconds, hz = 60) => {
  for (let i = 0; i < Math.round(seconds * hz); i += 1) pool.tick(1 / hz);
};

describe('SpotPool', () => {
  it('puts a named group of dark, shadowless spots, aimed at targets inside it, in the scene', () => {
    const scene = new THREE.Scene();
    const pool = new SpotPool({ scene, size: 6 });
    expect(pool.group.name).toBe('spotPool');
    expect(pool.group.parent).toBe(scene);
    expect(pool.size).toBe(6);
    for (const light of pool.lights) {
      expect(light.isSpotLight).toBe(true);
      expect(light.castShadow).toBe(false);
      expect(light.intensity).toBe(0);
      expect(light.visible).toBe(true);
      expect(light.parent).toBe(pool.group);
      expect(light.target.parent).toBe(pool.group);
    }
  });

  it('never changes the light count when the assignment changes', () => {
    const scene = new THREE.Scene();
    const pool = new SpotPool({ scene, size: 4 });
    expect(visibleSpotCount(scene)).toBe(4);
    const assignments = [
      [spot('a', 0), spot('b', 2), null, null],
      [spot('a', 0), spot('b', 2), spot('c', 4), spot('d', 6)],
      [null, spot('e', 8), null, spot('d', 6)],
      [],
    ];
    for (const slots of assignments) {
      pool.apply(slots);
      run(pool, 0.1);
      expect(visibleSpotCount(scene)).toBe(4);
      expect(pool.lights).toHaveLength(4);
    }
  });

  it('copies a spot onto an empty slot at once and fades it in from 0', () => {
    const pool = new SpotPool({ size: 2 });
    const s = spot('a', 3, 9);
    pool.apply([s, null]);
    const light = pool.lights[0];
    expect(light.intensity).toBe(0);
    expect(light.position.toArray()).toEqual([3, 4, -20]);
    expect(light.target.position.toArray()).toEqual([3, 1, -22]);
    expect(light.color.equals(s.color)).toBe(true);
    expect([light.distance, light.angle, light.penumbra, light.decay]).toEqual([6.5, 0.38, 0.35, 1.6]);

    pool.tick(1 / 60);
    const k = 1 - Math.exp(-(1 / 60) / SPOT_FADE_TAU);
    expect(light.intensity).toBeCloseTo(9 * k, 12);
    run(pool, 2);
    expect(light.intensity).toBeCloseTo(9, 4);
  });

  it('lights at once when asked to be immediate', () => {
    const pool = new SpotPool({ size: 2 });
    pool.apply([spot('a', 0, 7), spot('b', 1, 5)], { immediate: true });
    expect(pool.lights.map((l) => l.intensity)).toEqual([7, 5]);
  });

  it('takes an unused slot to 0', () => {
    const pool = new SpotPool({ size: 3 });
    pool.apply([spot('a', 0), spot('b', 1), spot('c', 2)], { immediate: true });
    pool.apply([spot('a', 0), null, spot('c', 2)]);
    run(pool, 1);
    expect(pool.lights[1].intensity).toBeLessThan(1e-3);
    expect(pool.occupants[1]).toBeNull();
    expect(pool.lights[0].intensity).toBeCloseTo(8, 6);
    expect(pool.lights[2].intensity).toBeCloseTo(8, 6);
  });

  it('fades the old spot out before moving the slot, then fades the new one in', () => {
    const pool = new SpotPool({ size: 1 });
    const light = pool.lights[0];
    pool.apply([spot('a', 0, 10)], { immediate: true });
    pool.apply([spot('b', 5, 6)]);

    // Still the old spot, still where it was, dimming.
    pool.tick(1 / 60);
    expect(pool.occupants[0].id).toBe('a');
    expect(light.position.x).toBe(0);
    const k = 1 - Math.exp(-(1 / 60) / SPOT_FADE_TAU);
    expect(light.intensity).toBeCloseTo(10 * (1 - k), 12);

    // It swaps only once it is nearly dark, so the cut is invisible.
    let swappedAt = null;
    let darkest = Infinity;
    for (let i = 1; i <= 60 && swappedAt === null; i += 1) {
      darkest = Math.min(darkest, light.intensity);
      pool.tick(1 / 60);
      if (pool.occupants[0].id === 'b') swappedAt = i;
    }
    expect(swappedAt).not.toBeNull();
    // The last intensity shown before the swap is no more than one frame's
    // fade above the 5% threshold.
    expect(darkest).toBeLessThan((10 * SPOT_SWAP_FRACTION) / (1 - k));
    expect(light.position.x).toBe(5);
    expect(light.intensity).toBe(0);
    // About 0.36 s: ln(1 / 0.05) x tau.
    expect(swappedAt / 60).toBeCloseTo(Math.log(1 / SPOT_SWAP_FRACTION) * SPOT_FADE_TAU, 1);

    run(pool, 2);
    expect(light.intensity).toBeCloseTo(6, 4);
  });

  it('turns a fade-out back around if the old spot is asked for again', () => {
    const pool = new SpotPool({ size: 1 });
    pool.apply([spot('a', 0, 10)], { immediate: true });
    pool.apply([spot('b', 5)]);
    run(pool, 0.1);
    pool.apply([spot('a', 0, 10)]);
    run(pool, 2);
    expect(pool.occupants[0].id).toBe('a');
    expect(pool.lights[0].intensity).toBeCloseTo(10, 4);
  });

  it('grows and shrinks on a tier change, the new lights dark', () => {
    const scene = new THREE.Scene();
    const pool = new SpotPool({ scene, size: 6 });
    pool.apply([spot('a', 0), spot('b', 1)], { immediate: true });
    pool.resize(8);
    expect(visibleSpotCount(scene)).toBe(8);
    expect(pool.lights.slice(6).map((l) => l.intensity)).toEqual([0, 0]);
    pool.resize(4);
    expect(visibleSpotCount(scene)).toBe(4);
    expect(pool.group.children).toHaveLength(8); // four lights, four targets
    expect(pool.lights[0].intensity).toBe(8);
  });

  it('removes itself and its lights on dispose, and a second dispose is harmless', () => {
    const scene = new THREE.Scene();
    const pool = new SpotPool({ scene, size: 4 });
    pool.dispose();
    expect(scene.children).not.toContain(pool.group);
    expect(pool.size).toBe(0);
    expect(() => pool.dispose()).not.toThrow();
  });
});
