import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Physics } from '../../src/core/Physics.js';
import { RoomBuilder } from '../../src/world/build/RoomBuilder.js';
import { CameraRig, CAMERA } from '../../src/character/CameraRig.js';
import { BODY } from '../../src/character/Body.js';

/**
 * The follow camera against real walls and ceilings: real Rapier 0.19.3, the
 * real RoomBuilder, the real CameraRig.
 *
 * Measured with the old rig (one ray, a 0.35 m padding along it, and a 1.1 m
 * minimum that overrode the hit), against the same atrium south wall, inner
 * face z 8.825:
 *  - body at z 8.5: camera z 9.573, outside the building;
 *  - body at z 8.0: camera z 9.073, inside the wall;
 *  - walking north through the atrium's north door at camera yaw 0.6, the
 *    camera was past a wall's surface for 9 fixed steps, by up to 0.41 m,
 *    because the occluded point was approached through the same lerp as the
 *    follow;
 *  - with no ceiling colliders, the camera rose through Foundations' 6.2 m
 *    ceiling (y 6.87 at maximum pitch).
 * Re-measured with that rig in today's world: south wall z 9.073 / 9.373 /
 * 9.673 for a body at 8.0 / 8.3 / 8.6; backing into the wall, the near-plane
 * ball overlapped it in 23 steps (camera z up to 9.563); through the north
 * door, in 12; at the top of a jump under the deck, the camera sat in the slab
 * (y 2.768). Each of those cases fails against it. The ceiling case does not
 * any more: rooms gained ceiling colliders (RoomBuilder.room), and the old ray
 * now finds them (y 5.881). It stays as the guard that the sphere cast keeps
 * the camera's near plane, not just its centre, under them.
 */

const DT = 1 / 60;
const noIntent = { look: { dx: 0, dy: 0 }, zoom: 0 };

const namedMaterials = () => ({
  get: (name) => Object.assign(new THREE.MeshBasicMaterial(), { name }),
});

/** The atrium's inner south face: a 0.35 m wall centred on z = 9. */
const SOUTH_FACE_Z = 9 - 0.35 / 2;

let physics;
let ball;

beforeAll(async () => {
  physics = await Physics.create();
  const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
  // The atrium as Atrium.js builds it.
  rooms.room({
    id: 'test:atrium',
    size: { x: 24, y: 7.5, z: 18 },
    position: { x: 0, y: 0, z: 0 },
    openings: [
      { wall: 'north', offset: 10, width: 4, height: 3.2 },
      { wall: 'west', offset: (18 - 4) / 2, width: 4, height: 3.2 },
    ],
    clerestory: true,
    floor: 'concrete',
  });
  // Foundations beyond its north door, as Foundations.js builds it (6.2 m ceiling).
  rooms.room({
    id: 'test:foundations',
    size: { x: 18, y: 6.2, z: 14 },
    position: { x: 0, y: 0, z: -16 },
    openings: [{ wall: 'south', offset: 7, width: 4, height: 3.2 }],
    floor: 'oak',
  });
  // Static colliders join Rapier's broad phase on the next step; until then
  // every query misses them (see Physics).
  physics.step();
  // The near plane's corner radius at aspect 1.6 (fov 58, near 0.1) is 0.145 m:
  // a camera whose 0.145 m ball touches nothing cannot show the inside of a wall.
  ball = new RAPIER.Ball(0.145);
});

const rig = (yaw = 0) => {
  const r = new CameraRig({ camera: new THREE.PerspectiveCamera(58, 1.6, 0.1, 400), physics });
  r.yaw = yaw;
  return r;
};

/** The collider the camera's near-plane ball is inside, or null. */
const overlapAt = (p) => physics.world.intersectionWithShape(
  { x: p.x, y: p.y, z: p.z }, { x: 0, y: 0, z: 0, w: 1 }, ball,
);

describe('camera occlusion against the real atrium (real Rapier)', () => {
  it('never puts the camera into the south wall, however close the body stands to it', () => {
    for (const z of [8.0, 8.3, 8.6]) {
      const r = rig(0); // camera behind the body at +z, into the wall
      const target = { x: 0, y: BODY.standOffset, z };
      for (let i = 0; i < 60; i += 1) r.update(DT, { intent: noIntent, targetPosition: target });

      expect(r.camera.position.z, `body at z ${z}`).toBeLessThanOrEqual(SOUTH_FACE_Z - CAMERA.probeRadius + 0.01);
      expect(overlapAt(r.camera.position), `body at z ${z}`).toBeNull();
      // This close the arm is under the body clearance, and the body is hidden.
      expect(r.tooClose, `body at z ${z}`).toBe(true);
    }
  });

  it('keeps the camera in the room, and in every drawn frame, backing into the wall', () => {
    const r = rig(0);
    const target = new THREE.Vector3(0, BODY.standOffset, 6);
    for (let i = 0; i < 120; i += 1) {
      target.z = Math.min(8.49, target.z + 1.8 * DT);
      r.update(DT, { intent: noIntent, targetPosition: target });
      for (const alpha of [0.25, 0.5, 0.75, 1]) {
        r.render(alpha);
        expect(r.camera.position.z).toBeLessThanOrEqual(SOUTH_FACE_Z - CAMERA.probeRadius + 0.01);
        expect(overlapAt(r.camera.position)).toBeNull();
      }
    }
  });

  it('never shows the inside of a wall walking north through the atrium door with the camera off to one side', () => {
    // The audit's case: yaw 0.6 puts the camera behind and to the +x side, so
    // the door's east jamb (x 2) sweeps across the sightline as the body passes.
    const r = rig(0.6);
    const target = new THREE.Vector3(1.2, BODY.standOffset, -5);
    let worst = Infinity;
    for (let i = 0; i < 300 && target.z > -13; i += 1) {
      target.z -= 1.8 * DT;
      r.update(DT, { intent: noIntent, targetPosition: target });
      for (const alpha of [0.25, 0.5, 0.75, 1]) {
        r.render(alpha);
        expect(overlapAt(r.camera.position), `z ${target.z.toFixed(2)} alpha ${alpha}`).toBeNull();
      }
      worst = Math.min(worst, r.debug.arm);
    }
    // The jamb really did occlude: the arm was pulled in on the way through.
    expect(worst).toBeLessThan(CAMERA.defaultDistance - 1);
  });

  it('stays under a 6.2 m ceiling at maximum pitch and zoom', () => {
    const r = rig(0);
    r.pitch = CAMERA.maxPitch;
    r.distance = CAMERA.maxDistance;
    const target = { x: 0, y: BODY.standOffset, z: -16 };
    for (let i = 0; i < 120; i += 1) {
      r.update(DT, { intent: noIntent, targetPosition: target });
      expect(r.camera.position.y).toBeLessThanOrEqual(6.2 - CAMERA.probeRadius + 0.01);
    }
    expect(overlapAt(r.camera.position)).toBeNull();
    // Pitch and zoom were the visitor's and were kept; the ceiling only took arm.
    expect(r.pitch).toBe(CAMERA.maxPitch);
    expect(r.distance).toBe(CAMERA.maxDistance);
  });

  it('keeps the anchor under the mezzanine deck at the top of a jump', () => {
    // The deck slab, as SoftwareArchitecture builds it: top at 3.0, 0.3 m
    // thick, so its underside is 2.7 m over the hall floor. Built well away
    // from the atrium so it cannot occlude anything else here.
    physics.addStaticCuboid({ size: { x: 7.5, y: 0.3, z: 10 }, position: { x: 60, y: 2.85, z: 0 } });
    physics.step();

    // At the jump's apex the capsule centre is 0.79 + 0.59 m up, and the
    // shoulder point 1.15 m above that is at 2.53: the camera's 0.2 m sphere
    // there reaches 2.73, into the slab, and every cast from it would start
    // in solid geometry (Rapier answers toi 0, and the arm collapses).
    const r = rig(0);
    const target = { x: 60, y: BODY.standOffset + 0.5875, z: 0 };
    for (let i = 0; i < 10; i += 1) r.update(DT, { intent: noIntent, targetPosition: target });
    expect(r.debug.anchor.y + CAMERA.probeRadius).toBeLessThanOrEqual(2.7 + 1e-3);
    expect(r.debug.anchor.y).toBeGreaterThan(target.y + 1);
    // Wherever the arm ends up (the orbit rises at 12.6 degrees, into the
    // slab, so here it is pulled right in and the body is hidden), the camera
    // is never in the deck: at most `minArm` past the stand-off, which the
    // sphere absorbs.
    expect(overlapAt(r.camera.position)).toBeNull();
    expect(r.camera.position.y + CAMERA.probeRadius).toBeLessThanOrEqual(2.7 + CAMERA.minArm);

    // Standing under the deck rather than jumping, the same orbit has room:
    // the arm is limited by the underside, at (2.7 - 0.2 - 1.94) / sin(0.22).
    const s = rig(0);
    const standing = { x: 60, y: BODY.standOffset, z: 0 };
    for (let i = 0; i < 10; i += 1) s.update(DT, { intent: noIntent, targetPosition: standing });
    const expected = (2.7 - CAMERA.probeRadius - (standing.y + CAMERA.shoulderHeight)) / Math.sin(CAMERA.pitchDefault);
    expect(s.debug.arm).toBeCloseTo(expected, 2);
    expect(s.tooClose).toBe(false);
  });
});
