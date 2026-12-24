import { describe, it, expect } from 'vitest';
import {
  dockDistanceForAspect, aspectFloor, bodyCapPxAt, isViewportTooNarrow, isViewportTooSmall,
  MIN_VIEWPORT_WIDTH, MIN_VIEWPORT_HEIGHT, MIN_BODY_CAP_PX, DEFAULT_FRAME_WIDTH, MAX_DOCK_DISTANCE,
  REFERENCE,
} from '../../src/core/DockFraming.js';

const BASE = 2.45;

describe('dockDistanceForAspect', () => {
  it('leaves the authored distance alone when the apparatus already fits', () => {
    // 1.6 is the aspect every exhibit's framing was authored and measured at.
    expect(dockDistanceForAspect({ baseDistance: BASE, aspect: 1.6 })).toBe(BASE);
    expect(dockDistanceForAspect({ baseDistance: BASE, aspect: 2.2 })).toBe(BASE);
  });

  it('pulls back as the viewport narrows, monotonically', () => {
    const at = (aspect) => dockDistanceForAspect({ baseDistance: BASE, aspect });
    const wide = at(1.6);
    const square = at(1.0);
    const tall = at(0.75);
    const veryTall = at(0.46);
    expect(square).toBeGreaterThan(wide);
    expect(tall).toBeGreaterThan(square);
    expect(veryTall).toBeGreaterThan(tall);
  });

  it('pulls back exactly far enough to fit the width, not further', () => {
    // Geometry, checked independently of the implementation: at the returned
    // distance the apparatus should exactly span the horizontal field.
    const aspect = 0.8;
    const d = dockDistanceForAspect({ baseDistance: BASE, aspect, frameWidth: 3.9 });
    const tanHalfV = Math.tan((58 / 2) * Math.PI / 180);
    const halfWidthCovered = d * tanHalfV * aspect;
    expect(halfWidthCovered).toBeCloseTo(3.9 / 2, 6);
  });

  it('respects a narrower apparatus by pulling back less', () => {
    const wideConsole = dockDistanceForAspect({ baseDistance: BASE, aspect: 0.8, frameWidth: 3.9 });
    const narrowConsole = dockDistanceForAspect({ baseDistance: BASE, aspect: 0.8, frameWidth: 2.6 });
    expect(narrowConsole).toBeLessThan(wideConsole);
  });

  it('never pulls back past its ceiling', () => {
    expect(dockDistanceForAspect({ baseDistance: BASE, aspect: 0.05 }))
      .toBe(MAX_DOCK_DISTANCE);
  });

  it('returns the authored distance for a nonsense aspect rather than NaN', () => {
    for (const aspect of [0, -1, NaN, Infinity, undefined]) {
      expect(dockDistanceForAspect({ baseDistance: BASE, aspect }), `${aspect}`).toBe(BASE);
    }
  });

  it('defaults to the widest console, so an undeclared width is framed safely', () => {
    expect(dockDistanceForAspect({ baseDistance: BASE, aspect: 0.8 }))
      .toBe(dockDistanceForAspect({ baseDistance: BASE, aspect: 0.8, frameWidth: DEFAULT_FRAME_WIDTH }));
    expect(DEFAULT_FRAME_WIDTH).toBeGreaterThanOrEqual(3.9);
  });
});

describe('aspectFloor', () => {
  it('is the aspect at which the authored distance stops being enough', () => {
    const floor = aspectFloor({ baseDistance: BASE });
    expect(floor).toBeCloseTo(1.436, 2);
    // Just above it needs no pull-back; just below it does.
    expect(dockDistanceForAspect({ baseDistance: BASE, aspect: floor + 0.01 })).toBe(BASE);
    expect(dockDistanceForAspect({ baseDistance: BASE, aspect: floor - 0.01 })).toBeGreaterThan(BASE);
  });
});

describe('bodyCapPxAt', () => {
  it('reproduces the one real measurement it is scaled from', () => {
    // The legibility gate measured 20.6 px at 1440x900 and 2.45 m. If this does not
    // come back out, the scaling is wrong and every number below is meaningless.
    expect(bodyCapPxAt({ viewportWidth: 1440, viewportHeight: 900, baseDistance: BASE }))
      .toBeCloseTo(REFERENCE.bodyCapPx, 6);
  });

  it('stays legible on tablet portrait, which is why the cutoff is where it is', () => {
    const px = bodyCapPxAt({ viewportWidth: 768, viewportHeight: 1024, baseDistance: BASE });
    expect(px).toBeGreaterThan(MIN_BODY_CAP_PX);
    expect(px).toBeLessThan(REFERENCE.bodyCapPx);
  });

  it('falls well under the floor on a phone in portrait', () => {
    // No camera distance fixes this: pulling back to fit the width is exactly what
    // shrinks the text. Roughly 6 px.
    const px = bodyCapPxAt({ viewportWidth: 390, viewportHeight: 844, baseDistance: BASE });
    expect(px).toBeLessThan(MIN_BODY_CAP_PX);
    expect(px).toBeLessThan(8);
  });

  it('reports zero for a degenerate viewport rather than NaN', () => {
    expect(bodyCapPxAt({ viewportWidth: 0, viewportHeight: 800, baseDistance: BASE })).toBe(0);
    expect(bodyCapPxAt({ viewportWidth: 800, viewportHeight: 0, baseDistance: BASE })).toBe(0);
  });
});

describe('isViewportTooNarrow', () => {
  it('draws the line at the derived width, not a chosen breakpoint', () => {
    // MIN_VIEWPORT_WIDTH falls out of the arithmetic: cap height scales as
    // viewportHeight / distance, distance scales as 1 / aspect, and
    // viewportHeight * aspect is the width. The whole constraint is a width.
    expect(MIN_VIEWPORT_WIDTH).toBe(691);
    expect(isViewportTooNarrow(MIN_VIEWPORT_WIDTH - 1)).toBe(true);
    expect(isViewportTooNarrow(MIN_VIEWPORT_WIDTH)).toBe(false);
  });

  it('agrees with the cap-height calculation at the boundary', () => {
    // The two are derived from the same relation, so they must not disagree.
    const heights = [700, 900, 1100];
    for (const h of heights) {
      const justUnder = bodyCapPxAt({
        viewportWidth: MIN_VIEWPORT_WIDTH - 1, viewportHeight: h, baseDistance: BASE,
      });
      expect(justUnder, `h=${h}`).toBeLessThan(MIN_BODY_CAP_PX + 0.05);
    }
  });

  it('passes desktop and tablet, fails phones', () => {
    for (const w of [1920, 1440, 1280, 1024, 768]) expect(isViewportTooNarrow(w), `${w}`).toBe(false);
    for (const w of [430, 390, 360, 320]) expect(isViewportTooNarrow(w), `${w}`).toBe(true);
  });

  it('says nothing about a width it cannot read', () => {
    for (const w of [0, -10, NaN, undefined]) expect(isViewportTooNarrow(w), `${w}`).toBe(false);
  });
});

describe('isViewportTooSmall', () => {
  it('derives the minimum height from the same measurement as the width', () => {
    // Above the aspect floor the camera never pulls back, so cap height is
    // 20.6 px x height / 900, and 11 px needs 480.6 px of height.
    expect(MIN_VIEWPORT_HEIGHT).toBe(481);
    expect(bodyCapPxAt({ viewportWidth: 1440, viewportHeight: 481, baseDistance: BASE }))
      .toBeGreaterThanOrEqual(MIN_BODY_CAP_PX);
    expect(bodyCapPxAt({ viewportWidth: 1440, viewportHeight: 480, baseDistance: BASE }))
      .toBeLessThan(MIN_BODY_CAP_PX);
  });

  it('draws the width line where isViewportTooNarrow does', () => {
    expect(isViewportTooSmall(691, 900)).toBe(false);
    expect(isViewportTooSmall(690, 900)).toBe(true);
  });

  it('draws the height line at 481', () => {
    expect(isViewportTooSmall(1440, 481)).toBe(false);
    expect(isViewportTooSmall(1440, 480)).toBe(true);
  });

  it('turns away phones in landscape, which clear the width and fail the height', () => {
    // The old width-only gate let both of these through, at 8.9 and 9.8 px body caps.
    for (const [w, h] of [[844, 390], [932, 430]]) {
      expect(isViewportTooNarrow(w), `${w} wide`).toBe(false);
      expect(isViewportTooSmall(w, h), `${w}x${h}`).toBe(true);
    }
    // A smaller phone fails on both counts (8.6 px).
    expect(isViewportTooSmall(667, 375)).toBe(true);
  });

  it('passes tablets in both orientations and a short laptop window', () => {
    for (const [w, h] of [[1024, 768], [768, 1024], [1366, 500], [1440, 900], [1920, 1080]]) {
      expect(isViewportTooSmall(w, h), `${w}x${h}`).toBe(false);
    }
  });

  it('turns away a tall narrow window that the cap-height test alone would pass', () => {
    // Below an aspect of about 0.44 the dock camera stops at MAX_DOCK_DISTANCE, the
    // console no longer fits, and what text is left on screen grows with height.
    // 400x1600 reports a legible-looking 11.2 px while showing 2.2 m of a 3.9 m
    // console, so cap height cannot be the only test.
    expect(dockDistanceForAspect({ baseDistance: BASE, aspect: 400 / 1600 })).toBe(MAX_DOCK_DISTANCE);
    expect(bodyCapPxAt({ viewportWidth: 400, viewportHeight: 1600, baseDistance: BASE }))
      .toBeGreaterThan(MIN_BODY_CAP_PX);
    expect(isViewportTooSmall(400, 1600)).toBe(true);
    expect(isViewportTooSmall(540, 1900)).toBe(true);
  });

  it('is exactly "under 691 wide or under 481 tall", so the notice can quote one size', () => {
    // A sweep rather than a handful of points: the notice tells visitors a single
    // size, and that is only honest if the two-regime calculation collapses to it.
    let checked = 0;
    for (let w = 1; w <= 2600; w += 7) {
      for (let h = 1; h <= 2600; h += 11) {
        const expected = w < MIN_VIEWPORT_WIDTH || h < MIN_VIEWPORT_HEIGHT;
        if (isViewportTooSmall(w, h) !== expected) {
          expect.fail(`${w}x${h}: expected ${expected ? 'too small' : 'fine'}`);
        }
        checked += 1;
      }
    }
    // And right at both edges, where a rounding slip would show.
    for (const h of [481, 600, 900, 2000]) {
      expect(isViewportTooSmall(691, h), `691x${h}`).toBe(false);
      expect(isViewportTooSmall(690, h), `690x${h}`).toBe(true);
    }
    for (const w of [691, 1000, 1440, 2560]) {
      expect(isViewportTooSmall(w, 481), `${w}x481`).toBe(false);
      expect(isViewportTooSmall(w, 480), `${w}x480`).toBe(true);
    }
    expect(checked).toBeGreaterThan(80_000);
  });

  it('says nothing about a size it cannot read', () => {
    for (const [w, h] of [[NaN, 900], [1440, NaN], [0, 900], [1440, 0], [undefined, 900], [-5, 900]]) {
      expect(isViewportTooSmall(w, h), `${w}x${h}`).toBe(false);
    }
  });
});
