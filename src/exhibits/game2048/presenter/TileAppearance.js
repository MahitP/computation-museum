import { PALETTE } from '../../../world/build/Materials.js';
import {
  contrastRatio, displayedLuminance, hexToLinear, srgbToLinear,
} from '../../../core/DisplayTransform.js';

/**
 * Tile colour and numeral colour for 2048, as pure functions.
 *
 * Split out of `GameBoard` for the same reason `BucketAppearance` is separate in
 * the Spell Checker: `GameBoard` pulls troika text, which needs a DOM, so anything
 * living inside it cannot be tested under Node. Being untestable is how the bug
 * these functions were extracted to fix survived — see BRIGHTNESS_TIERS.
 */

/**
 * Bounded brightness tiers. Never above 1, which is the whole point.
 *
 * The original scheme multiplied the hue by `1.1 + tier * 0.6` with nothing
 * stopping it, on a `MeshBasicMaterial` with `toneMapped: false` — so every tile
 * from 64 upward clamped to pure white. Eight of the eleven reachable values
 * rendered identically, adjacent white tiles merged into bars, and the "higher
 * reads as further along" idea it was built for was lost exactly where it mattered.
 * Caught by tabulating the output, which nothing had ever done because this
 * function was neither exported nor tested.
 *
 * The specific values are solved, not chosen. With only two numeral colours to
 * pick from there is a luminance dead band where neither clears WCAG AA, and a
 * first attempt at [1, 0.72, 0.52, 0.38] dropped the value-32 tile into it at
 * 4.30:1. Searching the tier space for the LUT that maximises the *worst*
 * contrast across all eleven reachable values lands here, at 4.93:1 with
 * brightness applied to the sRGB bytes (`tileSrgb`), and 4.55:1 once the output
 * pass's tone map is applied too (see `textColorForValue`).
 */
const BRIGHTNESS_TIERS = [1, 0.78, 0.51, 0.46];

/** Dark and light numeral options; whichever contrasts better with the tile wins. */
export const TILE_TEXT_DARK = 0x14161a;
export const TILE_TEXT_LIGHT = 0xf2f5f7;

/**
 * Pure: colour for one tile value.
 *
 * Occupied values cycle the three reserved cool-ramp hues and step *down* through
 * bounded brightness tiers every full cycle, so higher tiles still read as further
 * along without any channel ever clamping. Eleven reachable values against three
 * hues x four tiers gives twelve distinct appearances, so no two collide — pinned
 * by a test rather than hoped for.
 *
 * Amber stays out of it: a tile's value is state, and amber is affordances only.
 */
export function appearanceForValue(value) {
  // Concrete, not darkTrim: an empty cell is still a legible board square
  // (the same role MazeBoard's own "unvisited" floor tile plays), not a
  // void — measured live, darkTrim here made every empty cell nearly
  // indistinguishable from the grout gaps between tiles, so the board read
  // as four dark stripes rather than a 4x4 grid.
  if (value === 0) return { hex: PALETTE.concrete, brightness: 1 };
  const k = Math.log2(value); // 2 -> 1, 4 -> 2, 8 -> 3, ...
  const hex = PALETTE.coolRamp[(k - 1) % 3];
  const tier = Math.min(BRIGHTNESS_TIERS.length - 1, Math.floor((k - 1) / 3));
  return { hex, brightness: BRIGHTNESS_TIERS[tier] };
}

/**
 * Pure: a tile's colour as the renderer is handed it, sRGB in 0..1 per channel:
 * the hue's authored bytes, each scaled by the tier's brightness.
 *
 * The one place the brightness is applied, so the tile GameBoard draws and the
 * tile `textColorForValue` judges contrast against are the same colour. They used
 * to be two: GameBoard multiplied *after* `setHex` had linearised the hue (the
 * tile's luminance went as b x L), while this file multiplied the sRGB bytes
 * (luminance roughly b^2.4 x L). The dark tiers rendered far lighter than the
 * numeral choice assumed, so 512's light numeral landed on a light tile at about
 * 1.8:1 once the composer's tone mapping was applied (audit-6).
 */
export function tileSrgb(value) {
  const { hex, brightness } = appearanceForValue(value);
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((c) => (c / 255) * brightness);
}

/**
 * Pure: what the screen shows of a tile, as relative luminance, after the output
 * pass's exposure, Neutral tone map and grade (DisplayTransform.js). The tile and
 * the numerals are unlit MeshBasicMaterials, so this is the whole chain they go
 * through; `toneMapped: false` does nothing under the composer (audit-6).
 */
export function displayedTileLuminance(value) {
  return displayedLuminance(tileSrgb(value).map(srgbToLinear));
}

/** The numerals' own displayed luminance, through the same chain as the tiles. */
const DARK_DISPLAYED = displayedLuminance(hexToLinear(TILE_TEXT_DARK));
const LIGHT_DISPLAYED = displayedLuminance(hexToLinear(TILE_TEXT_LIGHT));

/** Pure: the displayed contrast of `numeral` (one of the two text colours) on `value`'s tile. */
export function numeralContrast(value, numeral = textColorForValue(value)) {
  const text = numeral === TILE_TEXT_LIGHT ? LIGHT_DISPLAYED : DARK_DISPLAYED;
  return contrastRatio(displayedTileLuminance(value), text);
}

/**
 * Pure: the numeral colour for a tile, chosen for contrast rather than fixed.
 *
 * The numerals were always `TILE_TEXT_DARK`, which was fine while every tile blew
 * out to near-white and useless once brightness became bounded and the high tiers
 * went dark. Picking per tile is what lets the tiers be dark at all.
 *
 * Judged in displayed space, the space a visitor reads in. Measured there (node,
 * DisplayTransform): every value clears WCAG AA, the closest being 32 at 4.55:1
 * (dark on coolRamp[1] x 0.78) and 2 at 4.97:1; 512, the audit's 1.8:1 case, now
 * reads at 5.82:1. The choices are the same eleven the authored-space calculation
 * made; what changed is that the renderer now draws the tile it was made for.
 */
export function textColorForValue(value) {
  const tile = displayedTileLuminance(value);
  return contrastRatio(tile, DARK_DISPLAYED) >= contrastRatio(tile, LIGHT_DISPLAYED)
    ? TILE_TEXT_DARK
    : TILE_TEXT_LIGHT;
}

/**
 * Numeral size for a tile, in world units, so four digits still fit inside it.
 *
 * The mono face advances roughly 0.6 em per glyph, so an n-digit number is about
 * `0.6 * n * size` wide. At the body scale a four-digit "2048" spans nearly the
 * whole tile and reads as cramped against its neighbours — which is most of what
 * the standing "faint numerals" complaint actually was, once the tile colours
 * stopped blowing out to white.
 *
 * @param value    the tile's value
 * @param tileSize the tile's width in world units
 * @param baseSize the type scale to use when it fits
 */
export const GLYPH_ADVANCE = 0.6;
/** Fraction of the tile a numeral may span before it reads as cramped. */
export const NUMERAL_FIT = 0.72;

export function numeralSizeFor(value, tileSize, baseSize) {
  if (value === 0) return baseSize;
  const digits = String(value).length;
  const widest = GLYPH_ADVANCE * digits * baseSize;
  const allowed = tileSize * NUMERAL_FIT;
  return widest <= allowed ? baseSize : (allowed / (GLYPH_ADVANCE * digits));
}
