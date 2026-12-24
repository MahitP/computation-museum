import { describe, it, expect } from 'vitest';
import {
  westWallPlaque, southWallPlaque, plateCorners, WALL_HALF_THICKNESS, PLAQUE_TOE_IN,
} from '../../src/world/wings/wallPlaques.js';
import { PLAQUE as foundations, SIGN as FOUNDATIONS_SIGN } from '../../src/world/wings/Foundations.js';
import { PLAQUE as algorithms } from '../../src/world/wings/Algorithms.js';
import { PLAQUE as dataStructures } from '../../src/world/wings/DataStructures.js';
import { PLAQUE as graphics } from '../../src/world/wings/Graphics.js';
import { PLAQUE as ai, ROOM as AI_ROOM } from '../../src/world/wings/ArtificialIntelligence.js';
import { PLAQUE as gallery } from '../../src/world/wings/Gallery.js';
import { PLAQUE as future } from '../../src/world/wings/FutureExperiments.js';

/**
 * The six wing plaques on their west walls (audit-7). The Gallery's and Future
 * Experiments' were about 40% inside the plaster, Algorithms' 17.5 cm, and the AI
 * wing's was behind its own wall altogether. Read from the PLAQUE each wing builds
 * with, through the same helper.
 */
const PLAQUES = { algorithms, dataStructures, graphics, ai, gallery, future };

describe('wing plaques on their west walls', () => {
  it('covers all six', () => {
    expect(Object.keys(PLAQUES)).toHaveLength(6);
    for (const [id, plaque] of Object.entries(PLAQUES)) {
      expect(plaque.at?.boundaryX, id).toEqual(expect.any(Number));
      expect(plaque.width, id).toBeGreaterThan(1);
    }
  });

  it('keeps all four plate corners at least 1 cm in front of the wall face', () => {
    for (const [id, plaque] of Object.entries(PLAQUES)) {
      const hung = westWallPlaque({ ...plaque.at, width: plaque.width });
      const face = plaque.at.boundaryX + WALL_HALF_THICKNESS;
      for (const corner of plateCorners({ ...hung, width: plaque.width })) {
        expect(corner.x - face, `${id} corner at x ${corner.x.toFixed(3)}`).toBeGreaterThanOrEqual(0.01);
      }
    }
  });

  it('hangs it close, not out in the room', () => {
    for (const [id, plaque] of Object.entries(PLAQUES)) {
      const hung = westWallPlaque({ ...plaque.at, width: plaque.width });
      const face = plaque.at.boundaryX + WALL_HALF_THICKNESS;
      const nearest = Math.min(...plateCorners({ ...hung, width: plaque.width }).map((c) => c.x));
      expect(nearest - face, id).toBeLessThan(0.05);
    }
  });

  it('faces into the room, turned towards the door', () => {
    for (const [id, plaque] of Object.entries(PLAQUES)) {
      const { rotationY } = westWallPlaque({ ...plaque.at, width: plaque.width });
      // The face normal, local +z, in world: (sin r, cos r).
      expect(Math.sin(rotationY), id).toBeGreaterThan(0.9);
      expect(rotationY, id).toBeCloseTo(Math.PI / 2 + PLAQUE_TOE_IN, 12);
    }
  });

  it('puts the AI plaque inside the AI wing, which it was not', () => {
    const hung = westWallPlaque({ ...ai.at, width: ai.width });
    expect(hung.x).toBeGreaterThan(AI_ROOM.position.x - AI_ROOM.size.x / 2 + WALL_HALF_THICKNESS);
  });

  it('would have caught the hand-placed plaques', () => {
    // Gallery as it was: centre 0.2 m from the boundary, same toe-in.
    const corners = plateCorners({
      x: gallery.at.boundaryX + 0.2, z: gallery.at.z, rotationY: Math.PI / 2 + PLAQUE_TOE_IN, width: gallery.width,
    });
    const face = gallery.at.boundaryX + WALL_HALF_THICKNESS;
    expect(Math.min(...corners.map((c) => c.x)) - face).toBeLessThan(-0.1);
  });
});

describe('the Foundations plaque on its south wall', () => {
  const hung = southWallPlaque({ ...foundations.at, width: foundations.width });
  const face = foundations.at.boundaryZ - WALL_HALF_THICKNESS;

  it('keeps all four plate corners at least 1 cm in front of the wall face', () => {
    for (const corner of plateCorners({ ...hung, width: foundations.width })) {
      expect(face - corner.z, `corner at z ${corner.z.toFixed(3)}`).toBeGreaterThanOrEqual(0.01);
    }
  });

  it('faces into the room, north, rather than into the wall as it did', () => {
    // Face normal (sin r, cos r): -z is into Foundations, which lies north of z -9.
    // The old yaw, 0.06 pi, had cos 0.98: south, into the wall.
    expect(Math.cos(hung.rotationY)).toBeLessThan(-0.9);
  });

  it('stays clear of the door beside it', () => {
    const { offset } = FOUNDATIONS_SIGN.entrance;
    const doorWest = FOUNDATIONS_SIGN.position.x - FOUNDATIONS_SIGN.size.x / 2 + offset;
    const east = Math.max(...plateCorners({ ...hung, width: foundations.width }).map((c) => c.x));
    expect(east).toBeLessThan(doorWest - 0.5);
  });
});
