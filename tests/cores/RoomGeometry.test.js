import { describe, it, expect } from 'vitest';
import { wallSegments } from '../../src/world/build/RoomBuilder.js';

const total = (segs) => segs.reduce((n, s) => n + s.length, 0);

describe('wallSegments', () => {
  it('returns one full-length segment when there are no openings', () => {
    const segs = wallSegments({ length: 10, height: 4, openings: [] });
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ start: 0, length: 10, height: 4, yOffset: 0 });
  });

  it('splits a wall around a centred doorway', () => {
    const segs = wallSegments({
      length: 10, height: 4, openings: [{ offset: 4, width: 2, height: 2.4 }],
    });
    const solid = segs.filter((s) => s.yOffset === 0 && s.height === 4);
    expect(solid).toHaveLength(2);
    expect(solid[0]).toMatchObject({ start: 0, length: 4 });
    expect(solid[1]).toMatchObject({ start: 6, length: 4 });
  });

  it('adds a lintel above a doorway that does not reach the ceiling', () => {
    const segs = wallSegments({
      length: 10, height: 4, openings: [{ offset: 4, width: 2, height: 2.4 }],
    });
    const lintel = segs.find((s) => s.yOffset > 0);
    expect(lintel).toMatchObject({ start: 4, length: 2, yOffset: 2.4 });
    expect(lintel.height).toBeCloseTo(1.6, 10);
  });

  it('omits the lintel when an opening reaches full height', () => {
    const segs = wallSegments({
      length: 10, height: 4, openings: [{ offset: 4, width: 2, height: 4 }],
    });
    expect(segs.every((s) => s.yOffset === 0)).toBe(true);
    expect(total(segs)).toBeCloseTo(8, 10);
  });

  it('handles an opening flush with the wall start', () => {
    const segs = wallSegments({
      length: 10, height: 4, openings: [{ offset: 0, width: 3, height: 4 }],
    });
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ start: 3, length: 7 });
  });

  it('handles an opening flush with the wall end', () => {
    const segs = wallSegments({
      length: 10, height: 4, openings: [{ offset: 7, width: 3, height: 4 }],
    });
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ start: 0, length: 7 });
  });

  it('returns no solid spans for an opening spanning the whole wall', () => {
    const segs = wallSegments({
      length: 10, height: 4, openings: [{ offset: 0, width: 10, height: 4 }],
    });
    expect(segs).toHaveLength(0);
  });

  it('handles multiple openings in ascending order', () => {
    const segs = wallSegments({
      length: 20,
      height: 4,
      openings: [
        { offset: 3, width: 2, height: 4 },
        { offset: 12, width: 3, height: 4 },
      ],
    });
    expect(segs.map((s) => [s.start, s.length]))
      .toEqual([[0, 3], [5, 7], [15, 5]]);
  });

  it('sorts openings given out of order', () => {
    const segs = wallSegments({
      length: 20,
      height: 4,
      openings: [
        { offset: 12, width: 3, height: 4 },
        { offset: 3, width: 2, height: 4 },
      ],
    });
    expect(segs.map((s) => s.start)).toEqual([0, 5, 15]);
  });

  it('merges overlapping openings rather than emitting a negative span', () => {
    const segs = wallSegments({
      length: 20,
      height: 4,
      openings: [
        { offset: 4, width: 5, height: 4 },
        { offset: 6, width: 5, height: 4 },
      ],
    });
    expect(segs.every((s) => s.length > 0)).toBe(true);
    expect(segs.map((s) => [s.start, s.length])).toEqual([[0, 4], [11, 9]]);
  });

  it('clips an opening that runs past the end of the wall', () => {
    const segs = wallSegments({
      length: 10, height: 4, openings: [{ offset: 8, width: 5, height: 4 }],
    });
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ start: 0, length: 8 });
  });

  it('ignores a zero-width or negative-width opening', () => {
    const segs = wallSegments({
      length: 10,
      height: 4,
      openings: [{ offset: 4, width: 0, height: 4 }, { offset: 5, width: -2, height: 4 }],
    });
    expect(segs).toHaveLength(1);
    expect(segs[0].length).toBe(10);
  });

  it('never emits a zero-length segment', () => {
    const segs = wallSegments({
      length: 10,
      height: 4,
      openings: [{ offset: 0, width: 4, height: 4 }, { offset: 4, width: 6, height: 4 }],
    });
    expect(segs.every((s) => s.length > 0)).toBe(true);
  });

  it('conserves wall length across solid spans and openings', () => {
    const openings = [{ offset: 2, width: 2, height: 4 }, { offset: 7, width: 1, height: 4 }];
    const segs = wallSegments({ length: 12, height: 4, openings });
    const openWidth = 3;
    expect(total(segs)).toBeCloseTo(12 - openWidth, 10);
  });
});
