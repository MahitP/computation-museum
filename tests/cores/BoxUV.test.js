import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { projectBoxUVs } from '../../src/world/build/BoxUV.js';

/** A translated BoxGeometry's positions/normals and the UVs projected from them. */
function box(w, h, d, local = { x: 0, y: 0, z: 0 }, options = {}) {
  const g = new THREE.BoxGeometry(w, h, d).translate(local.x, local.y, local.z);
  const pos = g.attributes.position;
  const nrm = g.attributes.normal;
  const uv = projectBoxUVs(pos, nrm, options);
  return { g, pos, nrm, uv };
}

/** Indices of the vertices whose normal is `axis` with `sign`. */
function faceVertices(nrm, axis, sign) {
  const k = { x: 0, y: 1, z: 2 }[axis];
  const out = [];
  for (let i = 0; i < nrm.count; i += 1) if (Math.sign(nrm.array[i * 3 + k]) === sign) out.push(i);
  return out;
}

const span = (values) => [Math.min(...values), Math.max(...values)];

describe('projectBoxUVs', () => {
  it('maps the top of a floor slab in plan, in metres, with v = +7 at the north edge', () => {
    // The Foundations floor: 18 x 14 m, 0.35 m thick, centred on the room.
    const { pos, nrm, uv } = box(18, 0.35, 14);
    const top = faceVertices(nrm, 'y', 1);
    expect(top).toHaveLength(4);
    expect(span(top.map((i) => uv[i * 2]))).toEqual([-9, 9]);
    expect(span(top.map((i) => uv[i * 2 + 1]))).toEqual([-7, 7]);
    for (const i of top) {
      if (pos.getZ(i) === -7) expect(uv[i * 2 + 1]).toBe(7);
      // u is plain x: the texture runs west to east like the plan.
      expect(uv[i * 2]).toBe(pos.getX(i));
    }
  });

  it('gives every vertical face v = y, so one height ramp fits every wall', () => {
    const { pos, nrm, uv } = box(16, 6.2, 0.35, { x: 0, y: 3.1, z: 7 }, { horizontal: 'height' });
    for (const [axis, sign] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
      for (const i of faceVertices(nrm, axis, sign)) expect(uv[i * 2 + 1]).toBeCloseTo(pos.getY(i), 6);
    }
  });

  it('runs u along the wall: x on north/south faces, z on east/west faces', () => {
    const { pos, nrm, uv } = box(2, 3, 4, { x: 1, y: 1.5, z: -2 });
    for (const i of faceVertices(nrm, 'z', 1)) expect(uv[i * 2]).toBeCloseTo(pos.getX(i), 6);
    for (const i of faceVertices(nrm, 'x', 1)) expect(uv[i * 2]).toBeCloseTo(pos.getZ(i), 6);
  });

  it("carries a wall's height ramp over its top edge in 'height' mode", () => {
    const { pos, nrm, uv } = box(4, 6.2, 0.35, { x: 0, y: 3.1, z: 0 }, { horizontal: 'height' });
    for (const i of faceVertices(nrm, 'y', 1)) {
      expect(uv[i * 2 + 1]).toBeCloseTo(6.2, 6);
      expect(uv[i * 2]).toBeCloseTo(pos.getX(i) + pos.getZ(i), 6);
    }
  });

  it('makes two abutting wall segments agree on u at their shared edge', () => {
    // A south wall split by a door: a 6.5 m segment, then a lintel over the 3 m
    // door, both centred as RoomBuilder centres them. Where they touch (x = -1.5)
    // the texture must continue, not restart.
    const left = box(6.5, 6.2, 0.35, { x: -4.75, y: 3.1, z: 7 }, { horizontal: 'height' });
    const lintel = box(3, 3, 0.35, { x: 0, y: 4.7, z: 7 }, { horizontal: 'height' });
    const uAt = ({ pos, nrm, uv }, x) => faceVertices(nrm, 'z', -1)
      .filter((i) => Math.abs(pos.getX(i) - x) < 1e-6)
      .map((i) => uv[i * 2]);
    const a = uAt(left, -1.5);
    const b = uAt(lintel, -1.5);
    expect(a.length).toBeGreaterThan(0);
    expect(b.length).toBeGreaterThan(0);
    for (const u of [...a, ...b]) expect(u).toBeCloseTo(-1.5, 6);
  });

  it('adds the offset before projecting, so neighbouring rooms share one field', () => {
    const local = box(2, 0.35, 2);
    const placed = box(2, 0.35, 2, { x: 0, y: 0, z: 0 }, { offset: { x: 10, y: 3, z: -16 } });
    for (const i of faceVertices(local.nrm, 'y', 1)) {
      expect(placed.uv[i * 2]).toBeCloseTo(local.uv[i * 2] + 10, 6);
      expect(placed.uv[i * 2 + 1]).toBeCloseTo(local.uv[i * 2 + 1] + 16, 6);
    }
  });

  it('accepts flat arrays as well as BufferAttributes and returns two floats per vertex', () => {
    const { g, uv } = box(1, 1, 1);
    const flat = projectBoxUVs(Array.from(g.attributes.position.array), Array.from(g.attributes.normal.array));
    expect(flat).toBeInstanceOf(Float32Array);
    expect(flat).toHaveLength(g.attributes.position.count * 2);
    expect(flat).toEqual(uv);
  });

  it('rejects mismatched input and unknown modes', () => {
    expect(() => projectBoxUVs([0, 0, 0], [0, 1])).toThrow(/pair/);
    expect(() => projectBoxUVs([0, 0, 0], [0, 1, 0], { horizontal: 'side' })).toThrow(/unknown/);
    expect(() => projectBoxUVs(null, [0, 1, 0])).toThrow(/required/);
  });
});
