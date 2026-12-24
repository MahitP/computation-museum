import { MONO_ADVANCE } from '../../../ui3d/ControlLegend.js';
import { V_FOV_DEG, DEFAULT_FRAME_WIDTH } from '../../../core/DockFraming.js';

/**
 * Pure fit-to-bounds arithmetic for the Expression Parser: how long an input
 * the terminal takes, how wide the token rail and the AST may grow before they
 * leave the docked frame, and how large a label may be before it overruns its
 * tile. No three.js and no troika, so every claim here is a unit test rather
 * than a screenshot (tests/cores/ExpressionLayout.test.js).
 *
 * Presenter logic, not a core (it knows about the font and the frame), kept
 * framework-agnostic the way TileStateMapper.js is.
 *
 * Why it exists (audit-6): every spacing in this exhibit was authored against
 * the seed expression alone. Ten tokens made a 4.14 m rail in a ~4.03 m frame,
 * eleven pierced the 4.2 m alcove's walls, any tree deeper than 3 put its root
 * above the frame, a 7-digit numeral overlapped its neighbour, and nothing
 * stopped a visitor typing a line longer than the screen.
 */

/**
 * The longest expression the terminal accepts, in characters. 18 is what the
 * 1.15 m screen holds with the caret's own cell and a margin to spare: the line
 * starts 0.07 m in, after the 2-character prompt, so prompt + 18 + caret is
 * 21 cells x 0.045 = 0.945 m, ending 0.135 m short of the right edge. It also
 * bounds the worst rail (18 one-character tokens) and the worst tree (a
 * depth-17 chain of unary minuses) to something the fit below can still draw.
 */
export const MAX_INPUT = 18;

/** Width of `chars` glyphs of the mono face at `size`, m. Exact: the face is monospace. */
export const monoWidth = (chars, size, letterSpacing = 0) => chars * (MONO_ADVANCE + letterSpacing) * size;

/**
 * The largest size, up to `size`, at which `text` in the mono face fits in
 * `width`. The 2048 tile's numeralSizeFor pattern: shrink the long ones, leave
 * the short ones alone.
 */
export function fitMonoSize(text, width, size) {
  const chars = Math.max(1, String(text).length);
  return Math.min(size, width / (MONO_ADVANCE * chars));
}

/**
 * The input a terminal keeps: printable ASCII only (lex errors on `x` or `@`
 * still teach, so the filter is the font's coverage, not the grammar's), and
 * no more of it than `room` characters. src/core/Input.js already drops
 * anything outside printable ASCII; this is the consumer's own guard, because
 * a glyph JetBrains Mono lacks makes troika fetch one from a CDN.
 */
export function acceptInput(chars, room) {
  if (room <= 0) return '';
  return String(chars).replace(/[^\x20-\x7E]/g, '').slice(0, room);
}

/**
 * A core error message as the exhibit shows it: without the trailing
 * ' at position N'. The terminal's '^' already points at the column, and the
 * suffix is what made the common messages wrap past the screen: "Unrecognized
 * character 'x' at position 12" is 41 characters, 1.85 m in the mono face at
 * body size on a 1.01 m line. The cores keep the full message (their tests,
 * and the e2e, read it).
 */
export const displayedError = (message) => String(message ?? '').replace(/\s+at position \d+\s*$/, '');

/**
 * Rows troika will wrap `text` into on a line `maxChars` mono cells wide:
 * greedy, breaking only at spaces, and a word longer than the line stays
 * whole (troika's overflowWrap 'normal' never splits one).
 */
export function wrapMonoRows(text, maxChars) {
  const words = String(text).split(' ');
  let rows = 1;
  let used = 0;
  for (const word of words) {
    if (used === 0) { used = word.length; continue; }
    if (used + 1 + word.length <= maxChars) used += 1 + word.length;
    else { rows += 1; used = word.length; }
  }
  return rows;
}

// --- Token rail ---------------------------------------------------------------

/** The rail's authored tile: 0.36 m wide on a 0.42 m pitch, as the seed was tuned. */
export const TOKEN_TILE = Object.freeze({ width: 0.36, height: 0.4, gap: 0.06, pad: 0.03 });

/**
 * Lays the rail out to fit `maxExtent`. Each tile is its authored width, or
 * wider for a lexeme that needs it (a 7-digit numeral is 0.44 m of label-size
 * glyphs); then, if the whole rail is wider than the frame, every tile, gap
 * and label scales down together. The seed's 9 tokens come out exactly as
 * authored: 8 x 0.42 + 0.36 = 3.72 m.
 *
 * `maxExtent` defaults to DEFAULT_FRAME_WIDTH (3.9 m), the width the dock is
 * framed to keep in shot on every aspect it supports (core/DockFraming.js).
 *
 * @returns {{ scale: number, extent: number, tiles: {x: number, width: number}[] }}
 */
export function layoutTokenStrip(lexemes, { labelSize, maxExtent = DEFAULT_FRAME_WIDTH }) {
  const { width, gap, pad } = TOKEN_TILE;
  const natural = lexemes.map((l) => Math.max(width, monoWidth(String(l).length, labelSize) + 2 * pad));
  if (natural.length === 0) return { scale: 1, extent: 0, tiles: [] };

  const naturalExtent = natural.reduce((sum, w) => sum + w, 0) + (natural.length - 1) * gap;
  const scale = Math.min(1, maxExtent / naturalExtent);
  let x = (-naturalExtent * scale) / 2;
  const tiles = natural.map((w) => {
    const tileWidth = w * scale;
    const centre = x + tileWidth / 2;
    x += tileWidth + gap * scale;
    return { x: centre, width: tileWidth };
  });
  return { scale, extent: naturalExtent * scale, tiles };
}

// --- AST ---------------------------------------------------------------------

/**
 * World y of the docked frame's top edge on a vertical plane `planeDistance`
 * in front of the dock camera: the camera's pitch toward its look-at, plus
 * half the vertical FOV. For this exhibit (camera 2.27, look-at 2.15 at
 * 2.5 m, AST plane 2.27 m out) that is 3.39 m.
 */
export function frameTopAt({ cameraY, lookAtY, dockDistance, planeDistance, vFovDeg = V_FOV_DEG }) {
  const pitch = Math.atan2(cameraY - lookAtY, dockDistance);
  return cameraY + planeDistance * Math.tan((vFovDeg / 2) * (Math.PI / 180) - pitch);
}

/**
 * One uniform scale for the whole tree, so it stays a tree: the largest, up
 * to 1, at which `leaves` leaves on an `xGap` pitch fit `maxExtent`, and a
 * tree `depth` levels deep, with its root chip's top, fits under `maxTop`.
 *
 * The seed is depth 3 with 5 leaves: its root top is 1.96 + 3 x 0.42 + 0.14 =
 * 3.36 m, under a 3.37 m ceiling (frame top less 2 cm), so it is drawn as
 * authored. '1+2+3+4+5' (depth 4) comes out at 0.77, '1+2+3+4+5+6+7+8+9'
 * (depth 8) at 0.40, and the deepest tree 18 characters can spell, seventeen
 * unary minuses on one digit (depth 17), at 0.19: small, but inside the frame.
 */
export function fitTree({
  leaves, depth, xGap, yGap, chipSize, baseY, maxTop, maxExtent = DEFAULT_FRAME_WIDTH,
}) {
  const wide = Math.max(0, leaves - 1) * xGap + chipSize;
  const tall = depth * yGap + chipSize / 2;
  const scale = Math.min(1, maxExtent / wide, Math.max(0, maxTop - baseY) / tall);
  return {
    scale, xGap: xGap * scale, yGap: yGap * scale, chipSize: chipSize * scale,
  };
}
