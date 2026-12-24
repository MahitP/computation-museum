import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import {
  CAMERA, clampPitch, clampDistance, applyLook, easeInOutCubic, orbitOffset, distanceToSegment,
  CameraRig,
} from '../../src/character/CameraRig.js';
import { CAMERA_QUERY } from '../../src/core/Physics.js';
import { facingVector } from '../../src/character/Locomotion.js';
import { BODY } from '../../src/character/Body.js';

// -- CameraRig class fixtures ---------------------------------------------

const DT = 1 / 60;

/**
 * Which of the rig's three sphere casts a call is, from its arguments:
 *  - 'up': straight up from the capsule centre, to find a ceiling over the anchor;
 *  - 'arm': from the anchor along the unit orbit direction, up to the zoom distance;
 *  - 'cut': from the true shoulder point toward the smoothed anchor (a short,
 *    unnormalised direction whose length is the distance cast).
 */
function castKind(origin, dir, maxDist) {
  if (dir.x === 0 && dir.y === 1 && dir.z === 0) return 'up';
  const length = Math.hypot(dir.x, dir.y, dir.z);
  if (Math.abs(length - 1) < 1e-9 && maxDist >= CAMERA.minDistance - 1e-9) return 'arm';
  return 'cut';
}

/** A physics stub whose sphere casts answer per kind; every kind misses unless told otherwise. */
function fakePhysics({ up = () => null, arm = () => null, cut = () => null } = {}) {
  const impl = { up, arm, cut };
  return {
    castSphere: vi.fn((origin, dir, maxDist, radius, opts) => (
      impl[castKind(origin, dir, maxDist)](origin, dir, maxDist, radius, opts)
    )),
  };
}

function fakeCamera(aspect = 1.6) {
  return { position: new THREE.Vector3(), lookAt: vi.fn(), aspect };
}

const noLook = { dx: 0, dy: 0 };
const noIntent = { look: noLook, zoom: 0 };
const origin = { x: 0, y: 0, z: 0 };

const anchorOf = (t) => new THREE.Vector3(t.x, t.y + CAMERA.shoulderHeight, t.z);
const distanceToAnchor = (rig, t) => rig.camera.position.distanceTo(anchorOf(t));
const lastLook = (rig) => rig.camera.lookAt.mock.calls.at(-1)[0];

function settle(rig, target = origin, steps = 1) {
  for (let i = 0; i < steps; i += 1) rig.update(DT, { intent: noIntent, targetPosition: target });
}

describe('clampPitch', () => {
  it('leaves an in-range pitch alone', () => {
    expect(clampPitch(0)).toBe(0);
  });

  it('clamps above the maximum to avoid flipping over the top', () => {
    expect(clampPitch(9)).toBeCloseTo(CAMERA.maxPitch, 10);
  });

  it('clamps below the minimum to avoid going under the floor', () => {
    expect(clampPitch(-9)).toBeCloseTo(CAMERA.minPitch, 10);
  });

  it('keeps the range strictly inside vertical to avoid gimbal flip', () => {
    expect(CAMERA.maxPitch).toBeLessThan(Math.PI / 2);
    expect(CAMERA.minPitch).toBeGreaterThan(-Math.PI / 2);
  });
});

describe('clampDistance', () => {
  it('respects the configured bounds', () => {
    expect(clampDistance(0)).toBeCloseTo(CAMERA.minDistance, 10);
    expect(clampDistance(999)).toBeCloseTo(CAMERA.maxDistance, 10);
    expect(clampDistance(CAMERA.defaultDistance)).toBeCloseTo(CAMERA.defaultDistance, 10);
  });

  it('has a sane bound ordering', () => {
    expect(CAMERA.minDistance).toBeGreaterThan(0);
    expect(CAMERA.minDistance).toBeLessThan(CAMERA.maxDistance);
  });
});

describe('applyLook', () => {
  it('lowers yaw for a rightward mouse delta, which turns the view right', () => {
    const r = applyLook({ yaw: 0, pitch: 0 }, { dx: 100, dy: 0 }, 0.001);
    expect(r.yaw).toBeCloseTo(-0.1, 10);
    // The camera looks along (-sin yaw, -cos yaw): from -Z, toward +x, i.e. right.
    const view = { x: -Math.sin(r.yaw), z: -Math.cos(r.yaw) };
    expect(view.x).toBeGreaterThan(0);
  });

  it('looks up for an upward mouse delta: pitch falls, the camera lowers on its orbit', () => {
    const r = applyLook({ yaw: 0, pitch: 0 }, { dx: 0, dy: -100 }, 0.001);
    expect(r.pitch).toBeCloseTo(-0.1, 10);
    // A lower camera looking at the same anchor looks up across it.
    expect(orbitOffset(0, r.pitch, 5).y).toBeLessThan(0);
  });

  it('never returns a pitch outside the clamp', () => {
    expect(applyLook({ yaw: 0, pitch: 0 }, { dx: 0, dy: -100000 }, 0.001).pitch)
      .toBeCloseTo(CAMERA.minPitch, 10);
    expect(applyLook({ yaw: 0, pitch: 0 }, { dx: 0, dy: 100000 }, 0.001).pitch)
      .toBeCloseTo(CAMERA.maxPitch, 10);
  });

  it('is a no-op for a zero delta', () => {
    expect(applyLook({ yaw: 0.5, pitch: 0.2 }, { dx: 0, dy: 0 }, 0.001))
      .toEqual({ yaw: 0.5, pitch: 0.2 });
  });

  it('does not mutate its input', () => {
    const state = { yaw: 1, pitch: 0.1 };
    applyLook(state, { dx: 50, dy: 50 }, 0.001);
    expect(state).toEqual({ yaw: 1, pitch: 0.1 });
  });
});

describe('easeInOutCubic', () => {
  it('pins the endpoints', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
  });

  it('passes through the midpoint', () => {
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 10);
  });

  it('is monotonically increasing', () => {
    let previous = -1;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const v = easeInOutCubic(Math.min(1, t));
      expect(v).toBeGreaterThanOrEqual(previous);
      previous = v;
    }
  });

  it('clamps outside the unit interval', () => {
    expect(easeInOutCubic(-2)).toBe(0);
    expect(easeInOutCubic(4)).toBe(1);
  });
});

describe('orbitOffset', () => {
  it('places the camera behind at zero yaw and pitch', () => {
    const o = orbitOffset(0, 0, 5);
    expect(o.x).toBeCloseTo(0, 10);
    expect(o.y).toBeCloseTo(0, 10);
    expect(o.z).toBeCloseTo(5, 10);
  });

  it('preserves the requested distance at any angle', () => {
    for (const [yaw, pitch] of [[0, 0], [1, 0.3], [-2.5, -0.4], [3, 0.9]]) {
      const o = orbitOffset(yaw, pitch, 7);
      expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(7, 8);
    }
  });

  it('raises the camera for a positive pitch', () => {
    expect(orbitOffset(0, 0.5, 5).y).toBeGreaterThan(0);
  });

  it('swings the camera around with yaw', () => {
    const o = orbitOffset(Math.PI / 2, 0, 5);
    expect(o.x).toBeCloseTo(5, 8);
    expect(o.z).toBeCloseTo(0, 8);
  });
});

describe('distanceToSegment', () => {
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: 0, y: 2, z: 0 };

  it('measures to the nearest interior point', () => {
    expect(distanceToSegment({ x: 3, y: 1, z: 0 }, a, b)).toBeCloseTo(3, 10);
  });

  it('measures to an endpoint beyond either end', () => {
    expect(distanceToSegment({ x: 0, y: 5, z: 4 }, a, b)).toBeCloseTo(5, 10);
    expect(distanceToSegment({ x: 0, y: -3, z: 0 }, a, b)).toBeCloseTo(3, 10);
  });

  it('treats a zero-length segment as a point', () => {
    expect(distanceToSegment({ x: 3, y: 4, z: 0 }, a, a)).toBeCloseTo(5, 10);
  });
});

describe('CameraRig', () => {
  describe('occlusion (via update)', () => {
    it('leaves the camera at the zoom distance when nothing is hit', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(CAMERA.defaultDistance, 8);
      expect(rig.debug.arm).toBeCloseTo(CAMERA.defaultDistance, 8);
    });

    it('pulls the camera in to the sphere-cast toi', () => {
      const physics = fakePhysics({ arm: () => ({ toi: 3.0 }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig);
      // The sphere's radius is the padding: its centre stops where its surface
      // meets the wall, so nothing is subtracted from the toi.
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(3.0, 8);
      expect(rig.debug.allowed).toBeCloseTo(3.0, 8);
    });

    it('never places the camera beyond the hit, however close the wall', () => {
      // The old rig clamped to max(1.1, toi - 0.35): a wall 0.5 m behind the
      // anchor put the camera 0.6 m into or through it.
      const physics = fakePhysics({ arm: () => ({ toi: 0.5 }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig);
      expect(distanceToAnchor(rig, origin)).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(rig.tooClose).toBe(true);
    });

    it('keeps a minimum arm so the orbit direction stays defined', () => {
      const physics = fakePhysics({ arm: () => ({ toi: 0 }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(CAMERA.minArm, 8);
    });

    it('sweeps a sphere of probeRadius, filtered to WORLD with CAMERA_QUERY, excluding the capsule', () => {
      const physics = fakePhysics();
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      const excludeCollider = { id: 'capsule-collider' };
      rig.setExcludeCollider(excludeCollider);
      settle(rig, origin, 2);
      settle(rig, { x: 0.3, y: 0, z: 0 }); // a smoothed step, so the cut cast runs too

      const kinds = new Set();
      for (const [o, dir, maxDist, radius, opts] of physics.castSphere.mock.calls) {
        kinds.add(castKind(o, dir, maxDist));
        expect(radius).toBe(CAMERA.probeRadius);
        expect(opts.exclude).toBe(excludeCollider);
        expect(opts.groups).toBe(CAMERA_QUERY);
      }
      expect(kinds).toEqual(new Set(['up', 'arm', 'cut']));
    });

    it('passes null as the exclude collider when none has been set', () => {
      const physics = fakePhysics();
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig);
      expect(physics.castSphere.mock.calls[0][4].exclude).toBeNull();
    });

    it('snaps the arm in within one step, and eases it back out at armOutLambda', () => {
      let toi = null;
      const physics = fakePhysics({ arm: () => (toi === null ? null : { toi }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig, origin, 5);
      expect(rig.debug.arm).toBeCloseTo(CAMERA.defaultDistance, 8);

      toi = 1.0;
      settle(rig);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(1.0, 8); // in at once

      toi = null;
      const gap = CAMERA.defaultDistance - 1.0;
      settle(rig);
      // One step out: a small fraction of the way, not a snap.
      const firstStep = (rig.debug.arm - 1.0) / gap;
      expect(firstStep).toBeGreaterThan(0);
      expect(firstStep).toBeLessThan(0.1);

      settle(rig, origin, 17); // 0.3 s in all
      const remaining = (CAMERA.defaultDistance - rig.debug.arm) / gap;
      expect(remaining).toBeCloseTo(Math.exp(-CAMERA.armOutLambda * 0.3), 6);
      // Still visibly on its way after 0.3 s (35% of the gap left).
      expect(remaining).toBeGreaterThan(0.3);
    });

    it('zooms out in the open at the zoom rate, not eased a second time by the arm', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      rig.update(DT, { intent: { look: noLook, zoom: 400 }, targetPosition: origin });
      settle(rig, origin, 5);
      expect(rig.debug.arm).toBeCloseTo(rig.distance, 8);
      expect(rig.distance).toBeGreaterThan(CAMERA.defaultDistance + 1);
    });

    it('stays on the orbit sphere through a 90 degree yaw flick (no chord)', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      const quarterTurn = (Math.PI / 2) / CAMERA.lookSensitivity;
      rig.update(DT, { intent: { look: { dx: quarterTurn, dy: 0 }, zoom: 0 }, targetPosition: origin });
      expect(rig.yaw).toBeCloseTo(-Math.PI / 2, 8);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(rig.debug.arm, 8);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(CAMERA.defaultDistance, 8);
    });
  });

  describe('the anchor', () => {
    it('follows a walking body smoothed by anchorLambda', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      settle(rig, { x: 0.5, y: 0, z: 0 });
      expect(rig.debug.anchor.x).toBeCloseTo(0.5 * (1 - Math.exp(-CAMERA.anchorLambda * DT)), 8);
    });

    it('cuts to a target that jumped further than snapDistance, with nothing to interpolate', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      const far = { x: 2, y: 0, z: 0 };
      settle(rig, far);
      expect(rig.debug.anchor.x).toBeCloseTo(2, 10);
      expect(distanceToAnchor(rig, far)).toBeCloseTo(CAMERA.defaultDistance, 8);

      // The previous pose was replaced too: no streak across the jump.
      rig.render(0);
      expect(distanceToAnchor(rig, far)).toBeCloseTo(CAMERA.defaultDistance, 8);
    });

    it('cuts on the next update after snap()', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      rig.snap();
      settle(rig, { x: 0.5, y: 0, z: 0 });
      expect(rig.debug.anchor.x).toBeCloseTo(0.5, 10);
    });

    it('is lowered under a ceiling found by the upward cast', () => {
      const physics = fakePhysics({ up: () => ({ toi: 0.5 }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      const t = { x: 0, y: 2, z: 0 };
      settle(rig, t);
      expect(rig.debug.anchor.y).toBeCloseTo(t.y + 0.5, 10);
      expect(lastLook(rig).y).toBeCloseTo(t.y + 0.5, 10);
    });

    it('is never left on the far side of a wall from the body', () => {
      const physics = fakePhysics({ cut: () => ({ toi: 0.05 }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig);
      settle(rig, { x: 1, y: 0, z: 0 });
      // The smoothed anchor lags toward x 0; the cut cast from the true shoulder
      // point (x 1) stops 0.05 m along the way back.
      expect(rig.debug.anchor.x).toBeCloseTo(0.95, 8);
    });
  });

  describe('tooClose', () => {
    it('is false at the default distance', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      expect(rig.tooClose).toBe(false);
      expect(rig.debug.tooClose).toBe(false);
    });

    it('holds once the arm, above the anchor, is shorter than the body radius plus clearance', () => {
      const limit = BODY.radius + CAMERA.bodyClearance;
      let toi = limit - 0.02;
      const physics = fakePhysics({ arm: () => ({ toi }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig);
      expect(rig.tooClose).toBe(true);

      // Hysteresis: just past the limit it stays hidden; well past, it shows.
      toi = limit + 0.02;
      settle(rig, origin, 300);
      expect(rig.tooClose).toBe(true);
      toi = limit + 0.1;
      settle(rig, origin, 300);
      expect(rig.tooClose).toBe(false);
    });
  });

  describe('render()', () => {
    it('draws the midpoint of the last two steps at alpha 0.5', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      const a = rig.camera.position.clone();
      settle(rig, { x: 0.6, y: 0, z: 0 });
      const b = rig.camera.position.clone();

      rig.render(0.5);
      const mid = a.clone().lerp(b, 0.5);
      expect(rig.camera.position.distanceTo(mid)).toBeLessThan(1e-9);
      rig.render(1);
      expect(rig.camera.position.distanceTo(b)).toBeLessThan(1e-9);
      rig.render(0);
      expect(rig.camera.position.distanceTo(a)).toBeLessThan(1e-9);
    });

    it('stays on the orbit between steps of a fast turn', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      rig.update(DT, { intent: { look: { dx: 300, dy: 0 }, zoom: 0 }, targetPosition: origin });
      rig.render(0.5);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(CAMERA.defaultDistance, 8);
    });

    it('draws a step where a wall pulled the arm in at the new arm throughout', () => {
      let toi = null;
      const physics = fakePhysics({ arm: () => (toi === null ? null : { toi }) });
      const rig = new CameraRig({ camera: fakeCamera(), physics });
      settle(rig, origin, 3);
      toi = 1.2;
      settle(rig);
      for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
        rig.render(alpha);
        expect(distanceToAnchor(rig, origin)).toBeLessThanOrEqual(1.2 + 1e-9);
      }
    });

    it('treats a non-finite alpha as the current step', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      settle(rig, { x: 0.6, y: 0, z: 0 });
      const b = rig.camera.position.clone();
      rig.render(Number.NaN);
      expect(rig.camera.position.distanceTo(b)).toBeLessThan(1e-9);
    });
  });

  describe('dock()', () => {
    it('leaves docked false immediately after dock() starts', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      rig.dock({ position: { x: 0, y: 2, z: 5 }, lookAt: { x: 0, y: 1, z: 0 }, duration: 1.0 });

      expect(rig.docked).toBe(false);
      expect(rig.docking).toBe(true);
    });

    it('leaves docked false while progress has not yet reached 1', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      rig.dock({ position: { x: 0, y: 2, z: 5 }, lookAt: { x: 0, y: 1, z: 0 }, duration: 1.0 });

      rig.update(0.5, { intent: noIntent, targetPosition: origin });

      expect(rig.docked).toBe(false);
    });

    it('becomes docked once elapsed time reaches the dock duration', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      rig.dock({ position: { x: 0, y: 2, z: 5 }, lookAt: { x: 0, y: 1, z: 0 }, duration: 1.0 });

      rig.update(0.5, { intent: noIntent, targetPosition: origin });
      rig.update(0.6, { intent: noIntent, targetPosition: origin });

      expect(rig.docked).toBe(true);
    });

    it('lands exactly on the authored dock position and look target', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      const position = { x: 1, y: 2, z: 3 };
      const lookAt = { x: 4, y: 5, z: 6 };
      rig.dock({ position, lookAt, duration: 1.0 });

      rig.update(1.0, { intent: noIntent, targetPosition: origin });

      expect(rig.camera.position.x).toBeCloseTo(position.x, 8);
      expect(rig.camera.position.y).toBeCloseTo(position.y, 8);
      expect(rig.camera.position.z).toBeCloseTo(position.z, 8);
      expect(lastLook(rig).x).toBeCloseTo(lookAt.x, 8);
    });

    it('ignores look input while docked', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      settle(rig);
      rig.dock({ position: { x: 0, y: 2, z: 5 }, lookAt: { x: 0, y: 1, z: 0 }, duration: 1.0 });
      rig.update(DT, { intent: { look: { dx: 500, dy: 500 }, zoom: 300 }, targetPosition: origin });
      expect(rig.yaw).toBe(0);
      expect(rig.pitch).toBe(CAMERA.pitchDefault);
      expect(rig.distance).toBe(CAMERA.defaultDistance);
    });

    it('cuts straight to the framing when motion is reduced', () => {
      const motion = { duration: () => 0 };
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics(), motion });
      rig.dock({ position: { x: 1, y: 2, z: 3 }, lookAt: { x: 1, y: 1, z: 0 } });
      settle(rig);
      expect(rig.docked).toBe(true);
      expect(rig.camera.position.z).toBeCloseTo(3, 8);
    });

    it('re-frames when the viewport is resized while docked', () => {
      const camera = fakeCamera(1.6);
      const rig = new CameraRig({ camera, physics: fakePhysics() });
      const position = { x: 0, y: 1.5, z: 2.2 };
      const lookAt = { x: 0, y: 1.0, z: 0 };
      rig.dock({ position, lookAt, duration: 0.5 });
      settle(rig, origin, 60);
      expect(rig.docked).toBe(true);
      const authored = new THREE.Vector3(position.x, position.y, position.z);
      expect(camera.position.distanceTo(authored)).toBeLessThan(1e-8);

      // A narrow window: 3.9 m of console needs 3.52 / 0.9 = 3.9 m of standoff.
      camera.aspect = 0.9;
      settle(rig);
      const look = new THREE.Vector3(lookAt.x, lookAt.y, lookAt.z);
      expect(camera.position.distanceTo(look)).toBeGreaterThan(authored.distanceTo(look) + 1);
      // Pulled back along the authored axis, not swung off it.
      const axis = authored.clone().sub(look).normalize();
      const now = camera.position.clone().sub(look).normalize();
      expect(now.dot(axis)).toBeCloseTo(1, 8);
    });
  });

  describe('release()', () => {
    function dockedRig({ physics = fakePhysics(), motion = null } = {}) {
      const rig = new CameraRig({ camera: fakeCamera(), physics, motion });
      settle(rig);
      rig.dock({ position: { x: 0, y: 2, z: -2 }, lookAt: { x: 0, y: 1, z: -4 }, duration: 1.0 });
      rig.update(1.0, { intent: noIntent, targetPosition: origin });
      expect(rig.docked).toBe(true);
      return rig;
    }

    it('is a no-op when there is no active dock', () => {
      const rig = new CameraRig({ camera: fakeCamera(), physics: fakePhysics() });
      expect(() => rig.release()).not.toThrow();
      expect(rig.docking).toBe(false);
    });

    it('keeps docking true the instant release() is called', () => {
      const rig = dockedRig();
      rig.release();
      expect(rig.docking).toBe(true);
      expect(rig.docked).toBe(false);
    });

    it('keeps docking true for the whole release duration', () => {
      const rig = dockedRig();
      rig.release();
      rig.update(CAMERA.releaseDuration * 0.5, { intent: noIntent, targetPosition: origin });
      expect(rig.docking).toBe(true);
    });

    it('clears docking once the release duration has fully elapsed', () => {
      const rig = dockedRig();
      rig.release();
      rig.update(CAMERA.releaseDuration * 0.5, { intent: noIntent, targetPosition: origin });
      rig.update(CAMERA.releaseDuration * 0.6, { intent: noIntent, targetPosition: origin });
      expect(rig.docking).toBe(false);
    });

    it('returns behind the body at the yaw it is given, at the default pitch', () => {
      const rig = dockedRig();
      rig.pitch = 0.9;
      rig.release({ yaw: 1 });
      // Look input during the glide is ignored: the release owns the camera.
      for (let i = 0; i < 120 && rig.docking; i += 1) {
        rig.update(DT, { intent: { look: { dx: 40, dy: 40 }, zoom: 0 }, targetPosition: origin });
      }
      expect(rig.docking).toBe(false);
      expect(rig.yaw).toBeCloseTo(1, 10);
      expect(rig.pitch).toBeCloseTo(CAMERA.pitchDefault, 10);

      const fromAnchor = rig.camera.position.clone().sub(anchorOf(origin));
      const facing = facingVector(1);
      expect(fromAnchor.x * facing.x + fromAnchor.z * facing.z).toBeLessThan(0);
    });

    it('completes in one update when motion is reduced', () => {
      const motion = { duration: () => 0 };
      const rig = dockedRig({ motion });
      rig.release({ yaw: 0 });
      settle(rig);
      expect(rig.docking).toBe(false);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(CAMERA.defaultDistance, 8);
    });

    it('ends on the occluded follow camera, not the free orbit point', () => {
      const physics = fakePhysics({ arm: () => ({ toi: 1.0 }) });
      const rig = dockedRig({ physics });
      rig.release({ yaw: 0 });
      // The arm was set at release time, not eased out from the pre-dock arm.
      expect(rig.debug.arm).toBeCloseTo(1.0, 8);
      for (let t = 0; t < CAMERA.releaseDuration + 0.1; t += DT) settle(rig);
      expect(distanceToAnchor(rig, origin)).toBeCloseTo(1.0, 8);
    });

    it('glides toward the occluded point the whole way, never past it', () => {
      const physics = fakePhysics({ arm: () => ({ toi: 1.0 }) });
      const rig = dockedRig({ physics });
      rig.release({ yaw: 0 });
      const occluded = anchorOf(origin).add(new THREE.Vector3(0, Math.sin(CAMERA.pitchDefault), Math.cos(CAMERA.pitchDefault)));
      const dockPos = new THREE.Vector3(0, 2, -2);
      for (let t = 0; t < CAMERA.releaseDuration; t += DT) {
        settle(rig);
        // On the straight line from the dock pose to the occluded follow pose.
        const along = occluded.clone().sub(dockPos);
        const rel = rig.camera.position.clone().sub(dockPos);
        const s = rel.dot(along) / along.lengthSq();
        expect(s).toBeGreaterThanOrEqual(-1e-9);
        expect(s).toBeLessThanOrEqual(1 + 1e-9);
        expect(rel.distanceTo(along.multiplyScalar(s))).toBeLessThan(1e-8);
      }
    });

    it('keeps the yaw it had when none is given', () => {
      const rig = dockedRig();
      rig.yaw = 0.4;
      rig.release();
      expect(rig.yaw).toBeCloseTo(0.4, 10);
    });
  });
});
