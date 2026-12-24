import {
  describe, it, expect, vi, afterEach,
} from 'vitest';
import * as THREE from 'three';
import { Physics } from '../../src/core/Physics.js';
import { RoomBuilder, planFieldTransform } from '../../src/world/build/RoomBuilder.js';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { AO } from '../../src/world/build/AmbientOcclusion.js';
import { fakeSurfaceSets } from '../helpers/surfaceSets.js';

/**
 * RoomBuilder's visual side after the merge: one mesh per room part and
 * material, world-metre UVs, baked aoMaps on adopted clones, and the colliders
 * exactly as they were (the merge is visual only; the collider lines are not
 * touched, and these counts are what the pre-merge builder made too).
 *
 * Real Rapier, as in tests/integration/mezzanineRamp.test.js, so a collider
 * count is a count of real bodies. Under Node there is no canvas, so the first
 * block runs on a `get`-only stub library exactly as the integration tests do;
 * the second stubs just enough of a canvas for SurfaceTextures to paint, and
 * runs the real MaterialLibrary.
 */

afterEach(() => { vi.unstubAllGlobals(); });

const UP = new THREE.Vector3(0, 1, 0);

/** Records which material each mesh asked for. Only `get`, like every integration test's stub. */
const namedMaterials = () => ({
  get: (name) => Object.assign(new THREE.MeshBasicMaterial(), { name }),
});

/** Enough canvas for SurfaceTextures: each canvas keeps the ImageData it was given. */
function stubCanvasDocument() {
  vi.stubGlobal('document', {
    createElement(tag) {
      if (tag !== 'canvas') return null;
      const canvas = { width: 0, height: 0, image: null };
      canvas.getContext = (type) => (type !== '2d' ? null : {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (image) => { canvas.image = image; },
      });
      return canvas;
    },
  });
}

/** Physics whose static colliders are counted as they are made. */
async function countedPhysics() {
  const physics = await Physics.create();
  const count = { cuboids: 0, hulls: 0 };
  const cuboid = physics.addStaticCuboid.bind(physics);
  const hull = physics.addStaticConvexHull.bind(physics);
  physics.addStaticCuboid = (...args) => { count.cuboids += 1; return cuboid(...args); };
  physics.addStaticConvexHull = (...args) => { count.hulls += 1; return hull(...args); };
  return { physics, count };
}

// Algorithms' footprint, with a west door and two north alcove mouths.
const SIZE = { x: 16, y: 6.2, z: 14 };
const POSITION = { x: 17, y: 0, z: -16 };
const DOOR = { wall: 'west', offset: 5, width: 3, height: 3.4 };
const MOUTH_A = { wall: 'north', offset: 2, width: 4, height: 3.2 };
const MOUTH_B = { wall: 'north', offset: 10, width: 2.4, height: 2.6 };

/**
 * Wall segments for that room, by RoomBuilder.wallSegments: the north wall is
 * solid, lintel, solid, lintel, solid (5); the west wall solid, lintel, solid
 * (3); south and east one each. Plus the floor and the ceiling: 12.
 */
const ROOM_COLLIDERS = 12;
/** Back, two sides, soffit and floor. */
const ALCOVE_COLLIDERS = 5;

const meshesOf = (group) => group.children.filter((c) => c.isMesh);

function buildRoom(rooms, extra = {}) {
  return rooms.room({
    id: 'test:merge', size: SIZE, position: POSITION, openings: [DOOR, MOUTH_A, MOUTH_B], ...extra,
  });
}

/** The north alcove behind MOUTH_A, mouth on the room's north wall line. */
function northAlcove(rooms, extra = {}) {
  const depth = 2.2;
  return rooms.alcove({
    width: MOUTH_A.width,
    height: MOUTH_A.height,
    depth,
    position: {
      x: POSITION.x - SIZE.x / 2 + MOUTH_A.offset + MOUTH_A.width / 2,
      y: 0,
      z: POSITION.z - SIZE.z / 2 - depth / 2,
    },
    ...extra,
  });
}

/** A south alcove, turned by pi as the five real ones are, mouth on the south wall line. */
function southAlcove(rooms) {
  const depth = 1.6;
  return rooms.alcove({
    width: 2.4,
    height: 2.6,
    depth,
    position: { x: 14.8, y: 0, z: POSITION.z + SIZE.z / 2 + depth / 2 },
    rotationY: Math.PI,
  });
}

/** Every vertex of the up-facing faces of `mesh`, with its uv: world position and uv pairs. */
function topVertices(mesh) {
  mesh.updateWorldMatrix(true, false);
  const pos = mesh.geometry.getAttribute('position');
  const nrm = mesh.geometry.getAttribute('normal');
  const uv = mesh.geometry.getAttribute('uv');
  const out = [];
  for (let i = 0; i < pos.count; i += 1) {
    if (nrm.getY(i) < 0.99) continue;
    out.push({
      world: new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mesh.matrixWorld),
      uv: new THREE.Vector2(uv.getX(i), uv.getY(i)),
    });
  }
  return out;
}

/**
 * The value an aoMap holds where `uv` (a mesh uv) lands, read back from the
 * stub canvas the way the GPU would: through the texture's own transform, with
 * three's `flipY` upload putting canvas row 0 at v = 1.
 */
function aoAt(texture, uv) {
  texture.updateMatrix();
  const p = uv.clone().applyMatrix3(texture.matrix);
  const { width, height, data } = texture.image.image;
  const col = Math.min(width - 1, Math.max(0, Math.floor(p.x * width)));
  const row = Math.min(height - 1, Math.max(0, Math.floor((1 - p.y) * height)));
  return data[(row * width + col) * 4] / 255;
}

describe('RoomBuilder merge — stub library, as under Node', () => {
  it('draws a room as floor, ceiling, walls and one mesh per fit-out finish', async () => {
    const { physics, count } = await countedPhysics();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const { group, colliders } = buildRoom(rooms);

    const meshes = meshesOf(group);
    // Before the merge this room was 14 meshes: the floor, one ceiling slab and
    // its 12 wall segments.
    expect(meshes.map((m) => m.name)).toEqual([
      'roomFloor', 'roomCeiling', 'roomWalls', 'roomReveals', 'roomLightSlots', 'roomSteel',
    ]);

    const walls = group.getObjectByName('roomWalls');
    expect(walls.castShadow && walls.receiveShadow).toBe(true);
    expect(walls.material.name).toBe('plaster');
    const floor = group.getObjectByName('roomFloor');
    expect([floor.castShadow, floor.receiveShadow]).toEqual([false, true]);
    expect(floor.material.name).toBe('concreteFloor');
    const ceiling = group.getObjectByName('roomCeiling');
    // The roof casts, so a closed room has no sun in it.
    expect([ceiling.castShadow, ceiling.receiveShadow]).toEqual([true, false]);

    // 10 wall segments merged: 24 vertices and 36 indices each, as BoxGeometry has.
    expect(walls.geometry.getAttribute('position').count).toBe(10 * 24);
    expect(walls.geometry.index.count).toBe(10 * 36);

    expect(colliders).toHaveLength(ROOM_COLLIDERS);
    expect(count).toEqual({ cuboids: ROOM_COLLIDERS, hulls: 0 });
    physics.dispose();
  });

  it('merges the clerestory\'s two ceiling bands into one mesh beside the glazing', async () => {
    const { physics, count } = await countedPhysics();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const { group, colliders } = buildRoom(rooms, { clerestory: true });
    expect(meshesOf(group).map((m) => m.name)).toEqual([
      'roomFloor', 'roomCeiling', 'roomGlazing', 'roomWalls', 'roomReveals', 'roomLightSlots', 'roomSteel',
    ]);
    expect(group.getObjectByName('roomCeiling').geometry.getAttribute('position').count).toBe(2 * 24);
    expect(meshesOf(group)[2].material.name).toBe('glass');
    // The ceiling collider is one full slab whatever is drawn.
    expect(colliders).toHaveLength(ROOM_COLLIDERS);
    expect(count.cuboids).toBe(ROOM_COLLIDERS);
    physics.dispose();
  });

  it('floors an oak room in oakFloor, the per-metre planks, not the props\' oak', async () => {
    const physics = await Physics.create();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const { group } = buildRoom(rooms, { floor: 'oak' });
    expect(group.getObjectByName('roomFloor').material.name).toBe('oakFloor');
    physics.dispose();
  });

  it('draws an alcove as one shell that casts and receives, its floor and its reveal', async () => {
    const { physics, count } = await countedPhysics();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const alcove = northAlcove(rooms, { floor: 'oak' });

    // Six meshes before: back, two sides, soffit, floor and reveal.
    expect(meshesOf(alcove).map((m) => m.name)).toEqual(['alcoveShell', 'alcoveFloor', 'alcoveReveal']);
    const shell = alcove.getObjectByName('alcoveShell');
    // The back used to receive only. It is in the shadow map now.
    expect(shell.castShadow && shell.receiveShadow).toBe(true);
    expect(shell.material.name).toBe('concrete');
    expect(shell.geometry.getAttribute('position').count).toBe(4 * 24);
    expect(alcove.getObjectByName('alcoveFloor').material.name).toBe('oakFloor');

    expect(count).toEqual({ cuboids: ALCOVE_COLLIDERS, hulls: 0 });
    physics.dispose();
  });

  it('keeps the ramp one wedge with its one hull collider', async () => {
    const { physics, count } = await countedPhysics();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const ramp = rooms.ramp({ from: { x: 0, y: 0, z: 0 }, to: { x: -8, y: 3, z: 0 } });
    expect(meshesOf(ramp).map((m) => m.name)).toEqual(['rampWedge']);
    expect(count).toEqual({ cuboids: 0, hulls: 1 });
    physics.dispose();
  });
});

describe('RoomBuilder — world-metre UVs', () => {
  it('lays the room floor and an alcove floor, turned or not, on one plan field: u = x, v = -z', async () => {
    const physics = await Physics.create();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const { group } = buildRoom(rooms);
    const north = northAlcove(rooms);
    const south = southAlcove(rooms);
    for (const mesh of [
      group.getObjectByName('roomFloor'), north.getObjectByName('alcoveFloor'), south.getObjectByName('alcoveFloor'),
    ]) {
      const top = topVertices(mesh);
      expect(top).toHaveLength(4);
      for (const { world, uv } of top) {
        expect(uv.x).toBeCloseTo(world.x, 5);
        expect(uv.y).toBeCloseTo(-world.z, 5);
      }
    }
    physics.dispose();
  });

  it('gives every vertical face of the walls and the shell v = its height above the floor', async () => {
    const physics = await Physics.create();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const { group } = buildRoom(rooms);
    const south = southAlcove(rooms);
    for (const mesh of [group.getObjectByName('roomWalls'), south.getObjectByName('alcoveShell')]) {
      mesh.updateWorldMatrix(true, false);
      const pos = mesh.geometry.getAttribute('position');
      const uv = mesh.geometry.getAttribute('uv');
      for (let i = 0; i < pos.count; i += 1) {
        const world = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mesh.matrixWorld);
        expect(uv.getY(i)).toBeCloseTo(world.y, 5);
      }
    }
    physics.dispose();
  });

  it('runs the ramp\'s walking surface on the hall floor\'s plan field', async () => {
    const physics = await Physics.create();
    const rooms = new RoomBuilder({ materials: namedMaterials(), physics });
    const wedge = rooms.ramp({ from: { x: 3, y: 0, z: -16 }, to: { x: -5.5, y: 3, z: -16 } }).children[0];
    wedge.updateWorldMatrix(true, false);
    const pos = wedge.geometry.getAttribute('position');
    const nrm = wedge.geometry.getAttribute('normal');
    const uv = wedge.geometry.getAttribute('uv');
    let top = 0;
    for (let i = 0; i < pos.count; i += 1) {
      if (nrm.getY(i) < 0.9) continue; // the incline, about 0.94
      top += 1;
      const world = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(wedge.matrixWorld);
      expect(uv.getX(i)).toBeCloseTo(world.x, 5);
      expect(uv.getY(i)).toBeCloseTo(-world.z, 5);
    }
    expect(top).toBe(6);
    physics.dispose();
  });
});

describe('planFieldTransform', () => {
  it('maps a frame\'s plan UVs onto its own field, through three\'s own uv matrix, at any turn', () => {
    const size = { x: 4, z: 2.2 };
    const origin = { x: 14.8, z: -8.2 };
    for (const rotationY of [0, Math.PI, 0.7, -2.1]) {
      const t = planFieldTransform({ size, origin, rotationY });
      const m = new THREE.Matrix3().setUvTransform(
        t.offset[0], t.offset[1], t.repeat[0], t.repeat[1], t.rotation, 0, 0,
      );
      for (const [x, z] of [[0, 0], [-2, -1.1], [2, 1.1], [1.3, -0.4]]) {
        const world = new THREE.Vector3(x, 0, z).applyAxisAngle(UP, rotationY).add(new THREE.Vector3(origin.x, 0, origin.z));
        const field = new THREE.Vector2(world.x, -world.z).applyMatrix3(m);
        expect(field.x).toBeCloseTo(x / size.x + 0.5, 9);
        // Row 0 of the field, the frame's north edge (z = -size.z / 2), at v = 1.
        expect(field.y).toBeCloseTo(-z / size.z + 0.5, 9);
      }
    }
  });
});

describe('RoomBuilder — baked occlusion, real library on a stub canvas', () => {
  const build = async () => {
    stubCanvasDocument();
    const physics = await Physics.create();
    // With the texture sets (stand-ins), so the clones' shared maps are real objects.
    const materials = new MaterialLibrary(null, { textures: fakeSurfaceSets() });
    const adopted = [];
    const adopt = materials.adopt.bind(materials);
    materials.adopt = (material, ...textures) => { adopted.push([material, ...textures]); return adopt(material, ...textures); };
    const rooms = new RoomBuilder({ materials, physics });
    const { group } = buildRoom(rooms);
    const north = northAlcove(rooms);
    const south = southAlcove(rooms);
    return { physics, materials, adopted, group, north, south };
  };

  it('gives the floor and the walls each an adopted clone wearing its own aoMap, sharing the base\'s maps', async () => {
    const { physics, materials, adopted, group } = await build();
    const floor = group.getObjectByName('roomFloor');
    const walls = group.getObjectByName('roomWalls');
    for (const [mesh, base] of [[floor, materials.get('concreteFloor')], [walls, materials.get('plaster')]]) {
      expect(mesh.material).not.toBe(base);
      expect(mesh.material.map).toBe(base.map);
      expect(mesh.material.roughnessMap).toBe(base.roughnessMap);
      expect(mesh.material.aoMapIntensity).toBe(1);
      expect(mesh.material.aoMap.colorSpace).toBe(THREE.NoColorSpace);
      expect(adopted.some(([m, t]) => m === mesh.material && t === mesh.material.aoMap)).toBe(true);
      expect(materials.textures.has(mesh.material.aoMap)).toBe(true);
    }
    // The spec's live check reads the first child wearing an aoMap: the floor, a
    // 16 m room at 10 px per metre.
    expect(group.children.find((c) => c.material?.aoMap)).toBe(floor);
    expect(floor.material.aoMap.image.width).toBe(160);
    expect(floor.material.aoMap.image.height).toBe(140);
    // The walls' ramp: one column, v = height / size.y.
    expect([walls.material.aoMap.image.width, walls.material.aoMap.repeat.y]).toEqual([1, 1 / SIZE.y]);
    // The ceiling keeps the shared plaster.
    expect(group.getObjectByName('roomCeiling').material).toBe(materials.get('plaster'));
    physics.dispose();
  });

  it('darkens the floor along a solid wall, not across a door or at the centre', async () => {
    const { physics, group } = await build();
    const floor = group.getObjectByName('roomFloor');
    const ao = floor.material.aoMap;
    const face = AO.WALL_INSET + 0.05; // just inside a wall's face
    const at = (x, z) => aoAt(ao, new THREE.Vector2(POSITION.x + x, -(POSITION.z + z)));
    const centre = at(0, 0);
    expect(centre).toBeGreaterThan(0.99);
    // The south wall is solid: dark at its foot.
    expect(at(0, SIZE.z / 2 - face)).toBeLessThan(0.7);
    // The north wall, between the two alcove mouths (x 6..10 along it), is solid too.
    expect(at(-SIZE.x / 2 + 8, -SIZE.z / 2 + face)).toBeLessThan(0.7);
    // The middle of MOUTH_A (along 2..6, so 4) is open: no wall to darken it.
    expect(at(-SIZE.x / 2 + 4, -SIZE.z / 2 + face)).toBeGreaterThan(0.95);
    // The west door (along 5..8 from the north end, so 6.5).
    expect(at(-SIZE.x / 2 + face, -SIZE.z / 2 + 6.5)).toBeGreaterThan(0.95);
    physics.dispose();
  });

  it('lays each alcove floor\'s own field under it, back wall dark and mouth open, turned or not', async () => {
    const { physics, north, south } = await build();
    for (const alcove of [north, south]) {
      const floor = alcove.getObjectByName('alcoveFloor');
      const ao = floor.material.aoMap;
      expect(ao).toBeTruthy();
      expect(floor.material.map).toBeTruthy();
      alcove.updateMatrixWorld(true);
      const depth = alcove === north ? 2.2 : 1.6;
      // Local points: just inside the back wall's face (0.125 from its centreline
      // at -depth / 2), and just inside the mouth, both on the centre line.
      const plan = (lz) => {
        const w = alcove.localToWorld(new THREE.Vector3(0, 0, lz));
        return new THREE.Vector2(w.x, -w.z);
      };
      expect(aoAt(ao, plan(-depth / 2 + 0.125 + 0.03))).toBeLessThan(0.7);
      expect(aoAt(ao, plan(depth / 2 - 0.05))).toBeGreaterThan(0.95);
    }
    expect(south.getObjectByName('alcoveFloor').material.aoMap.rotation).toBeCloseTo(Math.PI, 12);
    physics.dispose();
  });

  it('shares one shell clone and one ramp between every alcove of a shell material', async () => {
    const { physics, materials, north, south } = await build();
    const a = north.getObjectByName('alcoveShell').material;
    const b = south.getObjectByName('alcoveShell').material;
    expect(a).toBe(b);
    expect(a).not.toBe(materials.get('concrete'));
    expect(a.map).toBe(materials.get('concrete').map);
    expect([a.aoMap.image.width, a.aoMap.image.height]).toEqual([1, 64]);
    expect(a.aoMap.repeat.y).toBeCloseTo(1 / 6, 12);
    // The floor of the niche reads darker on the shell than its top does.
    const low = aoAt(a.aoMap, new THREE.Vector2(0, 0.05));
    const high = aoAt(a.aoMap, new THREE.Vector2(0, 2.5));
    expect(low).toBeLessThan(high);
    expect(high).toBeCloseTo(AO.ALCOVE_SHELL, 2);
    physics.dispose();
  });

  it('hands every clone and map to the library, which disposes them with itself', async () => {
    const { physics, materials, adopted } = await build();
    const disposed = new Set();
    for (const [material, ...textures] of adopted) {
      material.addEventListener('dispose', () => disposed.add(material));
      for (const t of textures) t.addEventListener('dispose', () => disposed.add(t));
    }
    // A room floor and walls, two alcove floors, one shared shell.
    expect(adopted).toHaveLength(5);
    materials.dispose();
    for (const [material, ...textures] of adopted) {
      expect(disposed.has(material)).toBe(true);
      for (const t of textures) expect(disposed.has(t)).toBe(true);
    }
    physics.dispose();
  });
});
