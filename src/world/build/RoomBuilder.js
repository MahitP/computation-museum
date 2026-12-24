import * as THREE from 'three';
import { bounceTexture, WALL_LIGHT } from './BouncedLight.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { projectBoxUVs } from './BoxUV.js';
import { floorOcclusion, wallOcclusionColumn, alcoveOcclusionColumn } from './AmbientOcclusion.js';
import { paintOcclusion } from './SurfaceTextures.js';

/**
 * Pure geometry solver: given a wall length and openings, return the solid
 * spans to build, including lintels above openings that stop short of the
 * ceiling. Overlapping openings are merged and out-of-range ones clipped, so a
 * malformed room spec produces a sensible wall rather than inverted geometry.
 *
 * Returns segments as { start, length, height, yOffset } in wall-local units.
 */
export function wallSegments({ length, height, openings = [] }) {
  const valid = openings
    .filter((o) => o.width > 0 && o.offset < length)
    .map((o) => ({
      start: Math.max(0, o.offset),
      end: Math.min(length, o.offset + o.width),
      height: Math.min(height, o.height),
    }))
    .filter((o) => o.end > o.start)
    .sort((a, b) => a.start - b.start);

  // Merge overlaps, keeping the tallest opening in each merged run.
  const merged = [];
  for (const o of valid) {
    const last = merged[merged.length - 1];
    if (last && o.start <= last.end) {
      last.end = Math.max(last.end, o.end);
      last.height = Math.max(last.height, o.height);
    } else {
      merged.push({ ...o });
    }
  }

  const segments = [];
  let cursor = 0;
  for (const o of merged) {
    if (o.start > cursor) {
      segments.push({ start: cursor, length: o.start - cursor, height, yOffset: 0 });
    }
    if (o.height < height) {
      segments.push({
        start: o.start,
        length: o.end - o.start,
        height: height - o.height,
        yOffset: o.height,
      });
    }
    cursor = o.end;
  }
  if (cursor < length) {
    segments.push({ start: cursor, length: length - cursor, height, yOffset: 0 });
  }

  return segments.filter((s) => s.length > 1e-9);
}

const WALL_THICKNESS = 0.35;

/** An alcove's own shell: back wall, side walls and soffit are all this thick. */
const ALCOVE_SHELL = 0.25;

const UP = new THREE.Vector3(0, 1, 0);

/**
 * The fit-out a gallery wall gets where it meets the floor and the ceiling
 * (BRIEF.md, Architecture): a 100 mm skirting recessed 15 mm into each face,
 * and a 20 mm shadow gap under the ceiling. Both are drawn only; the wall's
 * collider is still the whole segment.
 */
export const SKIRTING = Object.freeze({ height: 0.1, recess: 0.015 });
export const CEILING_GAP = Object.freeze({ height: 0.02, recess: 0.02 });

/**
 * The black-steel portal that lines an opening: a 30 mm lining on both jambs
 * and the head, the wall's full depth plus the flanges, and a 50 mm flange
 * 10 mm proud of each face round the outside. Doorways (not niche mouths) also
 * get a 6 mm threshold plate across the reveal.
 */
export const PORTAL = Object.freeze({ lining: 0.03, flange: 0.05, proud: 0.01, threshold: 0.006 });

/**
 * Linear light slots recessed in a ceiling: a 60 mm luminous strip hanging
 * 6 mm below the plane in a 110 mm black reveal, ending `endMargin` short of
 * each end wall. Rooms narrower than `minRoom` get none.
 */
export const LIGHT_SLOT = Object.freeze({ width: 0.06, rim: 0.11, endMargin: 2.2, minRoom: 6 });

/**
 * A clerestory's skylight: the glazing sits at the top of the ceiling slab,
 * so the slot reads as a light well, and slim black-steel mullions about
 * `bay` apart (and one along the middle) cross it below the glass. They cast,
 * so the sun through the skylight lands on the floor in panes.
 */
export const SKYLIGHT = Object.freeze({ bay: 2.0, mullion: 0.05, depth: 0.12, glassLift: 0.22 });

/** Wall axis descriptors: which local axis a wall runs along, and its outward normal. */
const WALLS = {
  north: { along: 'x', sign: -1 },
  south: { along: 'x', sign: 1 },
  west: { along: 'z', sign: -1 },
  east: { along: 'z', sign: 1 },
};

/**
 * The height the shared alcove-shell ramp spans, metres: alcoveOcclusionColumn's
 * own default. The tallest niche is Foundations' 4.6 m, whose soffit top
 * (4.725 m) still lands inside it, so no shell samples the clamped end.
 */
const ALCOVE_AO_SPAN = 6;

/**
 * How an aoMap painted from a plan field (`floorOcclusion`: row 0 north, column 0
 * west, in some frame's own axes) is laid onto a mesh wearing world-metre plan
 * UVs (BoxUV.js: u = world x, v = -world z).
 *
 * The field belongs to a frame centred at `origin` (world x, z) and turned
 * `rotationY` about +y, the way an Object3D is: a room's group (never turned) or
 * an alcove's (turned by pi in the five south alcoves). For a world point, the
 * field coordinate it should read is the frame-local `(x / size.x + 0.5,
 * -z / size.z + 0.5)`, the `-z` because three uploads a canvas with `flipY`, so
 * row 0 lands at v = 1. Undoing the frame's turn on the plan UV `(u, v)` is a
 * rotation by the same angle in uv, which is exactly what three's own
 * `Texture.rotation` applies (Matrix3.setUvTransform: `u' = sx (c u + s v) + tx`,
 * `v' = sy (-s u + c v) + ty`, about a centre of (0, 0)), so the whole map is
 * one repeat, one offset and one rotation. The turned niches need no second UV
 * channel, which would have been another shader variant: every floor wearing a
 * baked aoMap, room or niche, turned or not, shares one program.
 *
 * Unturned, this is SurfaceTextures' `repeat [1/size.x, 1/size.z]`, offset
 * `[0.5, 0.5]` moved by the frame's own position, so two rooms' fields can each
 * sit under their own room while their albedo samples one continuous field.
 *
 * Pure numbers; tests/presenters/RoomBuilderMerge.test.js checks it against
 * three's own matrix.
 */
export function planFieldTransform({ size, origin = { x: 0, z: 0 }, rotationY = 0 }) {
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  const sx = 1 / size.x;
  const sy = 1 / size.z;
  return {
    repeat: [sx, sy],
    offset: [0.5 - sx * (c * origin.x - s * origin.z), 0.5 + sy * (s * origin.x + c * origin.z)],
    rotation: rotationY,
  };
}

/**
 * A box of `w` x `h` x `d` centred at `local` in its mesh's frame, wearing
 * world-metre UVs (BoxUV.projectBoxUVs, `mode` 'plan' or 'height').
 *
 * `frame` places the mesh's frame for the projection only: positions and
 * normals are turned by `quaternion` (if any) and moved by `origin` before they
 * are projected, so a niche turned by pi samples the same field as the room it
 * opens off. The geometry itself stays in the mesh's frame. `origin.y` is 0 for
 * every room and alcove, so a vertical face's v is its height above that room's
 * own floor and one ramp per height (wallOcclusionColumn, alcoveOcclusionColumn)
 * fits it whatever level the floor is at.
 */
function box(w, h, d, local, mode, frame) {
  const geometry = new THREE.BoxGeometry(w, h, d).translate(local.x, local.y, local.z);
  projectUVs(geometry, mode, frame);
  return geometry;
}

const _v = new THREE.Vector3();

function projectUVs(geometry, mode, { origin, quaternion = null }) {
  let positions = geometry.getAttribute('position').array;
  let normals = geometry.getAttribute('normal').array;
  if (quaternion) {
    const turn = (source) => {
      const out = new Float32Array(source.length);
      for (let i = 0; i < source.length; i += 3) {
        _v.set(source[i], source[i + 1], source[i + 2]).applyQuaternion(quaternion);
        out[i] = _v.x;
        out[i + 1] = _v.y;
        out[i + 2] = _v.z;
      }
      return out;
    };
    positions = turn(positions);
    normals = turn(normals);
  }
  const uv = projectBoxUVs(positions, normals, { offset: origin, horizontal: mode });
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * One geometry from several, the parts disposed. A lone part is returned as it
 * is. Every part is an indexed BoxGeometry with the same three attributes, so
 * `mergeGeometries` cannot refuse them; if it ever does, that is a bug here and
 * it throws rather than drawing nothing.
 */
function merged(parts) {
  if (parts.length === 1) return parts[0];
  const geometry = mergeGeometries(parts);
  if (!geometry) throw new Error(`RoomBuilder: could not merge ${parts.length} box geometries`);
  for (const part of parts) part.dispose();
  return geometry;
}

/**
 * An aoMap painted from `field()`, or null where nothing can be painted (Node,
 * the tests). The field is only computed when a canvas could take it: a room's
 * floor field is up to 256 x 256 samples, and an integration test builds rooms
 * by the dozen. paintOcclusion still makes the final call.
 */
function occlusionTexture(field, { repeat, offset = [0, 0], rotation = 0 }) {
  if (typeof globalThis.document?.createElement !== 'function') return null;
  const texture = paintOcclusion(field(), { repeat, offset });
  if (texture) texture.rotation = rotation;
  return texture;
}

/**
 * Builds rooms as box geometry with matching static colliders, merged per room
 * and material: a room is a floor, its walls, its ceiling and (clerestory rooms)
 * its glazing, one mesh each, where every wall segment and ceiling slab used to
 * be a mesh of its own. Counted over all ten wings built in Node: the 11 rooms
 * went from 136 meshes (4 to 16 each) to 38 (3 or 4), and the 13 alcoves from
 * 6 meshes each to 3 (shell, floor, reveal), each one a draw call fewer in the
 * main pass and, for the casters, in the shadow pass. The colliders are the
 * same 192, size for size. Every room is a Group so a Sector can toggle its
 * visibility with one flag.
 *
 * Every box wears world-metre UVs (BoxUV.js), which is what lets a room's parts
 * merge without any face's mapping changing and lets a texture's repeat read
 * "per metre" (MaterialLibrary, ROOM_UVS 'metres'). Floors and walls carry the
 * baked occlusion of AmbientOcclusion.js as an aoMap, on clones of the library's
 * materials that the library adopts and disposes. Where nothing can be painted
 * (Node) they wear the shared materials themselves, so a test's stub library
 * only ever sees `get`.
 */
export class RoomBuilder {
  constructor({ materials, physics }) {
    this.materials = materials;
    this.physics = physics;
    /** `alcoveShell:<material>` -> the clone every alcove of that shell shares. */
    this._shellMaterials = new Map();
    /** The one alcove-shell ramp, painted on first use; null without a canvas. */
    this._alcoveOcclusion = undefined;
  }

  /**
   * `base` itself, or, when an aoMap could be painted, a clone of it wearing that
   * map, handed to the library to dispose. The clone shares `base`'s textures
   * (same objects, so same repeat and one upload); only the aoMap is its own.
   */
  _withOcclusion(base, aoMap) {
    if (!aoMap) return base;
    const material = base.clone();
    material.aoMap = aoMap;
    material.aoMapIntensity = 1;
    return this.materials.adopt?.(material, aoMap) ?? material;
  }

  _alcoveShellMaterial(name) {
    const key = `alcoveShell:${name}`;
    if (!this._shellMaterials.has(key)) {
      if (this._alcoveOcclusion === undefined) {
        this._alcoveOcclusion = occlusionTexture(
          () => alcoveOcclusionColumn({ spanM: ALCOVE_AO_SPAN }), { repeat: [1, 1 / ALCOVE_AO_SPAN] },
        );
      }
      this._shellMaterials.set(key, this._withOcclusion(this.materials.get(name), this._alcoveOcclusion));
    }
    return this._shellMaterials.get(key);
  }

  /** `material`, or a clone of it, wearing the light `paint` throws across the plan. */
  _withBounce(material, base, { size, position, paint }) {
    if (!paint) return material;
    const lit = material === base ? base.clone() : material;
    lit.lightMap = bounceTexture({ size, paint }, planFieldTransform({ size, origin: position }));
    lit.lightMapIntensity = WALL_LIGHT;
    this.materials.adopt?.(lit, lit.lightMap);
    return lit;
  }

  /**
   * `paint` colours whole walls, `{ north: 0xffa51f }`. `lantern` opens the middle of
   * the ceiling into a raised rooflight, `{ width, depth, rise }`: only drawn, so the
   * camera still stops at the ceiling round it.
   */
  room({ id, size, position, openings = [], clerestory = false, floor = 'concrete', paint = null, lantern = null }) {
    const group = new THREE.Group();
    group.name = `room:${id}`;
    group.position.set(position.x, position.y, position.z);
    // The plan, for what is placed in the room afterwards (Dressing.js: the
    // doorways a bench must keep clear of).
    group.userData.room = { id, size, position, openings };

    const colliders = [];
    // Plaster, the halls' warm white; the alcoves cut into them are cast
    // concrete (`shellMaterial`), a clear step darker, so a niche reads as a
    // recess before any light is counted.
    const wallMaterial = this.materials.get('plaster');
    // The room's own frame for its UVs: its plan position, so neighbouring rooms'
    // floors and walls sample one field where they meet (y 0: see `box`).
    const frame = { origin: { x: position.x, y: 0, z: position.z } };

    /**
     * Floor: `oakFloor` (planks per metre) rather than the props' `oak`, and its
     * own baked occlusion, darker along every solid wall and fading out across
     * each door and alcove mouth. Algorithms' 16 x 14 m floor is a 160 x 140
     * field (10 px per metre). It is the group's first child, which is what the
     * spec's live check (`room.children.find(c => c.material?.aoMap)`) reads.
     */
    const floorBase = this.materials.get(floor === 'oak' ? 'oakFloor' : 'concreteFloor');
    const floorMesh = new THREE.Mesh(
      box(size.x, WALL_THICKNESS, size.z, { x: 0, y: -WALL_THICKNESS / 2, z: 0 }, 'plan', frame),
      this._withBounce(this._withOcclusion(
        floorBase,
        occlusionTexture(() => floorOcclusion({ size, openings }), planFieldTransform({ size, origin: position })),
      ), floorBase, { size, position, paint }),
    );
    floorMesh.name = 'roomFloor';
    floorMesh.receiveShadow = true;
    group.add(floorMesh);
    colliders.push(this.physics.addStaticCuboid({
      size: { x: size.x, y: WALL_THICKNESS, z: size.z },
      position: { x: position.x, y: position.y - WALL_THICKNESS / 2, z: position.z },
    }));

    /**
     * A ceiling collider for every room, clerestory rooms included, spanning the
     * whole footprint.
     *
     * Rooms had none. The walls stopped the character, but nothing stopped the
     * third-person camera rising through the roof: at the camera's top pitch and
     * full arm it left the building and looked down at the museum from outside.
     * A clerestory's glazed slot is glass, which a camera should not pass
     * through either, so the collider is one full slab regardless of how the
     * ceiling is drawn. Its underside is the room's ceiling plane, size.y.
     */
    colliders.push(this.physics.addStaticCuboid({
      size: { x: size.x, y: WALL_THICKNESS, z: size.z },
      position: { x: position.x, y: position.y + size.y + WALL_THICKNESS / 2, z: position.z },
    }));

    /**
     * The fit-out drawn on top of the shell, merged by finish: `reveals` (the
     * shadowGap black of the skirting recess, the ceiling's shadow gap and the
     * light slots' reveals), `slots` (the luminous strips) and `steel` (portals,
     * thresholds, skylight mullions). None has a collider: they sit inside the
     * wall's own collider or a few millimetres proud of a face.
     */
    const reveals = [];
    const slots = [];
    const steel = [];

    /**
     * Ceiling, left open where a clerestory admits daylight: one mesh either way,
     * in the shared plaster with no aoMap (AmbientOcclusion bakes no ceiling
     * field; the walls' own ramp darkens them under it). It casts: a gallery's
     * daylight comes through its skylight, not through the roof, so a closed
     * room is lit by its slots, spots and sky, and a clerestory room gets the
     * sun as a patch through the glass.
     */
    const ceilingParts = [];
    let glazing = null;
    const ceilingY = size.y + WALL_THICKNESS / 2;
    const slotRuns = [];
    if (lantern) {
      const { width: w, depth: d, rise } = lantern;
      const [bx, bz] = [(size.x - w) / 2, (size.z - d) / 2];
      for (const s of [-1, 1]) {
        ceilingParts.push(box(size.x, WALL_THICKNESS, bz, { x: 0, y: ceilingY, z: s * (d + bz) / 2 }, 'plan', frame));
        ceilingParts.push(box(bx, WALL_THICKNESS, d, { x: s * (w + bx) / 2, y: ceilingY, z: 0 }, 'plan', frame));
        const y = size.y + rise / 2;
        ceilingParts.push(box(w + 0.4, rise, 0.2, { x: 0, y, z: s * (d / 2 + 0.1) }, 'height', frame));
        ceilingParts.push(box(0.2, rise, d, { x: s * (w / 2 + 0.1), y, z: 0 }, 'height', frame));
        slotRuns.push(s * (d + bz) / 2);
      }
      glazing = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, d), this.materials.get('glass'));
      glazing.position.y = size.y + rise;
      // Not `roomGlazing`: nothing hangs a track from this one (Dressing.js).
      glazing.name = 'lanternGlass';
      const bays = Math.round(w / SKYLIGHT.bay);
      for (let i = 0; i <= bays; i += 1) {
        steel.push(box(SKYLIGHT.mullion, SKYLIGHT.depth, d, { x: -w / 2 + (i * w) / bays, y: size.y + rise - 0.07, z: 0 }, 'plan', frame));
      }
    } else if (!clerestory) {
      ceilingParts.push(box(size.x, WALL_THICKNESS, size.z, { x: 0, y: ceilingY, z: 0 }, 'plan', frame));
      slotRuns.push(-size.z * 0.2, size.z * 0.2);
    } else {
      // Two ceiling bands with a glazed slot between them.
      const band = size.z * 0.32;
      const well = size.z - band * 2;
      for (const sign of [-1, 1]) {
        ceilingParts.push(box(
          size.x, WALL_THICKNESS, band,
          { x: 0, y: ceilingY, z: sign * (size.z / 2 - band / 2) }, 'plan', frame,
        ));
        slotRuns.push(sign * (size.z / 2 - band / 2));
      }
      // The glass at the top of the slab, so the slot is a well with its frame below.
      glazing = new THREE.Mesh(
        new THREE.BoxGeometry(size.x, 0.02, well),
        this.materials.get('glass'),
      );
      glazing.position.set(0, size.y + SKYLIGHT.glassLift, 0);
      glazing.name = 'roomGlazing';
      // Mullions across the well, a frame along both its edges and one down the middle.
      const { mullion: m, depth: d } = SKYLIGHT;
      const y = size.y + d / 2;
      const bays = Math.max(2, Math.round(size.x / SKYLIGHT.bay));
      for (let i = 1; i < bays; i += 1) {
        steel.push(box(m, d, well, { x: -size.x / 2 + (i * size.x) / bays, y, z: 0 }, 'plan', frame));
      }
      for (const z of [-well / 2 + m, 0, well / 2 - m]) {
        steel.push(box(size.x, d, z === 0 ? m : m * 2, { x: 0, y, z }, 'plan', frame));
      }
    }
    if (size.x >= LIGHT_SLOT.minRoom && size.z >= LIGHT_SLOT.minRoom) {
      const length = size.x - 2 * LIGHT_SLOT.endMargin;
      for (const z of slotRuns) {
        reveals.push(box(length + 0.05, 0.004, LIGHT_SLOT.rim, { x: 0, y: size.y - 0.002, z }, 'plan', frame));
        slots.push(box(length, 0.006, LIGHT_SLOT.width, { x: 0, y: size.y - 0.003, z }, 'plan', frame));
      }
    }
    const ceiling = new THREE.Mesh(merged(ceilingParts), this._withBounce(wallMaterial, wallMaterial, { size, position, paint }));
    ceiling.name = 'roomCeiling';
    ceiling.castShadow = true;
    group.add(ceiling);
    if (glazing) group.add(glazing);

    /**
     * A box in a wall's own terms: `a` along it (from the wall's start), `y` up,
     * `c` across it from its centreline (positive into the room is not implied:
     * both faces are built symmetrically), sizes `la`, `h`, `lc` likewise.
     */
    const wallBox = (along, across, { a, y, c = 0 }, { la, h, lc }, mode = 'height') => (along === 'x'
      ? box(la, h, lc, { x: a, y, z: across + c }, mode, frame)
      : box(lc, h, la, { x: across + c, y, z: a }, mode, frame));

    // Walls: every segment, lintels included, collected into one geometry.
    const wallParts = [];
    const painted = {};
    for (const [wallName, descriptor] of Object.entries(WALLS)) {
      const along = descriptor.along;
      const length = along === 'x' ? size.x : size.z;
      const wallOpenings = openings.filter((o) => o.wall === wallName);
      const segments = wallSegments({ length, height: size.y, openings: wallOpenings });
      const across = (along === 'x' ? size.z : size.x) / 2 * descriptor.sign;

      for (const seg of segments) {
        const centreAlong = seg.start + seg.length / 2 - length / 2;

        const dims = along === 'x'
          ? { x: seg.length, y: seg.height, z: WALL_THICKNESS }
          : { x: WALL_THICKNESS, y: seg.height, z: seg.length };
        const local = along === 'x'
          ? { x: centreAlong, y: seg.yOffset + seg.height / 2, z: across }
          : { x: across, y: seg.yOffset + seg.height / 2, z: centreAlong };

        // Drawn shorter than its collider where it meets the floor (the
        // skirting) and the ceiling (the shadow gap); each gap is a black box
        // set in from both faces.
        const onFloor = seg.yOffset <= 1e-6;
        const toCeiling = seg.yOffset + seg.height >= size.y - 1e-6;
        const bottom = seg.yOffset + (onFloor ? SKIRTING.height : 0);
        const top = seg.yOffset + seg.height - (toCeiling ? CEILING_GAP.height : 0);
        wallParts.push(wallBox(along, across, { a: centreAlong, y: (bottom + top) / 2 }, { la: seg.length, h: top - bottom, lc: WALL_THICKNESS }));
        if (paint?.[wallName] !== undefined) {
          // A skin on the inner face: the next room draws its own wall in this same plane.
          (painted[wallName] ??= []).push(wallBox(along, across,
            { a: centreAlong, y: (bottom + top) / 2, c: -descriptor.sign * (WALL_THICKNESS / 2) },
            { la: seg.length, h: top - bottom, lc: 0.012 }));
        }
        if (onFloor) {
          reveals.push(wallBox(along, across, { a: centreAlong, y: SKIRTING.height / 2 },
            { la: seg.length, h: SKIRTING.height, lc: WALL_THICKNESS - 2 * SKIRTING.recess }));
        }
        if (toCeiling) {
          reveals.push(wallBox(along, across, { a: centreAlong, y: size.y - CEILING_GAP.height / 2 },
            { la: seg.length, h: CEILING_GAP.height, lc: WALL_THICKNESS - 2 * CEILING_GAP.recess }));
        }

        colliders.push(this.physics.addStaticCuboid({
          size: dims,
          position: {
            x: position.x + local.x,
            y: position.y + local.y,
            z: position.z + local.z,
          },
        }));
      }

      // A portal in every opening that is a doorway or a niche, not in a wall
      // that is all opening (the Graphics threshold).
      for (const o of wallOpenings) {
        const start = Math.max(0, o.offset);
        const end = Math.min(length, o.offset + o.width);
        const h = Math.min(size.y, o.height);
        if (!(end - start > 0.5) || h >= size.y - 1e-6) continue;
        const a0 = start - length / 2;
        const a1 = end - length / 2;
        const { lining: L, flange: F, proud: P } = PORTAL;
        const deep = WALL_THICKNESS + 2 * P;
        for (const [a, sign] of [[a0, 1], [a1, -1]]) {
          steel.push(wallBox(along, across, { a: a + (sign * L) / 2, y: h / 2 }, { la: L, h, lc: deep }));
        }
        steel.push(wallBox(along, across, { a: (a0 + a1) / 2, y: h - L / 2 }, { la: a1 - a0 - 2 * L, h: L, lc: deep }));
        for (const face of [-1, 1]) {
          const c = face * (WALL_THICKNESS / 2 + P / 2);
          for (const [a, sign] of [[a0, -1], [a1, 1]]) {
            steel.push(wallBox(along, across, { a: a + (sign * (F - L)) / 2, y: (h + F) / 2, c },
              { la: F + L, h: h + F, lc: P }));
          }
          steel.push(wallBox(along, across, { a: (a0 + a1) / 2, y: h + F / 2, c }, { la: a1 - a0 - 2 * L, h: F, lc: P }));
        }
        if (!o.niche) {
          steel.push(wallBox(along, across, { a: (a0 + a1) / 2, y: PORTAL.threshold / 2 },
            { la: a1 - a0 - 2 * L, h: PORTAL.threshold, lc: deep }, 'plan'));
        }
      }
    }

    /**
     * The walls, one mesh, casting and receiving. Their aoMap is this room's own
     * height ramp (darker at the base and under the ceiling, wallOcclusionColumn
     * for size.y): every vertical face's v is its height above the floor, and a
     * segment's top and a lintel's underside take v = y too ('height' mode), so
     * the one 1 px column needs only `repeat (1, 1 / size.y)`.
     */
    if (wallParts.length > 0) {
      const walls = new THREE.Mesh(
        merged(wallParts),
        this._withOcclusion(
          wallMaterial,
          occlusionTexture(() => wallOcclusionColumn({ height: size.y }), { repeat: [1, 1 / size.y] }),
        ),
      );
      walls.name = 'roomWalls';
      walls.castShadow = true;
      walls.receiveShadow = true;
      group.add(walls);
    }

    for (const [wallName, parts] of Object.entries(painted)) {
      const material = wallMaterial.clone();
      material.color.set(paint[wallName]);
      material.aoMap = occlusionTexture(() => wallOcclusionColumn({ height: size.y }), { repeat: [1, 1 / size.y] });
      const skin = new THREE.Mesh(merged(parts), this.materials.adopt?.(material, material.aoMap) ?? material);
      skin.name = 'roomPaint';
      skin.receiveShadow = true;
      group.add(skin);
    }

    const fitOut = (parts, material, name, { cast = false, slotIndices = 0 } = {}) => {
      if (parts.length === 0) return;
      const mesh = new THREE.Mesh(merged(parts), this.materials.get(material));
      mesh.name = name;
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      mesh.userData.slotIndices = slotIndices;
      group.add(mesh);
    };
    // The light slots' reveals were pushed first, so they are the first indices: with
    // the roof off, Arrival draws from after them rather than leave them hanging.
    fitOut(reveals, 'shadowGap', 'roomReveals', { slotIndices: slots.length * 36 });
    fitOut(slots, 'lightSlot', 'roomLightSlots');
    fitOut(steel, 'blackSteel', 'roomSteel', { cast: true });

    return { group, colliders };
  }

  /**
   * A recessed niche that houses one exhibit, darker than the hall.
   *
   * `position` is the centre of the niche's depth span at floor level, and the
   * niche opens toward its local +z; `rotationY` turns the whole thing, mouth
   * included. Callers place `position` so the mouth (local z = +depth/2) lands
   * on the room's wall plane.
   *
   * `shellMaterial` defaults to 'concrete' (every existing alcove's own
   * shell, unchanged) but can be overridden — a shallow alcove reads much
   * less recessed than a deep one under this museum's lighting (measured
   * live: a 1.6 m-deep alcove's own back wall came out only ~5% darker than
   * the adjacent flat wall, versus the ~25% floor this project holds
   * alcoves to), and a darker shell is the direct, controllable fix rather
   * than fighting the light rig or growing the recess deeper than the room
   * has floor space for.
   *
   * `floor` ('concrete' or 'oak') is the niche's own floor; see below for why it
   * has one. A `floorUvScale` is ignored: it scaled the floor box's 0..1 face UVs
   * by the niche's share of the room floor so the oak planks kept the room's
   * width, and world-metre UVs now give that by construction (the niche samples
   * the room floor's own field, so the planks run straight across the mouth).
   */
  alcove({
    width = 4, height = 3.2, depth = 2.2, position, rotationY = 0, shellMaterial = 'concrete',
    floor = 'concrete',
  }) {
    const group = new THREE.Group();
    group.name = 'alcove';
    group.position.set(position.x, position.y, position.z);
    group.rotation.y = rotationY;

    /**
     * Every collider goes through this one local-to-world transform: the same
     * rotation the group gets, about the same origin.
     *
     * Before, each collider computed its own world position, and the back wall's
     * forgot the rotation: `position.z - depth / 2` regardless of `rotationY`.
     * In the five south alcoves (rotationY = pi: 2048, Connect Four, Structure
     * Race, Graphics 2D, Layout Solver) that put the back wall's collider across
     * the **mouth**, an invisible wall a visitor walked into at the room's own
     * wall line (a ray from the room hit z -9.125 in Algorithms, not the drawn
     * back wall at -7.525), while the drawn back wall had no collider at all.
     * The side walls only escaped because +/- width/2 is symmetric under a half
     * turn; at any other angle they would have been wrong too.
     */
    const q = new THREE.Quaternion().setFromAxisAngle(UP, rotationY);
    const origin = new THREE.Vector3(position.x, position.y, position.z);
    const at = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyQuaternion(q).add(origin);
    const solid = (size, l) => this.physics.addStaticCuboid({
      size, position: at(l.x, l.y, l.z), rotationY,
    });

    // UVs in the world's plan metres, turned with the niche (see `box`).
    const frame = { origin: { x: position.x, y: 0, z: position.z }, quaternion: q };

    /**
     * The shell: back, both sides and the soffit, one mesh that casts and
     * receives. The back used to receive only, and a mesh that casts nothing is
     * not in the shadow map at all: wherever the sun stood behind a niche, its
     * light passed through the back wall onto the niche's floor and exhibit. The
     * soffit used to cast only, so it took no shadow. Its aoMap is the one ramp
     * every alcove shares (alcoveOcclusionColumn: 0.85 overall, 0.6 at the
     * floor), on one clone per shell material.
     */
    const shellParts = [
      box(width, height, ALCOVE_SHELL, { x: 0, y: height / 2, z: -depth / 2 }, 'height', frame),
    ];
    solid({ x: width, y: height, z: ALCOVE_SHELL }, { x: 0, y: height / 2, z: -depth / 2 });

    for (const sign of [-1, 1]) {
      shellParts.push(box(ALCOVE_SHELL, height, depth, { x: sign * (width / 2), y: height / 2, z: 0 }, 'height', frame));
      solid({ x: ALCOVE_SHELL, y: height, z: depth }, { x: sign * (width / 2), y: height / 2, z: 0 });
    }

    shellParts.push(box(width, ALCOVE_SHELL, depth, { x: 0, y: height, z: 0 }, 'height', frame));
    // The soffit's collider is for the camera, not the visitor (nobody reaches
    // it). The camera's sphere cast can only stop at what has a collider, and
    // without this one a camera following a visitor into a niche could rise
    // through its ceiling and out of the building.
    solid({ x: width, y: ALCOVE_SHELL, z: depth }, { x: 0, y: height, z: 0 });

    const shell = new THREE.Mesh(merged(shellParts), this._alcoveShellMaterial(shellMaterial));
    shell.name = 'alcoveShell';
    shell.castShadow = true;
    shell.receiveShadow = true;
    group.add(shell);

    /**
     * The niche's floor, which none of the 13 alcoves had.
     *
     * An alcove is bolted onto the outside of a room, so the room's own floor
     * stops at the wall line, the mouth. Behind it there was nothing, visible
     * or solid: the exhibits stood on the void, and a visitor who stepped into
     * a niche fell out of the museum.
     *
     * Sized to end exactly at the mouth and to reach the outer faces of the
     * back and side walls: `width + 0.25` across, `depth + 0.125` deep, centred
     * 0.0625 behind the depth centre. Ending exactly at the mouth means it
     * abuts the room's floor (which ends at the same wall line) instead of
     * overlapping it, so there is no coplanar overlap to z-fight. Both tops are
     * the floor plane, and a seam between two abutting floor colliders is clean
     * for the controller (tests/integration/autostep.test.js).
     *
     * It wears the room floors' materials (`oakFloor` or `concreteFloor`) on the
     * same world-metre plan field, so oak planks and concrete mottling run on
     * across the mouth at the room's own scale, and its own baked occlusion: the
     * niche as a room whose south wall is all opening, its shell 0.25 m thick, so
     * the darkening starts at each shell face, `inset` 0.125 from the centrelines
     * the field is laid out on. The parts of the box under the shell read the
     * clamped edge of that field, and nobody sees them.
     */
    const floorWidth = width + ALCOVE_SHELL;
    const floorDepth = depth + ALCOVE_SHELL / 2;
    const floorZ = -ALCOVE_SHELL / 4;
    const nicheSize = { x: width, z: depth };
    const floorMesh = new THREE.Mesh(
      box(floorWidth, WALL_THICKNESS, floorDepth, { x: 0, y: -WALL_THICKNESS / 2, z: floorZ }, 'plan', frame),
      this._withOcclusion(
        this.materials.get(floor === 'oak' ? 'oakFloor' : 'concreteFloor'),
        occlusionTexture(
          () => floorOcclusion({
            size: nicheSize,
            openings: [{ wall: 'south', offset: 0, width, height }],
            inset: ALCOVE_SHELL / 2,
          }),
          planFieldTransform({ size: nicheSize, origin: position, rotationY }),
        ),
      ),
    );
    floorMesh.name = 'alcoveFloor';
    floorMesh.receiveShadow = true;
    group.add(floorMesh);
    solid(
      { x: floorWidth, y: WALL_THICKNESS, z: floorDepth },
      { x: 0, y: -WALL_THICKNESS / 2, z: floorZ },
    );

    // The alcove's light slot, warm white like the hall's. It was amber, a glowing
    // orange bar that competed with the engage plate, the one thing amber is for.
    const reveal = new THREE.Mesh(
      new THREE.BoxGeometry(width - 0.5, 0.04, 0.04),
      this.materials.get('lightSlot'),
    );
    reveal.position.set(0, height - 0.2, -depth / 2 + 0.2);
    reveal.name = 'alcoveReveal';
    group.add(reveal);

    return group;
  }

  /**
   * A ramp to the mezzanine: a solid wedge whose top runs from `from` (on the
   * floor) to `to` (the deck's edge), with a flat base at `from.y` and a
   * vertical back face under `to`.
   *
   * It used to be a 0.25 m slab centred on the line from `from` to `to` and
   * tilted to it, with a trimesh collider of the same box. Two defects came with
   * that shape, both measured with real Rapier:
   *  - **A lip at the foot.** The slab's top sat 0.13 m above the line it was
   *    centred on, so the walking surface began 12 cm up, buried edge and all;
   *    the controller autostepped onto it, a visible pop on every ascent. (The
   *    top was ended short of the deck to hide the same lip there.)
   *  - **Open air under it.** A visitor under the deck could walk west beneath
   *    the slab until the capsule wedged against its underside, and the camera
   *    could follow.
   * The wedge's top face *is* the line, starting flush with the floor and
   * ending flush with the deck, and it is solid down to the floor. Its collider
   * is the convex hull of the same six vertices.
   *
   * Local frame: +z along the run, +x across it, y up, origin at `from`.
   */
  ramp({ from, to, width = 3.2 }) {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const run = Math.hypot(dx, dz);
    const rise = to.y - from.y;
    if (!(run > 0) || !(rise > 0)) {
      throw new Error(`RoomBuilder.ramp: needs a positive run and rise, got run ${run}, rise ${rise}`);
    }
    const w = width / 2;

    // A, B: front edge, on the floor.  C, D: back edge of the base.
    // E, F: back edge of the top, at to.y.  Left (-x) first in each pair.
    const A = [-w, 0, 0];
    const B = [w, 0, 0];
    const C = [-w, 0, run];
    const D = [w, 0, run];
    const E = [-w, rise, run];
    const F = [w, rise, run];

    // Each triangle wound counter-clockwise seen from outside, so every normal
    // points out of the solid (checked by cross product, and the top's by test).
    const faces = [
      // Top, the walking surface: normal (0, run, -rise), up and toward the approach.
      [A, F, B], [A, E, F],
      // Base: normal -y.
      [A, B, D], [A, D, C],
      // Back, under the deck's edge: normal +z.
      [C, D, F], [C, F, E],
      // Sides: -x, then +x.
      [A, C, E],
      [B, F, D],
    ];
    const positions = [];
    for (const tri of faces) for (const p of tri) positions.push(...p);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals(); // non-indexed, so each face keeps its own flat normal

    /**
     * World-metre UVs, 'plan', like the floors it joins: the walking surface
     * samples the hall floor's own concreteFloor field, so the mottling runs on
     * across the foot of the ramp. The old UVs ran v up the slope from 0 at the
     * foot, half a unit per metre, so the texture restarted at the join and
     * tiled at a scale of its own. The price of a plan projection is a stretch
     * along the incline of 1 / cos(19.44 deg) = 1.06 on the mezzanine ramp, of a
     * field whose albedo only varies between 0.94 and 1. The sides and back
     * project as walls do, on the world axis they face.
     */
    const yaw = Math.atan2(dx, dz);
    projectUVs(geometry, 'plan', {
      origin: { x: from.x, y: from.y, z: from.z },
      quaternion: new THREE.Quaternion().setFromAxisAngle(UP, yaw),
    });

    const mesh = new THREE.Mesh(geometry, this.materials.get('concreteFloor'));
    mesh.name = 'rampWedge';
    mesh.position.set(from.x, from.y, from.z);
    mesh.rotation.y = yaw;
    mesh.receiveShadow = true;
    mesh.castShadow = true;

    const group = new THREE.Group();
    group.name = 'ramp';
    group.add(mesh);

    mesh.updateWorldMatrix(true, false);
    const hull = new Float32Array(18);
    const v = new THREE.Vector3();
    [A, B, C, D, E, F].forEach((p, i) => {
      v.set(p[0], p[1], p[2]).applyMatrix4(mesh.matrixWorld);
      hull.set([v.x, v.y, v.z], i * 3);
    });
    this.physics.addStaticConvexHull(hull);
    return group;
  }
}
