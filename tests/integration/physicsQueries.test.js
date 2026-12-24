import { describe, it, expect } from 'vitest';
import {
  Physics, COLLISION, groups, PROP_GROUPS, CAMERA_QUERY,
} from '../../src/core/Physics.js';

/**
 * The queries the camera and the character depend on, against real Rapier
 * 0.19.3 under Node rather than a fake: every claim below is about how Rapier's
 * own broad phase, shape cast and character controller behave, which is exactly
 * what a fake would have to assume.
 *
 * One fact shapes every scene here: Rapier's queries read a broad phase that only
 * `world.step()` rebuilds, so each scene steps once after building its colliders
 * (see the Physics class comment).
 */

const RADIUS = 0.32;
const HALF_HEIGHT = 0.46;
const dt = 1 / 60;

/** A 40 m floor whose top is y = 0, and nothing else. */
async function floorScene() {
  const physics = await Physics.create();
  physics.addStaticCuboid({ size: { x: 40, y: 0.35, z: 40 }, position: { x: 0, y: -0.175, z: 0 } });
  return physics;
}

function settle(physics, handle, frames = 30) {
  for (let i = 0; i < frames; i += 1) {
    physics.moveCharacter(handle, { x: 0, y: -0.2 * dt, z: 0 });
    physics.step();
  }
}

describe('collision groups', () => {
  it('packs membership into the high half and the filter into the low half', () => {
    expect(groups(COLLISION.CAMERA, COLLISION.WORLD)).toBe(0x00040001);
    expect(CAMERA_QUERY).toBe(0x00040001);
    expect(PROP_GROUPS).toBe(0x0002ffff);
  });

  it('stays unsigned when the membership fills the high half', () => {
    // JavaScript's `<<` is signed: 0xffff << 16 is -65536. Rapier reads a u32.
    expect(groups(0xffff, 0xffff)).toBe(0xffffffff);
  });
});

describe('Physics.castSphere (real Rapier)', () => {
  it('reports the distance the sphere travels before touching a wall: face distance minus radius', async () => {
    const physics = await floorScene();
    // Wall face at x = 2.825, the atrium's south-wall arithmetic in miniature.
    physics.addStaticCuboid({ size: { x: 0.35, y: 4, z: 6 }, position: { x: 2.825 + 0.175, y: 2, z: 0 } });
    physics.step();

    const r = 0.2;
    const hit = physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 10, r);
    expect(hit).not.toBeNull();
    expect(Math.abs(hit.toi - (2.825 - r))).toBeLessThan(0.005);
    // The surface normal, pointing back at the caster.
    expect(hit.normal.x).toBeCloseTo(-1, 3);
    physics.dispose();
  });

  it('normalizes the direction, so the distance is in metres whatever magnitude is passed', async () => {
    const physics = await floorScene();
    physics.addStaticCuboid({ size: { x: 0.35, y: 4, z: 6 }, position: { x: 3.175, y: 2, z: 0 } });
    physics.step();

    const a = physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 10, 0.2);
    const b = physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 7, y: 0, z: 0 }, 10, 0.2);
    expect(b.toi).toBeCloseTo(a.toi, 6);
    physics.dispose();
  });

  it('returns null when nothing is within the distance, and for a degenerate cast', async () => {
    const physics = await floorScene();
    physics.addStaticCuboid({ size: { x: 0.35, y: 4, z: 6 }, position: { x: 3.175, y: 2, z: 0 } });
    physics.step();

    expect(physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 2.0, 0.2)).toBeNull();
    expect(physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 0, y: 0, z: 0 }, 10, 0.2)).toBeNull();
    expect(physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 0, 0.2)).toBeNull();
    physics.dispose();
  });

  it('ignores the excluded collider, so a cast from inside the character does not hit the character', async () => {
    const physics = await floorScene();
    physics.addStaticCuboid({ size: { x: 0.35, y: 4, z: 6 }, position: { x: 3.175, y: 2, z: 0 } });
    const capsule = physics.createCharacter({ radius: RADIUS, halfHeight: HALF_HEIGHT, position: { x: 0, y: 0.8, z: 0 } });
    physics.step();

    const blocked = physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 10, 0.2);
    expect(blocked.toi).toBe(0); // starts inside the capsule: stopAtPenetration
    const clear = physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 10, 0.2,
      { exclude: capsule.collider });
    expect(Math.abs(clear.toi - 2.8)).toBeLessThan(0.005);
    physics.dispose();
  });

  it('with CAMERA_QUERY, passes through a PROP box to the wall behind it', async () => {
    const physics = await floorScene();
    physics.addStaticCuboid({ size: { x: 0.35, y: 4, z: 6 }, position: { x: 3.175, y: 2, z: 0 } });
    // A lectern-sized prop in front of the wall, face at x = 1.0.
    physics.addStaticCuboid({
      size: { x: 0.5, y: 1.7, z: 1.2 }, position: { x: 1.25, y: 0.85, z: 0 }, groups: PROP_GROUPS,
    });
    physics.step();

    const unfiltered = physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 10, 0.2);
    expect(Math.abs(unfiltered.toi - 0.8)).toBeLessThan(0.005);

    const camera = physics.castSphere({ x: 0, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 10, 0.2,
      { groups: CAMERA_QUERY });
    expect(Math.abs(camera.toi - 2.8)).toBeLessThan(0.005);
    physics.dispose();
  });
});

describe('Physics.raycast groups argument (real Rapier)', () => {
  it('keeps the old four-argument behaviour, and filters by group when given a fifth', async () => {
    const physics = await floorScene();
    physics.addStaticCuboid({ size: { x: 0.35, y: 4, z: 6 }, position: { x: 3.175, y: 2, z: 0 } });
    physics.addStaticCuboid({
      size: { x: 0.5, y: 1.7, z: 1.2 }, position: { x: 1.25, y: 0.85, z: 0 }, groups: PROP_GROUPS,
    });
    physics.step();

    const origin = { x: 0, y: 1.2, z: 0 };
    const east = { x: 1, y: 0, z: 0 };
    expect(physics.raycast(origin, east, 10).toi).toBeCloseTo(1.0, 4);
    expect(physics.raycast(origin, east, 10, null).toi).toBeCloseTo(1.0, 4);
    expect(physics.raycast(origin, east, 10, null, CAMERA_QUERY).toi).toBeCloseTo(3.0, 4);
    physics.dispose();
  });
});

describe('PROP colliders against the character controller (real Rapier)', () => {
  it('still block the character, which stops at the prop face plus its radius', async () => {
    const physics = await floorScene();
    // Prop's south face at z = -1.2; the character walks north (-z) into it.
    const face = -1.2;
    physics.addStaticCuboid({
      size: { x: 2.6, y: 1.7, z: 0.5 }, position: { x: 0, y: 0.85, z: face - 0.25 }, groups: PROP_GROUPS,
    });
    const capsule = physics.createCharacter({ radius: RADIUS, halfHeight: HALF_HEIGHT, position: { x: 0, y: 0.8, z: 1.5 } });
    physics.step();
    settle(physics, capsule.handle);

    for (let i = 0; i < 180; i += 1) {
      physics.moveCharacter(capsule.handle, { x: 0, y: -0.2 * dt, z: -1.8 * dt });
      physics.step();
    }
    const z = physics.characterPosition(capsule.handle).z;
    expect(Math.abs(z - (face + RADIUS))).toBeLessThan(0.02);
    physics.dispose();
  });
});

describe('Physics.teleportCharacter (real Rapier)', () => {
  it('moves the collider with the body, so the first move after a teleport up is not grounded', async () => {
    const physics = await floorScene();
    const capsule = physics.createCharacter({ radius: RADIUS, halfHeight: HALF_HEIGHT, position: { x: 0, y: 0.8, z: 0 } });
    physics.step();
    settle(physics, capsule.handle);
    expect(physics.moveCharacter(capsule.handle, { x: 0, y: -0.2 * dt, z: 0 }).grounded).toBe(true);
    physics.step();

    physics.teleportCharacter(capsule.handle, { x: 0, y: 4, z: 0 });
    // Without the propagation this read `true`: the controller resolved the move
    // against the collider still resting on the floor 3.2 m below.
    const first = physics.moveCharacter(capsule.handle, { x: 0, y: -0.2 * dt, z: 0 });
    expect(first.grounded).toBe(false);
    expect(first.position.y).toBeGreaterThan(3.9);
    physics.dispose();
  });

  it('resolves the first move after a teleport against the walls at the destination', async () => {
    const physics = await floorScene();
    // Wall face at x = 5.0.
    const face = 5.0;
    physics.addStaticCuboid({ size: { x: 0.35, y: 4, z: 6 }, position: { x: face + 0.175, y: 2, z: 0 } });
    const capsule = physics.createCharacter({ radius: RADIUS, halfHeight: HALF_HEIGHT, position: { x: 0, y: 0.8, z: 0 } });
    physics.step();
    settle(physics, capsule.handle);
    const restY = physics.characterPosition(capsule.handle).y;

    physics.teleportCharacter(capsule.handle, { x: face - 0.4, y: restY, z: 0 });
    // One 0.5 m shove into the wall. Resolved against the stale collider (still
    // at x = 0, five metres from anything) it would land 0.1 m inside the wall.
    const { position } = physics.moveCharacter(capsule.handle, { x: 0.5, y: 0, z: 0 });
    physics.step();
    expect(position.x).toBeLessThanOrEqual(face - RADIUS + 0.02);
    expect(physics.characterPosition(capsule.handle).x).toBeLessThanOrEqual(face - RADIUS + 0.02);
    physics.dispose();
  });

  it('throws for an unknown handle, like every other character call', async () => {
    const physics = await floorScene();
    expect(() => physics.teleportCharacter(99, { x: 0, y: 0, z: 0 })).toThrow(/unknown handle/);
    physics.dispose();
  });
});

describe('Physics.addStaticCuboid rotation and groups (real Rapier)', () => {
  it('takes a quaternion that overrides rotationY, for a box pitched about z', async () => {
    const physics = await floorScene();
    // A 4 m plank pitched 30 degrees about z, centred at (0, 2, 0). A ray straight
    // down at x = 1 meets its top surface where the pitched plane is: y = 2 +
    // tan(30) * 1 + (half-thickness / cos 30).
    const angle = Math.PI / 6;
    const half = 0.05;
    physics.addStaticCuboid({
      size: { x: 4, y: 2 * half, z: 1 },
      position: { x: 0, y: 2, z: 0 },
      rotationY: 1.0, // ignored: `rotation` wins
      rotation: { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) },
    });
    physics.step();
    const hit = physics.raycast({ x: 1, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, 10);
    expect(hit.point.y).toBeCloseTo(2 + Math.tan(angle) + half / Math.cos(angle), 3);
    physics.dispose();
  });

  it('applies collision groups to the collider it creates', async () => {
    const physics = await floorScene();
    const prop = physics.addStaticCuboid({ size: { x: 1, y: 1, z: 1 }, position: { x: 5, y: 0.5, z: 0 }, groups: PROP_GROUPS });
    const world = physics.addStaticCuboid({ size: { x: 1, y: 1, z: 1 }, position: { x: -5, y: 0.5, z: 0 } });
    expect(prop.collider.collisionGroups()).toBe(PROP_GROUPS);
    expect(world.collider.collisionGroups()).toBe(0xffffffff);
    physics.dispose();
  });
});

describe('Physics.addStaticConvexHull (real Rapier)', () => {
  it('builds a solid wedge the character can stand on', async () => {
    const physics = await floorScene();
    // A 2 m-wide wedge rising from y 0 at z = 0 to y 1 at z = -4, solid down to the floor.
    const v = [
      [-1, 0, 0], [1, 0, 0],
      [-1, 0, -4], [1, 0, -4],
      [-1, 1, -4], [1, 1, -4],
    ];
    physics.addStaticConvexHull(new Float32Array(v.flat()));
    physics.step();
    const hit = physics.raycast({ x: 0, y: 3, z: -2 }, { x: 0, y: -1, z: 0 }, 5);
    expect(hit.point.y).toBeCloseTo(0.5, 3);
    expect(hit.normal.y).toBeGreaterThan(0.9);
    physics.dispose();
  });

  it('throws instead of registering a hull that cannot stop anything', async () => {
    const physics = await floorScene();
    // Rapier accepts coplanar points as a flat, zero-volume hull; refused here.
    const coplanar = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]);
    expect(() => physics.addStaticConvexHull(coplanar)).toThrow(/no volume/);
    // Rapier throws "expected instance of OA" for these; rethrown with a reason.
    const collinear = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]);
    expect(() => physics.addStaticConvexHull(collinear)).toThrow(/collinear/);
    expect(() => physics.addStaticConvexHull(new Float32Array([0, 0, 0, 1, 1, 1]))).toThrow(/at least 4/);
    expect(() => physics.addStaticConvexHull([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1])).toThrow(/Float32Array/);
    expect(() => physics.addStaticConvexHull(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, NaN])))
      .toThrow(/finite/);
    // The refused hulls left nothing behind: only the floor's body remains.
    expect(physics.world.bodies.len()).toBe(1);
    expect(physics.world.colliders.len()).toBe(1);
    physics.dispose();
  });
});
