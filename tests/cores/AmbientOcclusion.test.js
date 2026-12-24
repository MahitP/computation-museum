import { describe, it, expect } from 'vitest';
import {
  AO, smoothstep, floorOcclusionAt, floorOcclusion, wallOcclusionAt, wallOcclusionColumn,
  alcoveOcclusionAt, alcoveOcclusionColumn, toGreyRGBA,
} from '../../src/world/build/AmbientOcclusion.js';

// The Algorithms room's footprint, with a north door and a south door as built.
const ROOM = { x: 16, z: 14 };
const FACE = AO.WALL_INSET;   // the wall's inner face, measured from the footprint edge
const DOORS = [
  { wall: 'north', offset: 6.5, width: 3, height: 3.2 },
  { wall: 'south', offset: 6.5, width: 3, height: 3.2 },
];

const range = (data) => {
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) { min = Math.min(min, v); max = Math.max(max, v); }
  return { min, max };
};
const rowMean = (f, row) => {
  let s = 0;
  for (let c = 0; c < f.width; c += 1) s += f.data[row * f.width + c];
  return s / f.width;
};

describe('floorOcclusionAt', () => {
  it('leaves the middle of a room fully lit', () => {
    expect(floorOcclusionAt(0, 0, { size: ROOM })).toBe(1);
  });

  it('darkens to about 0.63 five centimetres from a solid wall', () => {
    // 1 - 0.38 * (1 - smoothstep(0, 0.6, 0.05)) = 0.6275.
    const v = floorOcclusionAt(0, -ROOM.z / 2 + FACE + 0.05, { size: ROOM });
    expect(v).toBeCloseTo(0.63, 2);
  });

  it('is fully dark at the wall face and fades out by WALL_RADIUS', () => {
    expect(floorOcclusionAt(0, -ROOM.z / 2 + FACE, { size: ROOM })).toBeCloseTo(1 - AO.WALL_STRENGTH, 12);
    expect(floorOcclusionAt(0, -ROOM.z / 2 + FACE + AO.WALL_RADIUS, { size: ROOM })).toBe(1);
  });

  it('makes a corner darker than the middle of an edge', () => {
    const corner = floorOcclusionAt(-ROOM.x / 2 + FACE, -ROOM.z / 2 + FACE, { size: ROOM });
    const edge = floorOcclusionAt(0, -ROOM.z / 2 + FACE, { size: ROOM });
    expect(corner).toBeLessThan(edge);
    expect(corner).toBeCloseTo((1 - AO.WALL_STRENGTH) ** 2, 12);
  });

  it('does not darken the floor inside a door span', () => {
    // The door on the south wall spans 6.5..9.5 m from the west end, so x = 0 is
    // its middle. Nothing stands there to occlude.
    const v = floorOcclusionAt(0, ROOM.z / 2 - FACE, { size: ROOM, openings: DOORS });
    expect(v).toBeGreaterThanOrEqual(0.95);
  });

  it('ramps back to full darkness at the jamb', () => {
    const at = (alongFromWest) => floorOcclusionAt(-ROOM.x / 2 + alongFromWest, ROOM.z / 2 - FACE, {
      size: ROOM, openings: DOORS,
    });
    expect(at(6.0)).toBeCloseTo(1 - AO.WALL_STRENGTH, 12);   // solid wall beside the door
    expect(at(6.5 + AO.JAMB_SOFT / 2)).toBeGreaterThan(at(6.0));
    expect(at(6.5 + AO.JAMB_SOFT)).toBe(1);
  });

  it('puts the darkest band at the face of whatever wall thickness it is told', () => {
    // RoomBuilder centres a 0.35 m wall on the footprint edge, so its face is
    // 0.175 m in; an alcove's 0.25 m shell stands 0.125 m in.
    expect(AO.WALL_INSET).toBe(0.35 / 2);
    const alcove = { size: { x: 4, z: 2.2 }, inset: 0.125 };
    expect(floorOcclusionAt(0, -1.1 + 0.125, alcove)).toBeCloseTo(1 - AO.WALL_STRENGTH, 12);
    expect(floorOcclusionAt(0, -1.1 + 0.125 + 0.05, alcove)).toBeCloseTo(0.63, 2);
  });

  it('measures east and west openings from the north end, like wallSegments', () => {
    const openings = [{ wall: 'east', offset: 1, width: 2, height: 3 }];
    const x = ROOM.x / 2 - FACE;
    expect(floorOcclusionAt(x, -ROOM.z / 2 + 2, { size: ROOM, openings })).toBe(1);
    expect(floorOcclusionAt(x, ROOM.z / 2 - 2, { size: ROOM, openings })).toBeCloseTo(1 - AO.WALL_STRENGTH, 12);
  });
});

describe('floorOcclusion', () => {
  it('samples at 10 px per metre, so a 16 m room is 160 px wide', () => {
    const f = floorOcclusion({ size: ROOM, openings: DOORS });
    expect([f.width, f.height]).toEqual([160, 140]);
    expect(f.data).toHaveLength(160 * 140);
  });

  it('caps the resolution for a large room', () => {
    const f = floorOcclusion({ size: { x: 40, z: 30 } });
    expect(f.width).toBe(AO.MAX_PX);
    expect(f.height).toBe(AO.MAX_PX);
  });

  it('puts the north edge in row 0, so a south door brightens the last row', () => {
    const f = floorOcclusion({
      size: ROOM, openings: [{ wall: 'south', offset: 2, width: 12, height: 3 }],
    });
    expect(rowMean(f, f.height - 1)).toBeGreaterThan(rowMean(f, 0));
  });

  it('puts the west edge in column 0', () => {
    const f = floorOcclusion({
      size: ROOM, openings: [{ wall: 'west', offset: 2, width: 10, height: 3 }],
    });
    const mid = Math.floor(f.height / 2) * f.width;
    expect(f.data[mid]).toBeGreaterThan(f.data[mid + f.width - 1]);
  });

  it('agrees with the point query at pixel centres', () => {
    const f = floorOcclusion({ size: ROOM, openings: DOORS });
    for (const [row, col] of [[0, 0], [3, 80], [70, 159], [139, 75]]) {
      const x = ((col + 0.5) / f.width - 0.5) * ROOM.x;
      const z = ((row + 0.5) / f.height - 0.5) * ROOM.z;
      expect(f.data[row * f.width + col]).toBeCloseTo(floorOcclusionAt(x, z, { size: ROOM, openings: DOORS }), 6);
    }
  });

  it('keeps every value in [0.38, 1] and is deterministic', () => {
    const f = floorOcclusion({ size: ROOM, openings: DOORS });
    const { min, max } = range(f.data);
    expect(min).toBeGreaterThanOrEqual(0.38);
    expect(max).toBeLessThanOrEqual(1);
    expect(floorOcclusion({ size: ROOM, openings: DOORS }).data).toEqual(f.data);
  });
});

describe('wall occlusion', () => {
  it('is darker at the base than a metre up, where it is unoccluded', () => {
    expect(wallOcclusionAt(0, 6.2)).toBeLessThan(wallOcclusionAt(1, 6.2));
    expect(wallOcclusionAt(1, 6.2)).toBe(1);
    expect(wallOcclusionAt(0, 6.2)).toBeCloseTo(1 - AO.BASE, 12);
  });

  it('darkens under the ceiling too, less than at the base', () => {
    const top = wallOcclusionAt(6.2, 6.2);
    expect(top).toBeCloseTo(1 - AO.CEIL, 12);
    expect(top).toBeGreaterThan(wallOcclusionAt(0, 6.2));
  });

  it('stores the top of the wall at index 0', () => {
    const col = wallOcclusionColumn({ height: 6.2 });
    expect(col.width).toBe(1);
    expect(col.height).toBe(128);
    // Top pixel is under the ceiling (0.82-ish), bottom is at the base (0.68-ish).
    expect(col.data[0]).toBeGreaterThan(col.data[col.height - 1]);
    expect(col.data[0]).toBeCloseTo(wallOcclusionAt(6.2 * (1 - 0.5 / 128), 6.2), 6);
  });

  it('keeps every value in [0.38, 1]', () => {
    for (const height of [3.2, 6.2, 9]) {
      const { min, max } = range(wallOcclusionColumn({ height }).data);
      expect(min).toBeGreaterThanOrEqual(0.38);
      expect(max).toBeLessThanOrEqual(1);
    }
  });
});

describe('alcove occlusion', () => {
  it('darkens the whole shell and its floor further', () => {
    expect(alcoveOcclusionAt(0)).toBeCloseTo(AO.ALCOVE_BASE, 12);
    expect(alcoveOcclusionAt(AO.ALCOVE_BASE_H)).toBeCloseTo(AO.ALCOVE_SHELL, 12);
    expect(alcoveOcclusionAt(2)).toBeCloseTo(AO.ALCOVE_SHELL, 12);
  });

  it('runs top to bottom like the wall column and stays in range', () => {
    const col = alcoveOcclusionColumn();
    expect(col.height).toBe(64);
    expect(col.data[0]).toBeGreaterThan(col.data[63]);
    const { min, max } = range(col.data);
    expect(min).toBeGreaterThanOrEqual(0.38);
    expect(max).toBeLessThanOrEqual(1);
  });
});

describe('toGreyRGBA', () => {
  it('writes grey bytes into every colour channel, opaque', () => {
    const out = toGreyRGBA({ width: 2, height: 1, data: new Float32Array([1, 0.5]) });
    expect([...out]).toEqual([255, 255, 255, 255, 128, 128, 128, 255]);
  });

  it('clamps out-of-range values', () => {
    const out = toGreyRGBA({ width: 2, height: 1, data: new Float32Array([-1, 2]) });
    expect([out[0], out[4]]).toEqual([0, 255]);
  });
});

describe('smoothstep', () => {
  it('matches GLSL at the edges and the middle', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 2)).toBe(1);
  });
});
