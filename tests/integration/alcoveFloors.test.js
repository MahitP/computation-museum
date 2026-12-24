import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Physics, CAMERA_QUERY } from '../../src/core/Physics.js';
import { RoomBuilder } from '../../src/world/build/RoomBuilder.js';
import { LOCOMOTION } from '../../src/character/Locomotion.js';
import { BODY } from '../../src/character/Body.js';

/**
 * Alcoves, ceilings and the camera's view of them, against real Rapier and the
 * real RoomBuilder.
 *
 * Two defects motivated this file, neither visible in a screenshot:
 *  - None of the 13 alcoves had a floor. The room's floor stops at its wall
 *    line, which is each niche's mouth, and behind it there was neither a mesh
 *    nor a collider.
 *  - The five south alcoves (rotationY = pi) had their back-wall collider
 *    across the mouth, because that one collider ignored the rotation: an
 *    invisible wall at the room's own wall line, and no collider at all where
 *    the back wall is drawn.
 *
 * The rooms are the real wings' dimensions: Foundations with its 4.2 x 4.6 x 2.4
 * north alcove, and Algorithms with the 2.4 x 2.6 x 1.6 south alcove that holds
 * 2048.
 */

const dt = 1 / 60;
const WALK = 1.8;

/** Records which material each mesh asked for. RoomBuilder only ever calls `get`. */
const namedMaterials = () => ({
  get: (name) => Object.assign(new THREE.MeshBasicMaterial(), { name }),
});

const FOUNDATIONS = {
  size: { x: 18, y: 6.2, z: 14 },
  position: { x: 0, y: 0, z: -16 },
  alcove: { width: 4.2, height: 4.6, depth: 2.4 },
};
const ALGORITHMS = {
  size: { x: 16, y: 6.2, z: 14 },
  position: { x: 17, y: 0, z: -16 },
  // 2048's alcove: offset 4.6 along the south wall, mouth on the wall at z -9.
  alcove: { width: 2.4, height: 2.6, depth: 1.6, offset: 4.6 },
};

async function buildScene() {
  const physics = await Physics.create();
  const rooms = new RoomBuilder({ materials: namedMaterials(), physics });

  // Foundations, with its north alcove.
  const f = FOUNDATIONS;
  rooms.room({
    id: 'test:foundations',
    size: f.size,
    position: f.position,
    openings: [
      { wall: 'north', offset: (f.size.x - f.alcove.width) / 2, width: f.alcove.width, height: f.alcove.height },
    ],
    floor: 'oak',
  });
  const northWallZ = f.position.z - f.size.z / 2; // -23
  const northCentreZ = northWallZ - f.alcove.depth / 2;
  const north = rooms.alcove({
    ...f.alcove,
    position: { x: 0, y: 0, z: northCentreZ },
    floor: 'oak',
  });

  // Algorithms, with 2048's south alcove.
  const a = ALGORITHMS;
  rooms.room({
    id: 'test:algorithms',
    size: a.size,
    position: a.position,
    openings: [{ wall: 'south', offset: a.alcove.offset, width: a.alcove.width, height: a.alcove.height }],
  });
  const southWallZ = a.position.z + a.size.z / 2; // -9
  const southX = a.position.x - a.size.x / 2 + a.alcove.offset + a.alcove.width / 2; // 14.8
  const southCentreZ = southWallZ + a.alcove.depth / 2;
  const south = rooms.alcove({
    width: a.alcove.width,
    height: a.alcove.height,
    depth: a.alcove.depth,
    position: { x: southX, y: 0, z: southCentreZ },
    rotationY: Math.PI,
  });

  physics.step(); // queries see nothing until the broad phase has been built once

  return {
    physics,
    north: { group: north, wallZ: northWallZ, centreZ: northCentreZ, backFace: northCentreZ - f.alcove.depth / 2 + 0.125 },
    south: { group: south, x: southX, wallZ: southWallZ, centreZ: southCentreZ, backFace: southCentreZ + a.alcove.depth / 2 - 0.125 },
  };
}

function spawn(physics, at) {
  const capsule = physics.createCharacter({
    radius: BODY.radius, halfHeight: BODY.halfHeight, offset: BODY.contactOffset,
    position: { x: at.x, y: BODY.standOffset + 0.01, z: at.z },
  });
  for (let i = 0; i < 30; i += 1) {
    physics.moveCharacter(capsule.handle, { x: 0, y: LOCOMOTION.groundStick * dt, z: 0 });
    physics.step();
  }
  return capsule;
}

function walk(physics, handle, velocity, seconds) {
  const path = [];
  for (let i = 0; i < Math.round(seconds / dt); i += 1) {
    physics.moveCharacter(handle, { x: velocity.x * dt, y: LOCOMOTION.groundStick * dt, z: velocity.z * dt });
    physics.step();
    path.push(physics.characterPosition(handle));
  }
  return path;
}

describe('alcove floors (real Rapier)', () => {
  it('carries a visitor walking north into the Foundations alcove at standing height, to its back wall', async () => {
    const { physics, north } = await buildScene();
    // Off the alcove's centre line, so this measures the floor rather than the
    // centre-plane case (asserted separately below).
    const capsule = spawn(physics, { x: 0.4, z: north.wallZ + 2 });
    const path = walk(physics, capsule.handle, { x: 0, z: -WALK }, 3);

    for (const p of path) {
      expect(Math.abs(p.y - BODY.standOffset), `at z ${p.z.toFixed(2)}`).toBeLessThan(0.02);
    }
    const end = path[path.length - 1];
    // It went in, past the mouth, all the way to the back wall.
    expect(end.z).toBeLessThan(north.wallZ - 1);
    // The back wall is to the north (-z), so the centre stops a radius south of it.
    expect(Math.abs(end.z - (north.backFace + BODY.radius))).toBeLessThan(0.03);
    physics.dispose();
  });

  it('lets a visitor into a south alcove: the invisible wall across its mouth is gone', async () => {
    const { physics, south } = await buildScene();
    const capsule = spawn(physics, { x: south.x + 0.3, z: south.wallZ - 1.5 });
    const path = walk(physics, capsule.handle, { x: 0, z: WALK }, 3);
    const end = path[path.length - 1];

    // Passes the mouth plane by well over half a metre (the old collider stopped
    // the capsule 0.45 m short of it) and stops at the drawn back wall instead.
    expect(end.z).toBeGreaterThan(south.wallZ + 0.5);
    expect(Math.abs(end.z - (south.backFace - BODY.radius))).toBeLessThan(0.03);
    for (const p of path) expect(Math.abs(p.y - BODY.standOffset)).toBeLessThan(0.02);
    physics.dispose();
  });

  it('puts the south alcove\'s back-wall collider where its back wall is drawn', async () => {
    const { physics, south } = await buildScene();
    // The browser check from the spec: a ray from inside the room toward +z,
    // through the mouth, used to stop at -9.125 (the misplaced collider's face).
    const hit = physics.raycast({ x: south.x + 0.9, y: 1, z: -12 }, { x: 0, y: 0, z: 1 }, 10);
    expect(hit.point.z).toBeCloseTo(-7.525, 3);
    expect(hit.point.z).toBeCloseTo(south.backFace, 3);
    physics.dispose();
  });

  it('holds a visitor standing on the alcove floor\'s own centre lines', async () => {
    // Rapier's controller sinks a capsule about 10 cm when its centre lands
    // exactly on a cuboid collider's centre plane (documented on the mezzanine
    // deck). Every alcove's floor collider is centred on the alcove's own x,
    // which is where exhibits are centred and where a visitor at the console
    // stands, so this pins the knife-edge case on purpose.
    const { physics, north } = await buildScene();
    const floorCentreZ = north.centreZ - 0.0625;
    for (const z of [floorCentreZ, north.centreZ, north.centreZ + 0.6]) {
      const capsule = spawn(physics, { x: 0, z });
      let worst = 0;
      for (let i = 0; i < 180; i += 1) {
        physics.moveCharacter(capsule.handle, { x: 0, y: LOCOMOTION.groundStick * dt, z: 0 });
        physics.step();
        worst = Math.max(worst, Math.abs(physics.characterPosition(capsule.handle).y - BODY.standOffset));
      }
      expect(worst, `standing at x 0, z ${z}`).toBeLessThan(0.01);
    }
    physics.dispose();
  });

  it('draws the floor it collides with: flush with the room floor and ending exactly at the mouth', async () => {
    const { physics, north, south } = await buildScene();
    for (const { group, wallZ, mouthSide } of [
      { ...north, mouthSide: 'max' },
      { ...south, mouthSide: 'min' },
    ]) {
      const floor = group.getObjectByName('alcoveFloor');
      expect(floor?.isMesh).toBe(true);
      expect(floor.receiveShadow).toBe(true);
      group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(floor);
      expect(box.max.y).toBeCloseTo(0, 6);
      // The mouth is the room's wall line: the alcove floor stops there and the
      // room floor starts there, so the two never overlap (no z-fighting).
      expect(box[mouthSide].z).toBeCloseTo(wallZ, 6);
    }
    // The room floors' own materials: planks per metre (`oakFloor`), not the
    // props' `oak`, so the niche's boards match the room's across the mouth.
    expect(north.group.getObjectByName('alcoveFloor').material.name).toBe('oakFloor');
    expect(south.group.getObjectByName('alcoveFloor').material.name).toBe('concreteFloor');
    physics.dispose();
  });

  it('maps the floor in world plan metres, so a shared texture runs on across the mouth', async () => {
    // The floor used to carry a box's 0..1 face UVs scaled by the niche's share
    // of the room floor (floorUvScale). World-metre UVs give the same density by
    // construction: every top vertex reads uv = (world x, -world z), the field
    // the room floor itself samples, whichever way the niche is turned (the
    // south alcove is rotated by pi, and its top still maps world, not local).
    const { physics, north, south } = await buildScene();
    for (const { group } of [north, south]) {
      group.updateMatrixWorld(true);
      const floor = group.getObjectByName('alcoveFloor');
      const pos = floor.geometry.getAttribute('position');
      const nrm = floor.geometry.getAttribute('normal');
      const uv = floor.geometry.getAttribute('uv');
      const world = new THREE.Vector3();
      let tops = 0;
      for (let i = 0; i < pos.count; i += 1) {
        if (nrm.getY(i) < 0.99) continue;
        world.fromBufferAttribute(pos, i).applyMatrix4(floor.matrixWorld);
        expect(uv.getX(i)).toBeCloseTo(world.x, 5);
        expect(uv.getY(i)).toBeCloseTo(-world.z, 5);
        tops += 1;
      }
      expect(tops).toBe(4);
    }
    physics.dispose();
  });
});

describe('ceiling and soffit colliders (real Rapier)', () => {
  it('stops an upward camera sphere at the room ceiling', async () => {
    const { physics } = await buildScene();
    const from = 1.94;
    const r = 0.2;
    const hit = physics.castSphere({ x: 3, y: from, z: -14 }, { x: 0, y: 1, z: 0 }, 20, r, { groups: CAMERA_QUERY });
    expect(hit).not.toBeNull();
    expect(Math.abs(hit.toi - (FOUNDATIONS.size.y - from - r))).toBeLessThan(0.01);
    physics.dispose();
  });

  it('closes a clerestory room too, glazed slot included', async () => {
    const physics = await Physics.create();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const size = { x: 18, y: 9, z: 16 };
    rooms.room({ id: 'test:clerestory', size, position: { x: 0, y: 0, z: 0 }, clerestory: true });
    physics.step();
    // Straight up the middle, through where the glass slot is drawn.
    const hit = physics.castSphere({ x: 0, y: 1.94, z: 0 }, { x: 0, y: 1, z: 0 }, 20, 0.2, { groups: CAMERA_QUERY });
    expect(hit).not.toBeNull();
    expect(Math.abs(hit.toi - (size.y - 1.94 - 0.2))).toBeLessThan(0.01);
    physics.dispose();
  });

  it('stops an upward camera sphere at an alcove soffit, in either orientation', async () => {
    const { physics, north, south } = await buildScene();
    const r = 0.2;
    const up = { x: 0, y: 1, z: 0 };
    const n = physics.castSphere({ x: 0.5, y: 1.94, z: north.centreZ }, up, 20, r, { groups: CAMERA_QUERY });
    expect(Math.abs(n.toi - (FOUNDATIONS.alcove.height - 0.125 - 1.94 - r))).toBeLessThan(0.01);
    const s = physics.castSphere({ x: south.x, y: 1.6, z: south.centreZ }, up, 20, r, { groups: CAMERA_QUERY });
    expect(Math.abs(s.toi - (ALGORITHMS.alcove.height - 0.125 - 1.6 - r))).toBeLessThan(0.01);
    physics.dispose();
  });
});
