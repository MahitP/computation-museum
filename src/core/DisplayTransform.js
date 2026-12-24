/**
 * What the screen actually shows, as arithmetic.
 *
 * Every lit pixel in the museum goes through the same chain on its way out:
 * linear HDR from the scene pass, exposure, Khronos PBR Neutral tone mapping, a
 * gentle lift/gain grade, a vignette and an 8-bit sRGB encode with dither. The
 * shader does that on the GPU. This module does the same thing in JavaScript, so
 * the numbers the shader is built from live in one place, and so a contrast or
 * bloom claim can be checked in a unit test against the curve that will really
 * be applied, not against the authored hex.
 *
 * That gap mattered. Under the old ACES curve a white the palette authored as
 * #ffffff reached the screen as #e4e4e4, amber shifted toward yellow, and the
 * WCAG ratios the exhibits were tuned to were measured in a colour space nobody
 * ever saw. Neutral is the identity below 0.76, so authored colours survive. Its shoulder above that still
 * compresses, and `displayedLuminance` is what lets a test say so precisely.
 *
 * Pure: no three.js, no DOM. The GLSL in the output pass reads these constants;
 * it does not restate them.
 */

/** Scene exposure. Neutral at 1.0 keeps authored mid-tones where they were authored. */
export const EXPOSURE = 1.0;

/**
 * UnrealBloomPass settings. The threshold sits above anything lit architecture
 * reaches (sun plus a spot hot spot peaks near L 1.0), so only the text-free
 * amber affordances, driven past it on purpose, glow.
 */
export const BLOOM = Object.freeze({ threshold: 1.05, smooth: 0.2, strength: 0.3, radius: 0.55 });

/**
 * The brightest linear luminance anything that must never glow may reach: text,
 * data tiles, the engage plate. The threshold minus a 0.1 margin, so a value
 * sitting on this limit is still clear of the high-pass smoothstep's lower edge.
 */
export const BLOOM_SAFE_LUMINANCE = 0.95;

/**
 * Lift/gain grade, applied after tone mapping: cool shadows, a slightly warm top.
 *
 * The lift is a hair of near-neutral grey, so the deepest trims read as black
 * paint in a bright room. It was (0, 0, 0.004), which turned every charcoal sign
 * and console navy. The gain is about one step on white.
 */
export const GRADE = Object.freeze({
  lift: Object.freeze([0.0012, 0.0012, 0.0015]),
  gain: Object.freeze([1.0, 0.996, 0.988]),
});

/**
 * Multiplicative vignette. three's VignetteShader mixes toward grey, which
 * brightens dark corners; multiplying only ever darkens. The radius is the
 * distance from the screen centre normalised so a corner is 1.
 */
export const VIGNETTE = Object.freeze({ amount: 0.16, inner: 0.45, outer: 1.0 });

/** Dither amplitude: one 8-bit step, spread as triangular noise over [-1, 1] LSB. */
export const DITHER_LSB = 1 / 255;

/** IEC 61966-2-1 sRGB decode, one channel in [0, 1]. The same curve as three's `SRGBToLinear`. */
export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** IEC 61966-2-1 sRGB encode, one channel in [0, 1]. The same curve as three's `LinearToSRGB`. */
export const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** A 0xRRGGBB authored (sRGB) colour as linear [r, g, b], the space the renderer lights in. */
export const hexToLinear = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255]
  .map((v) => srgbToLinear(v / 255));

// Khronos PBR Neutral's knee and desaturation, as three r185 ships them.
export const START_COMPRESSION = 0.8 - 0.04;
export const DESATURATION = 0.15;

/**
 * Khronos PBR Neutral without its black offset, on a linear [r, g, b]; the same
 * arithmetic as `MuseumNeutral` in the output pass.
 *
 * The spec subtracts up to 0.04 to cancel the 4% specular a bright white
 * environment adds to every dielectric. This museum's environment runs at 0.1, so
 * there is no such veil to cancel, and the offset only crushed what was dark:
 * graphite (#24272b) under gallery light left as pure black. Below a peak of 0.76
 * a colour now passes unchanged; above, the peak is rolled off toward 1 and the
 * colour is pulled toward the new peak in proportion to how much was compressed.
 */
export function neutralToneMap(rgb, exposure = EXPOSURE) {
  const c = rgb.map((v) => v * exposure);
  const peak = Math.max(c[0], c[1], c[2]);
  if (peak < START_COMPRESSION) return c;
  const d = 1 - START_COMPRESSION;
  const newPeak = 1 - (d * d) / (peak + d - START_COMPRESSION);
  const g = 1 - 1 / (DESATURATION * (peak - newPeak) + 1);
  return c.map((v) => (v * newPeak) / peak).map((v) => v + (newPeak - v) * g);
}

/** The output pass's grade, `rgb * gain + lift * (1 - rgb)`, on a tone-mapped linear colour. */
export const grade = (c) => c.map((v, i) => v * GRADE.gain[i] + GRADE.lift[i] * (1 - v));

/** Rec. 709 relative luminance: the weights three's GLSL `luminance()` is generated with. */
export const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Luminance of a linear scene colour as it leaves the output pass at the screen
 * centre (no vignette), still in linear light. This is the number a displayed
 * WCAG contrast ratio is computed from.
 */
export const displayedLuminance = (lin) => luminance(grade(neutralToneMap(lin)));

/** WCAG 2.x contrast ratio between two relative luminances, in either order. */
export const contrastRatio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * How far an emissive multiplier `k` may push a linear colour before it would
 * cross `BLOOM_SAFE_LUMINANCE`: `k` itself when there is headroom, less when
 * there is not. Keeps emissive text bright without ever letting it bloom.
 */
export const bloomSafeScale = (lin, k) => Math.min(k, BLOOM_SAFE_LUMINANCE / Math.max(1e-6, luminance(lin)));
