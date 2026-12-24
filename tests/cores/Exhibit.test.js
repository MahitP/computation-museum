import { describe, it, expect } from 'vitest';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';

const at = (id, x, z, radius = 2) => ({ id, position: { x, y: 0, z }, radius });

describe('nearestExhibit', () => {
  it('returns null when there are no exhibits', () => {
    expect(nearestExhibit({ x: 0, y: 0, z: 0 }, [])).toBeNull();
  });

  it('returns null when every exhibit is out of range', () => {
    expect(nearestExhibit({ x: 0, y: 0, z: 0 }, [at('a', 50, 0)])).toBeNull();
  });

  it('returns an exhibit the visitor is standing on', () => {
    const result = nearestExhibit({ x: 0, y: 0, z: 0 }, [at('a', 0, 0)]);
    expect(result.exhibit.id).toBe('a');
    expect(result.distance).toBeCloseTo(0, 10);
  });

  it('returns an exhibit just inside its radius', () => {
    expect(nearestExhibit({ x: 1.9, y: 0, z: 0 }, [at('a', 0, 0, 2)]).exhibit.id).toBe('a');
  });

  it('excludes an exhibit just outside its radius', () => {
    expect(nearestExhibit({ x: 2.1, y: 0, z: 0 }, [at('a', 0, 0, 2)])).toBeNull();
  });

  it('respects each exhibit its own radius', () => {
    const exhibits = [at('small', 3, 0, 1), at('large', 5, 0, 6)];
    expect(nearestExhibit({ x: 0, y: 0, z: 0 }, exhibits).exhibit.id).toBe('large');
  });

  it('picks the closest of several in range', () => {
    const exhibits = [at('far', 1.8, 0), at('near', 0.4, 0)];
    expect(nearestExhibit({ x: 0, y: 0, z: 0 }, exhibits).exhibit.id).toBe('near');
  });

  it('does not let a mezzanine exhibit capture a visitor on the floor beneath it', () => {
    // The real numbers: the deck is 3.0 m up, and positions here are feet.
    // Before, the tolerance was 2.5 m against the capsule centre (0.79 m above
    // the feet), so 3.0 - 0.79 = 2.21 passed and the Music Box captured from below.
    const exhibits = [{ id: 'above', position: { x: 0, y: 3.0, z: 0 }, radius: 2 }];
    expect(nearestExhibit({ x: 0.5, y: 0, z: 0 }, exhibits)).toBeNull();
    expect(nearestExhibit({ x: 0.5, y: 3.0, z: 0 }, exhibits).exhibit.id).toBe('above');
  });

  it('captures from within 0.75 m of operatePosition, even outside the radius', () => {
    // operatePosition is where the visitor stands while docked, behind the dock
    // camera, which for some exhibits is outside their radius: after Escape, E
    // has to work from there.
    const exhibits = [{
      id: 'a', position: { x: 0, y: 0, z: 0 }, radius: 2, operatePosition: { x: 0, y: 0, z: 3 },
    }];
    expect(nearestExhibit({ x: 0, y: 0, z: 3 }, exhibits).exhibit.id).toBe('a');
    expect(nearestExhibit({ x: 0.7, y: 0, z: 3 }, exhibits).exhibit.id).toBe('a');
    expect(nearestExhibit({ x: 0.8, y: 0, z: 3 }, exhibits)).toBeNull();
    // Still gated by floor: the same spot a storey down is not a candidate.
    expect(nearestExhibit({ x: 0, y: -3, z: 3 }, exhibits)).toBeNull();
  });

  it('ranks an operate-captured exhibit by its distance like any other', () => {
    const exhibits = [
      { id: 'captured', position: { x: 0, y: 0, z: 0 }, radius: 2, operatePosition: { x: 0, y: 0, z: 3 } },
      { id: 'closer', position: { x: 0, y: 0, z: 4.5 }, radius: 2 },
    ];
    expect(nearestExhibit({ x: 0, y: 0, z: 3 }, exhibits).exhibit.id).toBe('closer');
  });

  it('measures distance on the horizontal plane for same-floor exhibits', () => {
    const exhibits = [{ id: 'a', position: { x: 0, y: 0.4, z: 0 }, radius: 2 }];
    const result = nearestExhibit({ x: 1, y: 0, z: 0 }, exhibits);
    expect(result.distance).toBeCloseTo(1, 6);
  });

  it('is deterministic for an exact tie, returning the first', () => {
    const exhibits = [at('first', 1, 0), at('second', -1, 0)];
    expect(nearestExhibit({ x: 0, y: 0, z: 0 }, exhibits).exhibit.id).toBe('first');
  });
});
