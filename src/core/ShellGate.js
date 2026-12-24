import { isViewportTooSmall, MIN_VIEWPORT_WIDTH } from './DockFraming.js';

/**
 * The smallest window the museum opens in on a touch screen, CSS px: a small phone on
 * its side, with the browser's bars taking their share of the height. It is under the
 * size a console can be read at from where the camera docks, and that is allowed for a
 * finger because a pinch brings the console closer (ui/TouchControls.js).
 */
export const TOUCH_MIN = Object.freeze({ width: 520, height: 250 });

/**
 * Whether the museum can be used here at all, decided before anything heavy loads.
 *
 * - `'turn'`: a phone held upright. A console is about four times as wide as an upright
 *   phone can show at a readable size; turned on its side the same phone is fine.
 * - `'size'`: the window is too small. With a mouse that is under 691 x 481 CSS px,
 *   below which exhibit text is too small to read at any camera distance (see
 *   `isViewportTooSmall`); by touch it is `TOUCH_MIN`.
 *
 * Pure: the caller works out `touch` and the window size, and passes them in.
 *
 * @returns {'turn' | 'size' | null} why the museum cannot run here, or null
 */
export function shellGate({ width, height, touch = false } = {}) {
  if (!touch) return isViewportTooSmall(width, height) ? 'size' : null;
  if (width < height && width < MIN_VIEWPORT_WIDTH) return 'turn';
  return width < TOUCH_MIN.width || height < TOUCH_MIN.height ? 'size' : null;
}

/**
 * Pure: whether to offer touch controls. The main pointer is what counts: some phones
 * report a stylus as a fine pointer even when they have none, and a laptop with a touch
 * screen is still walked by keyboard. A keyboard works alongside the touch controls.
 */
export const wantsTouch = ({ coarsePointer = false, maxTouchPoints = 0 } = {}) => coarsePointer && maxTouchPoints > 0;

/** What main.js decided, for whatever has to name a key or a gesture. */
export const onTouch = () => globalThis.document?.documentElement?.dataset?.touch === 'true';
