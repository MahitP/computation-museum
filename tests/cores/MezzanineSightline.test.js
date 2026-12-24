import { describe, it, expect } from 'vitest';
import {
  DECK_Y, DECK_WEST_X, WEST_X, OPENING, AI_WING, EYE_HEIGHT, APERTURE_ABOVE_DECK,
  RAMP_SLOPE_DEGREES, ENFILADE_Z, farthestFloorVisible, apertureSpan, ROOM,
} from '../../src/world/wings/mezzanineGeometry.js';

/**
 * The mezzanine's argument is that you can see the wing below from its railing.
 * That is a geometric claim about a handful of numbers, so it is checkable
 * without a renderer — and worth checking, because the first justification
 * written for the deck's height was wrong in a way no screenshot would reveal.
 */
describe('the mezzanine sightline', () => {
  const eyeAtRailing = DECK_Y + EYE_HEIGHT;

  it('sees the floor of the wing below, across its full depth', () => {
    expect(farthestFloorVisible({ eyeY: eyeAtRailing })).toBeCloseTo(AI_WING.depth, 5);
  });

  it('sees it because the aperture is taller than the eye, not despite it', () => {
    // The mechanism matters: the view survives because the opening's head is
    // above eye height, so the whole downward fan passes through it.
    expect(OPENING.height).toBeGreaterThan(eyeAtRailing);
  });

  it('would still see the floor from a higher deck — the sightline is not what fixes the height', () => {
    // Recorded deliberately. The comment this replaces claimed a 4 m deck loses
    // the view; it does not, and a test that quietly agreed with the wrong reason
    // would preserve the error.
    expect(farthestFloorVisible({ eyeY: 4.0 + EYE_HEIGHT })).toBeCloseTo(AI_WING.depth, 5);
  });

  it('keeps the aperture reading as a window rather than a slot', () => {
    // This is what actually rules out a 4 m deck: only 1.0 m of opening would
    // rise above it, below eye height, so it would read as a gap at your feet.
    expect(APERTURE_ABOVE_DECK).toBeGreaterThanOrEqual(1.8);
    expect(APERTURE_ABOVE_DECK).toBeGreaterThan(EYE_HEIGHT);
  });

  it('pairs the deck height with a gradient a visitor does not notice', () => {
    // The run is fixed by the room, so deck height and ramp slope are one choice.
    expect(RAMP_SLOPE_DEGREES).toBeLessThan(20);
  });

  it('narrows the view as the aperture is shortened, monotonically', () => {
    // The opening's height is the thing that genuinely governs this, so the
    // property worth pinning is the direction of the relationship rather than a
    // guessed threshold. A first version asserted a doorway shows under 6 m of
    // floor; it shows 10.3 m, and the assertion was a guess rather than a
    // derivation.
    // Sampled below the point where the wing's own depth caps the result — above
    // it every aperture sees the whole floor and there is nothing to order.
    const depths = [2.5, 2.2, 1.8, 1.2].map(
      (openingTop) => farthestFloorVisible({ eyeY: eyeAtRailing, openingTop }),
    );
    for (const d of depths) expect(d).toBeLessThan(AI_WING.depth);
    for (let i = 1; i < depths.length; i += 1) {
      expect(depths[i], `openingTop step ${i}`).toBeLessThan(depths[i - 1]);
    }
    // The aperture as actually built clears the cap, and a 1.2 m slot leaves the
    // visitor seeing only the strip nearest the wall.
    expect(farthestFloorVisible({ eyeY: eyeAtRailing })).toBeCloseTo(AI_WING.depth, 5);
    expect(depths[3]).toBeLessThan(5);
  });

  it('needs the railing set back from the wall to see anything at all', () => {
    expect(DECK_WEST_X).toBeGreaterThan(WEST_X + 6);
  });

  it('centres the aperture on the axis both rooms share', () => {
    // Each room centres its opening on its own wall's midpoint. Those midpoints
    // coincide at this z, which is the only reason the two align without either
    // wing file naming the other.
    expect(ENFILADE_Z).toBe(ROOM.position.z);
    const span = apertureSpan();
    expect(span.min).toBeLessThan(ENFILADE_Z);
    expect(span.max).toBeGreaterThan(ENFILADE_Z);
    // Wide enough that the view is a window, not a keyhole a visitor has to hunt
    // for by shuffling sideways along the railing.
    expect(span.max - span.min).toBeGreaterThanOrEqual(4);
  });
});
