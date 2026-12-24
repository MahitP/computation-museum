/**
 * Whether a piece of diegetic text is large enough on screen to be worth drawing.
 *
 * Pure: no three.js, no camera object, no clock. A size and a distance in, a decision
 * out.
 *
 * ## Why this exists
 *
 * Measured in the running museum, standing in the atrium: 543 troika text meshes
 * exist, sector culling correctly reduces that to 142 actually submitted — and **119
 * of those 142 render below a 7 px cap height**. Eighty-four per cent of the text
 * being drawn every frame is too small for anyone to read. Hiding all text outright
 * took the median frame from 5.0 ms to 2.1 ms, so text is roughly 58% of the frame
 * cost and most of it is illegible.
 *
 * The museum already had the constant needed to fix this and was only using it to
 * *author* sizes: cap height in CSS pixels runs at about `673 * size / distance` for
 * this camera. The same formula that decided how big to make the masthead decides
 * when to stop drawing a caption.
 *
 * ## Why the floor is 4 px and not the 11 px authoring floor
 *
 * 11 px is the threshold for text a visitor is expected to *read*. Culling there
 * would make panels visibly empty out as you walked away from them, which reads as a
 * rendering bug rather than an optimisation. At 4 px monospace text on a dark panel is
 * an indistinct grey smudge; removing it is not noticeable.
 *
 * Hysteresis matters more than the exact number. A single threshold makes text flicker
 * on and off while a visitor stands at the boundary breathing on the walk cycle, and
 * flicker is worse than the cost being saved. Hide at 4 px, show again at 5.5 px, so
 * crossing back and forth requires real movement.
 */

/** Cap height in CSS pixels per metre of font size, for this camera. Measured, not derived. */
export const PX_PER_SIZE_AT_1M = 673;

/** Below this many pixels, text is a smudge and is not drawn. */
export const HIDE_BELOW_PX = 4;

/** It has to get back to this before it is drawn again. The gap is the anti-flicker. */
export const SHOW_ABOVE_PX = 5.5;

/** Cap height this text would occupy on screen, in CSS pixels. */
export function capHeightPx({ size, distance, k = PX_PER_SIZE_AT_1M }) {
  if (!Number.isFinite(size) || !Number.isFinite(distance) || distance <= 0) return 0;
  return (k * size) / distance;
}

/**
 * The next visibility for a text, given what it is doing now.
 *
 * Takes the current state so the hysteresis band has somewhere to live: inside the
 * band the answer is "whatever it already was", which is what stops the flicker.
 */
export function nextVisibility({ visible, size, distance, hide = HIDE_BELOW_PX, show = SHOW_ABOVE_PX }) {
  const px = capHeightPx({ size, distance });
  return visible ? px >= hide : px >= show;
}

/** The distance at which a given size crosses the hide threshold. Useful for tests and tuning. */
export function cullDistance(size, px = HIDE_BELOW_PX, k = PX_PER_SIZE_AT_1M) {
  if (!Number.isFinite(size) || size <= 0 || px <= 0) return 0;
  return (k * size) / px;
}

/**
 * Gives a text a legibility channel of its own, separate from `visible`.
 *
 * ## Why a second channel
 *
 * The culler used to write `t.visible`, and so did the presenters, and the culler
 * read `visible === false` as "I culled this". So whenever the camera came within
 * show range it set `visible = true` on text a presenter had deliberately hidden:
 * the parser terminal's amber `^` error caret, shown with no error (body size, so
 * within about 9.2 m of it); Tic-Tac-Toe square numbers back under taken squares
 * (about 5.4 m, and the dock is 2.45 m); blackjack ranks on empty card slots. One
 * boolean, two owners.
 *
 * ## Why layers rather than a `visible` accessor
 *
 * `visible` now belongs to presenters alone, and the culler never touches it. A
 * culled text gets layer mask 0, which no camera renders: three.js's render list
 * and shadow pass both test `layers` immediately after `visible`
 * (WebGLRenderer.projectObject, WebGLShadowMap.renderObject), so the effect is the
 * same as hiding it. Texts have no children, so the one place the two differ — layers
 * do not hide a subtree — does not arise.
 *
 * The alternative, redefining `visible` as an accessor that returns `shown && legible`,
 * keeps every write correct but makes every *read* return the combined value, and two
 * presenters read before they write (`if (t.visible !== show) t.visible = show` in
 * BoardPanel and CardTable). A hide issued while the text was culled would read
 * `false`, skip the write, and leave the text to reappear when the camera came back.
 * With the channel on layers, a presenter reads back exactly what it wrote.
 *
 * Whatever mask the text had is put back when it becomes legible again, so a later
 * use of layers elsewhere is not clobbered. The channel is non-enumerable, so
 * three's `copy()`/`toJSON()` (which deep-copy `userData` through JSON) cannot hand a
 * clone a dead copy of it. Installing twice is a no-op.
 *
 * Pure in the way this module is: plain properties on whatever object it is given,
 * no three.js import.
 */
export function installLegibilityChannel(obj) {
  obj.userData ??= {};
  if (obj.userData.legibility) return obj;
  let legible = true;
  let restoreMask = obj.layers?.mask ?? 1;
  const channel = {
    get legible() { return legible; },
    set legible(v) {
      const next = Boolean(v);
      if (next === legible) return;
      legible = next;
      if (!obj.layers) return;
      if (next) {
        obj.layers.mask = restoreMask;
      } else {
        restoreMask = obj.layers.mask;
        obj.layers.mask = 0;
      }
    },
    /** What the presenter asked for. Read-only here: presenters set `visible`. */
    get shown() { return obj.visible !== false; },
  };
  Object.defineProperty(obj.userData, 'legibility', {
    value: channel, enumerable: false, configurable: true, writable: false,
  });
  return obj;
}

/**
 * One cull pass: hysteresis on the legibility channel only. Presenters own `visible`;
 * a text without a channel is left alone entirely.
 *
 * Every text is re-judged, hidden or not, so a presenter that shows a text from far
 * away gets the right answer at once rather than a stale one from when it was hidden.
 * `cam` is a position: anything with x, y and z.
 */
export function cullTexts(texts, cam) {
  for (const t of texts) {
    const ch = t.userData?.legibility;
    if (!ch) continue;
    const e = t.matrixWorld.elements;
    const distance = Math.hypot(e[12] - cam.x, e[13] - cam.y, e[14] - cam.z);
    const next = nextVisibility({ visible: ch.legible, size: t.fontSize, distance });
    if (next !== ch.legible) ch.legible = next;
  }
}
