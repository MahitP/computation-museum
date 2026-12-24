import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Arrival, ARRIVAL_SECONDS, arrivalPose, onPicture } from '../../src/world/Arrival.js';
import { CUTAWAY } from '../../src/world/cutaway.js';

const END = { target: { x: 0, y: 1.6, z: 3.5 }, yaw: 0, pitch: 0.22, distance: 4.6, fov: 58 };
const height = (p) => p.target.y + Math.sin(p.pitch) * p.distance;

describe('arrivalPose', () => {
  it('starts on the front page\'s picture and ends exactly on the follow camera', () => {
    const [a, b] = [arrivalPose(0, END), arrivalPose(1, END)];
    for (const k of ['yaw', 'pitch', 'distance', 'fov']) {
      expect(a[k], k).toBeCloseTo(CUTAWAY[k], 6);
      expect(b[k], k).toBeCloseTo(END[k], 6);
    }
    expect(a.target).toEqual({ ...CUTAWAY.target });
    for (const k of ['x', 'y', 'z']) expect(b.target[k]).toBeCloseTo(END.target[k], 6);
  });

  it('only ever comes down, and is still looking steeply down as it passes the roof', () => {
    let last = Infinity;
    for (let i = 0; i <= 200; i += 1) {
      const p = arrivalPose(i / 200, END);
      expect(height(p)).toBeLessThanOrEqual(last + 1e-6);
      if (height(p) > 8) expect(p.pitch).toBeGreaterThan(CUTAWAY.pitch - 1e-9);
      if (height(p) > 6 && height(p) < 12) expect(p.pitch).toBeGreaterThan(0.9);
      last = height(p);
    }
  });
});

describe('Arrival', () => {
  const build = () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Texture();
    scene.fog = new THREE.Fog(0xffffff, 20, 90);
    const roof = new THREE.Mesh();
    roof.name = 'roomCeiling';
    const reveals = new THREE.Mesh();
    reveals.userData.slotIndices = 72;
    scene.add(roof, reveals);
    const calls = [];
    const engine = {
      scene,
      camera: new THREE.PerspectiveCamera(58, 1, 0.1, 400),
      outputPass: { uniforms: { uVignette: { value: 0.16 }, uGroundOn: { value: 0 } } },
    };
    const museum = { showAllForPrewarm: () => calls.push('all'), restoreVisibility: () => calls.push('restore') };
    const cameraRig = { yaw: 0, pitch: 0.22, debug: { anchor: END.target, arm: 4.6 } };
    return { arrival: new Arrival({ engine, museum, cameraRig }), engine, scene, roof, reveals, calls };
  };

  it('puts everything back, whether it finishes or is cut short', () => {
    for (const frames of [3, ARRIVAL_SECONDS * 60 + 2]) {
      const { arrival, engine, scene, roof, reveals, calls } = build();
      const { background } = scene;
      let ended = 0;
      arrival.onEnd.on(() => { ended += 1; });
      arrival.start();
      expect(roof.visible).toBe(false);
      expect(reveals.geometry.drawRange.start).toBe(72);
      for (let i = 0; i < frames; i += 1) arrival.render(1 / 60);
      arrival.end();
      expect(ended).toBe(1);
      expect(roof.visible).toBe(true);
      expect(reveals.geometry.drawRange.start).toBe(0);
      expect(scene.background).toBe(background);
      expect([scene.fog.near, scene.fog.far]).toEqual([20, 90]);
      expect([engine.camera.fov, engine.camera.near, engine.camera.far]).toEqual([58, 0.1, 400]);
      expect(engine.outputPass.uniforms.uVignette.value).toBe(0.16);
      expect(engine.outputPass.uniforms.uGroundOn.value).toBe(0);
      expect(calls).toEqual(['all', 'restore']);
    }
  });
});

describe('onPicture', () => {
  it('puts the point the picture is aimed at in the middle of it', () => {
    const [x, y] = onPicture(CUTAWAY.target);
    expect(x).toBeCloseTo(50, 6);
    expect(y).toBeCloseTo(50, 6);
  });
});
