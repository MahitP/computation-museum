import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import {
  LightRig, LIGHT_PRESETS, SUN_GAIN, AMBIENT_GAIN, PRESET_TAU, FORWARD_BIAS, SUN_DIR, SUN_DISTANCE,
} from '../../src/world/build/LightRig.js';
import { Quality, TIER_SETTINGS } from '../../src/core/Quality.js';

const preset = LIGHT_PRESETS;
const linear = (hex) => new THREE.Color(hex);
const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Light-space coordinates of the sun's target, in texels. */
const texelCoords = (rig) => {
  const t = rig.sun.target.position;
  return [t.dot(rig.basisX) / rig.texelSize, t.dot(rig.basisY) / rig.texelSize];
};

describe('LightRig', () => {
  describe('preset tween', () => {
    it('starts at its preset, times the gains and the tier scales', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('medium') });
      expect(rig.preset).toBe('atrium');
      expect(rig.hemisphere.intensity).toBeCloseTo(preset.atrium.ambient * AMBIENT_GAIN, 12);
      expect(rig.sun.intensity).toBeCloseTo(preset.atrium.sunIntensity * SUN_GAIN, 12);
      expect(rig.hemisphere.color.equals(linear(preset.atrium.sky))).toBe(true);
      expect(rig.hemisphere.groundColor.equals(linear(preset.atrium.ground))).toBe(true);
      expect(rig.sun.color.equals(linear(preset.atrium.sun))).toBe(true);
      rig.dispose();
    });

    it('reports the new preset at once but is only part-way there after one 16 ms frame', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('medium') });
      rig.setPreset('future');
      expect(rig.preset).toBe('future');

      rig.tick(0.016);
      const k = 1 - Math.exp(-0.016 / PRESET_TAU);
      const from = preset.atrium.sunIntensity * SUN_GAIN;
      const to = preset.future.sunIntensity * SUN_GAIN;
      expect(rig.sun.intensity).toBeCloseTo(from + (to - from) * k, 12);
      // Strictly between: moving, and nowhere near done.
      expect(rig.sun.intensity).toBeLessThan(from);
      expect(rig.sun.intensity).toBeGreaterThan(from + (to - from) * 0.1);
      expect(rig.hemisphere.intensity).toBeLessThan(preset.atrium.ambient * AMBIENT_GAIN);
      expect(rig.hemisphere.intensity).toBeGreaterThan(preset.future.ambient * AMBIENT_GAIN);
      rig.dispose();
    });

    it('arrives at the target, gains and tier scales applied, within 3 s at 60 Hz', () => {
      const s = TIER_SETTINGS.low;
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('low') });
      rig.setPreset('future');
      for (let i = 0; i < 180; i += 1) rig.tick(1 / 60);
      const near = (a, b) => expect(Math.abs(a - b)).toBeLessThan(1e-4);
      near(rig.sun.intensity, preset.future.sunIntensity * SUN_GAIN * s.sunScale);
      near(rig.hemisphere.intensity, preset.future.ambient * AMBIENT_GAIN * s.ambientScale);
      for (const [light, hex] of [
        [rig.hemisphere.color, preset.future.sky],
        [rig.hemisphere.groundColor, preset.future.ground],
        [rig.sun.color, preset.future.sun],
      ]) {
        const want = linear(hex);
        near(light.r, want.r);
        near(light.g, want.g);
        near(light.b, want.b);
      }
      rig.dispose();
    });

    it('is frame-rate independent: 144 Hz and 60 Hz reach the same point in the same time', () => {
      const a = new LightRig({ preset: 'atrium' });
      const b = new LightRig({ preset: 'atrium' });
      a.setPreset('future');
      b.setPreset('future');
      for (let i = 0; i < 144; i += 1) a.tick(1 / 144);
      for (let i = 0; i < 60; i += 1) b.tick(1 / 60);
      expect(a.sun.intensity).toBeCloseTo(b.sun.intensity, 10);
      expect(a.hemisphere.color.r).toBeCloseTo(b.hemisphere.color.r, 10);
    });

    it('jumps when asked to be immediate', () => {
      const rig = new LightRig({ preset: 'atrium' });
      rig.setPreset('gallery', { immediate: true });
      expect(rig.sun.intensity).toBeCloseTo(preset.gallery.sunIntensity * SUN_GAIN, 12);
    });

    it('rejects a preset that does not exist, rather than lighting nothing', () => {
      expect(() => new LightRig({ preset: 'nowhere' })).toThrow(/unknown preset/);
      const rig = new LightRig({ preset: 'atrium' });
      expect(() => rig.setPreset('nowhere')).toThrow(/unknown preset/);
      expect(rig.preset).toBe('atrium');
    });

    it('keeps the enfilade darkening wing by wing at every tier, gains included', () => {
      // Effective ambient: what a surface facing sideways receives, the mean of
      // sky and ground at the hemisphere's intensity. Foundations is the warmest
      // afternoon; each room east is dimmer, ending in Future's work light.
      const enfilade = ['foundations', 'algorithms', 'dataStructures', 'graphics', 'ai', 'architecture', 'future'];
      for (const tier of ['low', 'medium', 'high']) {
        const rig = new LightRig({ preset: 'atrium', quality: new Quality(tier) });
        const effective = enfilade.map((name) => {
          rig.setPreset(name, { immediate: true });
          const mid = rig.hemisphere.color.clone().lerp(rig.hemisphere.groundColor, 0.5);
          return lum(mid) * rig.hemisphere.intensity;
        });
        for (let i = 1; i < effective.length; i += 1) {
          expect(effective[i], `${tier}: ${enfilade[i - 1]} > ${enfilade[i]}`).toBeLessThan(effective[i - 1]);
        }
        rig.dispose();
      }
    });
  });

  describe('quality', () => {
    it('has no shadow on low, and both lights scaled by the tier', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('low') });
      expect(rig.sun.castShadow).toBe(false);
      expect(rig.texelSize).toBe(0);
      expect(rig.sun.intensity).toBeCloseTo(preset.atrium.sunIntensity * SUN_GAIN * 0.6, 12);
      expect(rig.hemisphere.intensity).toBeCloseTo(preset.atrium.ambient * AMBIENT_GAIN * 1.3, 12);
      rig.dispose();
    });

    it('frames a 1024 map over a 24 m square on medium', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('medium') });
      const { shadow } = rig.sun;
      expect(rig.sun.castShadow).toBe(true);
      expect(shadow.mapSize.x).toBe(1024);
      expect(shadow.mapSize.y).toBe(1024);
      expect(shadow.radius).toBe(1.5);
      expect([shadow.camera.left, shadow.camera.right, shadow.camera.top, shadow.camera.bottom])
        .toEqual([-12, 12, 12, -12]);
      expect([shadow.camera.near, shadow.camera.far]).toEqual([2, 34]);
      expect([shadow.bias, shadow.normalBias]).toEqual([-0.0003, 0.03]);
      expect(rig.texelSize).toBeCloseTo(24 / 1024, 15);
      rig.dispose();
    });

    it('follows a promotion to high: the old map freed and nulled, 2048 over 28 m, projection updated', () => {
      const quality = new Quality('medium');
      const rig = new LightRig({ preset: 'atrium', quality });
      const { shadow } = rig.sun;
      const depthTexture = { dispose: vi.fn() };
      const map = { depthTexture, dispose: vi.fn() };
      shadow.map = map;
      const projectionBefore = shadow.camera.projectionMatrix.clone();

      quality.setTier('high');

      expect(map.dispose).toHaveBeenCalledTimes(1);
      expect(depthTexture.dispose).toHaveBeenCalledTimes(1);
      expect(shadow.map).toBeNull();
      expect(shadow.mapSize.x).toBe(2048);
      expect(shadow.radius).toBe(2);
      expect(shadow.camera.right).toBe(14);
      expect(shadow.camera.far).toBe(38);
      expect(shadow.camera.projectionMatrix.equals(projectionBefore)).toBe(false);
      const fresh = new THREE.OrthographicCamera(-14, 14, 14, -14, 2, 38);
      expect(shadow.camera.projectionMatrix.equals(fresh.projectionMatrix)).toBe(true);
      expect(rig.texelSize).toBeCloseTo(28 / 2048, 15);
      rig.dispose();
    });

    it('drops the shadow on a demotion to low instead of freezing the last map on screen', () => {
      const quality = new Quality('medium');
      const rig = new LightRig({ preset: 'atrium', quality });
      const map = { depthTexture: null, dispose: vi.fn() };
      rig.sun.shadow.map = map;

      quality.setTier('low');

      expect(rig.sun.castShadow).toBe(false);
      expect(map.dispose).toHaveBeenCalledTimes(1);
      expect(rig.sun.shadow.map).toBeNull();
      // And back: shadows return without a doorway to rebuild the rig.
      quality.setTier('medium');
      expect(rig.sun.castShadow).toBe(true);
      expect(rig.sun.shadow.mapSize.x).toBe(1024);
      rig.dispose();
    });

    it('keeps the map when the tier changes but its size does not', () => {
      const quality = new Quality('high');
      const rig = new LightRig({ preset: 'atrium', quality });
      const map = { depthTexture: null, dispose: vi.fn() };
      rig.sun.shadow.map = map;
      rig.applyQuality({ ...TIER_SETTINGS.high, shadowRadius: 1 });
      expect(rig.sun.shadow.map).toBe(map);
      expect(map.dispose).not.toHaveBeenCalled();
      rig.dispose();
    });

    it('re-targets the intensities on a tier change and eases there', () => {
      const quality = new Quality('medium');
      const rig = new LightRig({ preset: 'atrium', quality });
      quality.setTier('low');
      for (let i = 0; i < 180; i += 1) rig.tick(1 / 60);
      expect(rig.sun.intensity).toBeCloseTo(preset.atrium.sunIntensity * SUN_GAIN * 0.6, 4);
      rig.dispose();
    });

    it('unsubscribes on dispose', () => {
      const quality = new Quality('medium');
      const rig = new LightRig({ preset: 'atrium', quality });
      expect(quality.onChange.count).toBe(1);
      rig.dispose();
      expect(quality.onChange.count).toBe(0);
      quality.setTier('low');
      expect(rig.sun.castShadow).toBe(true);
    });
  });

  describe('follow', () => {
    it('builds the shadow camera basis exactly as three aims it', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('medium') });
      rig.follow({ x: 3, y: 0, z: -16 });
      rig.group.updateMatrixWorld(true);
      // What DirectionalLightShadow.updateMatrices does with the light.
      const cam = rig.sun.shadow.camera;
      cam.position.setFromMatrixPosition(rig.sun.matrixWorld);
      cam.lookAt(new THREE.Vector3().setFromMatrixPosition(rig.sun.target.matrixWorld));
      cam.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      const back = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 2);
      expect(right.distanceTo(rig.basisX)).toBeLessThan(1e-12);
      expect(up.distanceTo(rig.basisY)).toBeLessThan(1e-12);
      expect(back.distanceTo(SUN_DIR)).toBeLessThan(1e-12);
      rig.dispose();
    });

    it('keeps the sun at SUN_DIR x 18.87 from its target', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('medium') });
      rig.follow({ x: 41.3, y: 3.0, z: -16.7 }, { x: 0, z: -1 });
      const offset = rig.sun.position.clone().sub(rig.sun.target.position);
      expect(SUN_DISTANCE).toBeCloseTo(18.868, 3);
      expect(offset.distanceTo(SUN_DIR.clone().multiplyScalar(SUN_DISTANCE))).toBeLessThan(1e-9);
      rig.dispose();
    });

    it('lands on whole texels wherever the visitor stands', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('medium') });
      for (const p of [{ x: 0, y: 0, z: 0 }, { x: 7.123, y: 0, z: -16.987 }, { x: 88.4, y: 3, z: -15.2 }]) {
        rig.follow(p, { x: 0.6, z: -0.8 });
        for (const v of texelCoords(rig)) expect(Math.abs(v - Math.round(v))).toBeLessThan(1e-6);
      }
      rig.dispose();
    });

    it('ignores a move of 0.3 texel and moves exactly one texel for a move of one', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('medium') });
      const texel = rig.texelSize;
      // Start on a texel centre: a point the rig itself snapped to.
      rig.follow(new THREE.Vector3(5, 0, -16));
      const start = rig.sun.target.position.clone();
      rig.follow(start);
      const t0 = rig.sun.target.position.clone();
      expect(t0.distanceTo(start)).toBeLessThan(1e-9);
      const [x0, y0] = texelCoords(rig);

      // Along the shadow camera's right axis, so the depth along the sun is unchanged too.
      rig.follow(start.clone().addScaledVector(rig.basisX, 0.3 * texel));
      expect(rig.sun.target.position.distanceTo(t0)).toBeLessThan(1e-9);

      rig.follow(start.clone().addScaledVector(rig.basisX, texel));
      const [x1, y1] = texelCoords(rig);
      expect(x1 - x0).toBeCloseTo(1, 6);
      expect(y1 - y0).toBeCloseTo(0, 6);
      expect(rig.sun.target.position.distanceTo(t0)).toBeCloseTo(texel, 9);

      // A walk along the floor moves the target along the sun too, which shifts
      // no texel: the light-space coordinates are all that the map sees.
      rig.follow(start.clone().add(new THREE.Vector3(0.3 * texel, 0, 0)));
      const [x2, y2] = texelCoords(rig);
      expect([x2, y2]).toEqual([x0, y0].map((v) => expect.closeTo(v, 6)));
      rig.dispose();
    });

    it('centres the frustum 0.35 of the half-extent ahead of the camera heading, within a texel', () => {
      for (const tier of ['medium', 'high']) {
        const rig = new LightRig({ preset: 'atrium', quality: new Quality(tier) });
        const half = TIER_SETTINGS[tier].shadowHalfExtent;
        const body = new THREE.Vector3(2, 0, -14);
        const heading = new THREE.Vector3(1, 0, -1).normalize();
        rig.follow(body, heading);
        const ideal = body.clone().addScaledVector(heading, FORWARD_BIAS * half);
        expect(rig.sun.target.position.distanceTo(ideal)).toBeLessThanOrEqual(rig.texelSize);
        // With no heading, centred on the body.
        rig.follow(body, null);
        expect(rig.sun.target.position.distanceTo(body)).toBeLessThanOrEqual(rig.texelSize);
        rig.dispose();
      }
    });

    it('does not snap without a shadow map (low), and still points the sun the same way', () => {
      const rig = new LightRig({ preset: 'atrium', quality: new Quality('low') });
      rig.follow({ x: 1.234, y: 0, z: -5.678 });
      expect(rig.sun.target.position.toArray()).toEqual([1.234, 0, -5.678]);
      const offset = rig.sun.position.clone().sub(rig.sun.target.position);
      expect(offset.distanceTo(SUN_DIR.clone().multiplyScalar(SUN_DISTANCE))).toBeLessThan(1e-9);
      rig.dispose();
    });
  });
});
