import { describe, it, expect } from 'vitest';
import { clearanceViolations, distanceToFootprint } from '../../src/exhibits/footprints.js';

/** A 2 m x 1 m plinth, 1 m tall, standing on the floor at the origin. */
const plinth = (over = {}) => ({
  name: 'plinth',
  prop: false,
  size: { x: 2, y: 1, z: 1 },
  position: { x: 0, y: 0.5, z: 0 },
  rotationY: 0,
  ...over,
});

/** The standing visitor: capsule radius plus margin, floor to head. */
const visitor = (x, z, y = 0) => ({ name: 'operate', x, y, z, r: 0.37, height: 1.56 });

describe('distanceToFootprint', () => {
  it('is zero anywhere inside the rectangle', () => {
    expect(distanceToFootprint(0, 0, plinth())).toBe(0);
    expect(distanceToFootprint(0.99, 0.49, plinth())).toBe(0);
  });

  it('is the distance to the nearest edge outside it', () => {
    expect(distanceToFootprint(1.5, 0, plinth())).toBeCloseTo(0.5, 12);
    expect(distanceToFootprint(0, -1.25, plinth())).toBeCloseTo(0.75, 12);
  });

  it('is the distance to the corner diagonally off it', () => {
    expect(distanceToFootprint(1.3, 0.9, plinth())).toBeCloseTo(Math.hypot(0.3, 0.4), 12);
  });

  it('turns with the box, by three.js\'s sign', () => {
    // Turned a quarter about +Y, the box's local +x (its 2 m length) points
    // along world -z: x = lx cos + lz sin = 0, z = -lx sin + lz cos = -lx.
    const turned = plinth({ rotationY: Math.PI / 2 });
    expect(distanceToFootprint(0, -0.9, turned)).toBe(0);
    expect(distanceToFootprint(0.9, 0, turned)).toBeCloseTo(0.4, 12);
    // Unturned, the same two points are the other way round.
    expect(distanceToFootprint(0, -0.9, plinth())).toBeCloseTo(0.4, 12);
    expect(distanceToFootprint(0.9, 0, plinth())).toBe(0);
  });

  it('measures from a box that is not at the origin', () => {
    const away = plinth({ position: { x: 10, y: 0.5, z: -4 } });
    expect(distanceToFootprint(10, -4, away)).toBe(0);
    expect(distanceToFootprint(12, -4, away)).toBeCloseTo(1, 12);
  });
});

describe('clearanceViolations', () => {
  it('is empty with nothing to check', () => {
    expect(clearanceViolations({})).toEqual([]);
    expect(clearanceViolations({ boxes: [plinth()], points: [] })).toEqual([]);
    expect(clearanceViolations({ boxes: [], points: [visitor(0, 0)] })).toEqual([]);
  });

  it('flags a visitor standing inside a footprint', () => {
    expect(clearanceViolations({ boxes: [plinth()], points: [visitor(0.2, 0.1)] }))
      .toEqual([{ point: 'operate', box: 'plinth', distance: 0 }]);
  });

  it('flags a visitor outside the box but within their radius of it', () => {
    // 0.3 m from the long face: the 0.32 m capsule would start inside it.
    const [v] = clearanceViolations({ boxes: [plinth()], points: [visitor(0, 0.8)] });
    expect(v.point).toBe('operate');
    expect(v.distance).toBeCloseTo(0.3, 12);
  });

  it('passes a visitor clear of every box', () => {
    expect(clearanceViolations({ boxes: [plinth()], points: [visitor(0, 0.9)] })).toEqual([]);
    expect(clearanceViolations({ boxes: [plinth()], points: [visitor(1.5, 0)] })).toEqual([]);
  });

  it('honours the box\'s rotation', () => {
    const turned = plinth({ rotationY: Math.PI / 2 });
    // 0.4 m past the unturned box's long face (clear of a 0.37 m radius),
    // inside the turned one; and the other way round a quarter turn away.
    expect(clearanceViolations({ boxes: [plinth()], points: [visitor(0, -0.9)] })).toHaveLength(0);
    expect(clearanceViolations({ boxes: [turned], points: [visitor(0, -0.9)] })).toHaveLength(1);
    expect(clearanceViolations({ boxes: [turned], points: [visitor(0.9, 0)] })).toHaveLength(0);
    expect(clearanceViolations({ boxes: [plinth()], points: [visitor(0.9, 0)] })).toHaveLength(1);
  });

  it('passes a point above the top of a box, however close in plan', () => {
    // The dock camera over a low table, its 0.2 m sphere clear of the top.
    const camera = { name: 'dock', x: 0, y: 1.05, z: 0, r: 0.2, height: 0.4 };
    expect(clearanceViolations({ boxes: [plinth()], points: [camera] })).toEqual([]);
    // Lowered until the sphere's bottom is under the top, it is flagged.
    const lower = { ...camera, y: 0.95 };
    expect(clearanceViolations({ boxes: [plinth()], points: [lower] })).toEqual([
      { point: 'dock', box: 'plinth', distance: 0 },
    ]);
  });

  it('passes a point wholly below the bottom of a box', () => {
    // A visitor on the hall floor under a deck exhibit's footprint (deck at 3 m).
    const onDeck = plinth({ position: { x: 0, y: 3.5, z: 0 } });
    expect(clearanceViolations({ boxes: [onDeck], points: [visitor(0, 0, 0)] })).toEqual([]);
    expect(clearanceViolations({ boxes: [onDeck], points: [visitor(0, 0, 3)] })).toHaveLength(1);
  });

  it('reports every offending pair', () => {
    const a = plinth({ name: 'a' });
    const b = plinth({ name: 'b', position: { x: 0.5, y: 0.5, z: 0 } });
    const found = clearanceViolations({
      boxes: [a, b],
      points: [visitor(0.2, 0), { name: 'dock', x: 0.3, y: 0.2, z: 0, r: 0.2, height: 0.4 }],
    });
    expect(found.map((v) => `${v.point}:${v.box}`)).toEqual(['operate:a', 'operate:b', 'dock:a', 'dock:b']);
  });
});
