/**
 * How far back the dock camera has to sit for an exhibit to fit the frame.
 *
 * The museum's exhibit framing was authored at a 1.6 aspect (1440x900) and clips
 * badly below it: at 0.83 the consoles overflow both edges of the screen. That is
 * a measured fact, not an impression — a 3.9 m console needs 3.52/aspect metres of
 * standoff to fit horizontally, against an authored dock distance of 2.45 m.
 *
 * Vertical FOV is fixed at 58 degrees, so horizontal coverage is
 * `2*atan(tan(29 deg) * aspect)`. Fitting a console of width `W` at distance `d`
 * needs `d >= (W/2) / (tan(29 deg) * aspect)`. Widening the FOV instead of moving
 * the camera buys nothing: FOV and distance trade off identically for angular
 * size, so text shrinks by exactly as much either way.
 *
 * Which is the uncomfortable part. Pulling back fixes the clipping and costs text
 * size, and past a point the text is simply too small to read at any distance. The
 * arithmetic for that turns out to collapse to something tidy — see
 * `MIN_VIEWPORT_WIDTH` — and it is a minimum viewport **width**, which makes
 * physical sense: the console has to fit across the screen and still be legible.
 * A window wide enough to need no pull-back has the opposite problem, and there
 * the floor is a height (`MIN_VIEWPORT_HEIGHT`); `isViewportTooSmall` applies both.
 *
 * Pure: no camera, no DOM.
 */

/** Vertical field of view the museum's camera uses, in degrees. */
export const V_FOV_DEG = 58;
/** The widest console in the museum, used when an exhibit declares no width. */
export const DEFAULT_FRAME_WIDTH = 3.9;
/** Never pull further back than this, whatever the aspect. */
export const MAX_DOCK_DISTANCE = 8;

const TAN_HALF_V = Math.tan((V_FOV_DEG / 2) * Math.PI / 180);

/**
 * The reference framing every exhibit's dock distance was authored and measured
 * against: the legibility gate recorded a body cap height of 20.6 CSS px at this
 * viewport and standoff.
 */
export const REFERENCE = Object.freeze({
  viewportHeight: 900, aspect: 1.6, distance: 2.45, bodyCapPx: 20.6,
});

/** Smallest body cap height, in CSS pixels, still comfortably readable in mono. */
export const MIN_BODY_CAP_PX = 11;

/**
 * Minimum viewport width the museum's exhibits can actually be read at, ~690 px.
 *
 * Derived rather than chosen. Cap height in pixels scales as `viewportHeight / d`,
 * and in the pulled-back regime `d = K / aspect` where `K = (W/2) / tan(29 deg)`.
 * Substituting, `px ∝ viewportHeight * aspect`, and `viewportHeight * aspect` *is*
 * the viewport width — so the whole constraint reduces to a width.
 *
 * The consequence is worth stating plainly: tablet portrait (768x1024) clears it
 * and works once the camera pulls back; a phone in portrait (390x844) does not,
 * and would render a body cap of about 6.7 px. No camera distance fixes that, so
 * the honest response is to ask for a wider window rather than to present an
 * unreadable museum.
 */
export const MIN_VIEWPORT_WIDTH = Math.ceil(
  (MIN_BODY_CAP_PX / REFERENCE.bodyCapPx)
  * (REFERENCE.viewportHeight / REFERENCE.distance)
  * ((DEFAULT_FRAME_WIDTH / 2) / TAN_HALF_V),
);

/**
 * Dock standoff for a given aspect: the authored distance when it already fits,
 * and just enough to fit when it does not.
 *
 * @param baseDistance the exhibit's authored dock distance
 * @param frameWidth   the width that must stay in frame
 * @param aspect       viewport width / height
 */
export function dockDistanceForAspect({
  baseDistance,
  frameWidth = DEFAULT_FRAME_WIDTH,
  aspect,
  maxDistance = MAX_DOCK_DISTANCE,
}) {
  if (!Number.isFinite(aspect) || aspect <= 0) return baseDistance;
  const needed = (frameWidth / 2) / (TAN_HALF_V * aspect);
  return Math.min(maxDistance, Math.max(baseDistance, needed));
}

/** The aspect below which `frameWidth` no longer fits at the authored distance. */
export function aspectFloor({ baseDistance, frameWidth = DEFAULT_FRAME_WIDTH }) {
  return (frameWidth / 2) / (TAN_HALF_V * baseDistance);
}

/**
 * Body cap height in CSS pixels at a given viewport, after any pull-back.
 * Scaled from the one real measurement in `REFERENCE`.
 */
export function bodyCapPxAt({
  viewportWidth, viewportHeight, baseDistance, frameWidth = DEFAULT_FRAME_WIDTH,
}) {
  if (!(viewportWidth > 0) || !(viewportHeight > 0)) return 0;
  const distance = dockDistanceForAspect({
    baseDistance, frameWidth, aspect: viewportWidth / viewportHeight,
  });
  return REFERENCE.bodyCapPx
    * (viewportHeight / REFERENCE.viewportHeight)
    * (REFERENCE.distance / distance);
}

/** True when the viewport is too narrow for the exhibits to be legible at all. */
export function isViewportTooNarrow(width) {
  return Number.isFinite(width) && width > 0 && width < MIN_VIEWPORT_WIDTH;
}

/**
 * Minimum viewport height the exhibits can be read at: 481 px.
 *
 * The other half of the same relation. When the window is wide enough that the
 * console already fits at the authored distance, the camera never pulls back, so
 * cap height is just `REFERENCE.bodyCapPx * viewportHeight / 900` and the binding
 * constraint is the height. 11 / 20.6 * 900 = 480.6, so 481. A phone in landscape
 * clears the width and fails here: 844x390 renders a body cap of 8.9 px, and
 * 1440x480 renders 10.99.
 */
export const MIN_VIEWPORT_HEIGHT = Math.ceil(
  (MIN_BODY_CAP_PX / REFERENCE.bodyCapPx) * REFERENCE.viewportHeight,
);

/**
 * True when the exhibits cannot be read in this viewport, by width or by height.
 *
 * Two tests, and both are needed. The cap-height test covers every window where
 * the dock camera can still fit the console: there, cap height depends on width
 * alone below the aspect floor and on height alone above it. It cannot see past
 * `MAX_DOCK_DISTANCE`, though. Below an aspect of about 0.44 the camera stops
 * pulling back at 8 m, the console no longer fits, and the text that is left on
 * screen grows with the window's height: a 400x1600 window reports 11.2 px while
 * showing 2.2 m of a 3.9 m console. The width test is what rules that out. With
 * both, a window is too small exactly when it is under 691 px wide or 481 px tall
 * (checked over every integer size up to 4000x4000), so the notice can quote that
 * size and mean it.
 */
export function isViewportTooSmall(width, height) {
  if (!(width > 0) || !(height > 0)) return false;
  if (isViewportTooNarrow(width)) return true;
  return bodyCapPxAt({
    viewportWidth: width, viewportHeight: height, baseDistance: REFERENCE.distance,
  }) < MIN_BODY_CAP_PX;
}
