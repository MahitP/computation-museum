import { describe, it, expect } from 'vitest';
import {
  appearanceForValue, textColorForValue, TILE_TEXT_DARK, TILE_TEXT_LIGHT,
  numeralSizeFor, GLYPH_ADVANCE, NUMERAL_FIT, tileSrgb, numeralContrast,
} from '../../src/exhibits/game2048/presenter/TileAppearance.js';
import { PALETTE } from '../../src/world/build/Materials.js';
import {
  displayedLuminance, hexToLinear, srgbToLinear, contrastRatio, luminance as linearLuminance,
  BLOOM_SAFE_LUMINANCE,
} from '../../src/core/DisplayTransform.js';

/** Every value 2048 can actually show. */
const VALUES = [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];

/** The rendered colour, as the presenter computes it: hue x brightness. */
const rendered = (value) => {
  const { hex, brightness } = appearanceForValue(value);
  return [
    ((hex >> 16) & 255) * brightness,
    ((hex >> 8) & 255) * brightness,
    (hex & 255) * brightness,
  ];
};

const channel = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]) => 0.2126 * channel(r / 255)
  + 0.7152 * channel(g / 255) + 0.0722 * channel(b / 255);
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const hexLuminance = (hex) => luminance([(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]);

describe('appearanceForValue', () => {
  it('never lets a channel clamp', () => {
    // The bug this function was extracted to fix: brightness used to be
    // `1.1 + tier * 0.6` with nothing bounding it, on a material with tone mapping
    // off, so every value from 64 up rendered as pure white. Eight of the eleven
    // reachable values were identical and adjacent tiles merged into bars.
    for (const value of VALUES) {
      for (const c of rendered(value)) {
        expect(c, `value ${value}`).toBeLessThanOrEqual(255);
      }
    }
  });

  it('gives all eleven reachable values distinct appearances', () => {
    const seen = VALUES.map((v) => rendered(v).map((c) => Math.round(c)).join(','));
    expect(new Set(seen).size).toBe(VALUES.length);
  });

  it('stays inside the reserved cool ramp, never amber', () => {
    // A tile's value is state; amber is affordances only.
    for (const value of VALUES) {
      expect(PALETTE.coolRamp, `value ${value}`).toContain(appearanceForValue(value).hex);
      expect(appearanceForValue(value).hex).not.toBe(PALETTE.amber);
    }
  });

  it('cycles the three hues as values climb', () => {
    expect(appearanceForValue(2).hex).toBe(PALETTE.coolRamp[0]);
    expect(appearanceForValue(4).hex).toBe(PALETTE.coolRamp[1]);
    expect(appearanceForValue(8).hex).toBe(PALETTE.coolRamp[2]);
    expect(appearanceForValue(16).hex).toBe(PALETTE.coolRamp[0]);
  });

  it('steps brightness down once per full hue cycle, monotonically', () => {
    const tiers = [2, 16, 128, 1024].map((v) => appearanceForValue(v).brightness);
    for (let i = 1; i < tiers.length; i += 1) {
      expect(tiers[i], `tier ${i}`).toBeLessThan(tiers[i - 1]);
    }
    expect(tiers[0]).toBe(1);
  });

  it('does not run off the end of its brightness tiers', () => {
    // 2048 is k=11, tier 3 — the last one. A larger value must clamp to it rather
    // than index past the array and produce undefined.
    for (const value of [2048, 4096, 8192]) {
      expect(Number.isFinite(appearanceForValue(value).brightness), `${value}`).toBe(true);
      expect(appearanceForValue(value).brightness).toBeGreaterThan(0);
    }
  });

  it('leaves an empty cell as legible concrete, not a void', () => {
    expect(appearanceForValue(0)).toEqual({ hex: PALETTE.concrete, brightness: 1 });
  });
});

describe('textColorForValue', () => {
  it('keeps every numeral readable on its own tile', () => {
    // Bounded brightness means the high tiers are genuinely dark, so a fixed dark
    // numeral no longer works. WCAG AA for normal text.
    for (const value of VALUES) {
      const tile = luminance(rendered(value));
      const ratio = contrast(tile, hexLuminance(textColorForValue(value)));
      expect(ratio, `value ${value}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('picks whichever of the two options contrasts better', () => {
    for (const value of VALUES) {
      const tile = luminance(rendered(value));
      const chosen = contrast(tile, hexLuminance(textColorForValue(value)));
      const other = contrast(tile, hexLuminance(
        textColorForValue(value) === TILE_TEXT_DARK ? TILE_TEXT_LIGHT : TILE_TEXT_DARK,
      ));
      expect(chosen, `value ${value}`).toBeGreaterThanOrEqual(other);
    }
  });

  it('actually uses both colours across the range', () => {
    // If it only ever returned one, the per-tile choice would be pointless and the
    // dark tiers would be unreadable.
    const used = new Set(VALUES.map(textColorForValue));
    expect(used.has(TILE_TEXT_DARK)).toBe(true);
    expect(used.has(TILE_TEXT_LIGHT)).toBe(true);
  });
});

describe('textColorForValue in displayed space', () => {
  // The tile and the numeral as the screen shows them: sRGB x brightness decoded to
  // linear (what GameBoard hands the renderer), then the output pass's tone map and
  // grade. Computed here from DisplayTransform directly rather than through
  // numeralContrast, so the test is not the code checking itself.
  const shown = (value) => displayedLuminance(tileSrgb(value).map(srgbToLinear));
  const text = (hex) => displayedLuminance(hexToLinear(hex));

  it('every numeral clears 4.5:1 in displayed space', () => {
    // audit-6: judged in a space nobody sees, 512 displayed at 1.77:1, 256 at 2.52,
    // 16 at 2.73 and 2048 at 2.78. Measured after the fix: 4.55:1 at worst (32).
    const ratios = VALUES.map((value) => contrastRatio(shown(value), text(textColorForValue(value))));
    for (const [i, ratio] of ratios.entries()) {
      expect(ratio, `value ${VALUES[i]}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(Math.min(...ratios)).toBeCloseTo(4.55, 2);
  });

  it('picks the better of the two in displayed space too', () => {
    for (const value of VALUES) {
      const chosen = textColorForValue(value);
      const other = chosen === TILE_TEXT_DARK ? TILE_TEXT_LIGHT : TILE_TEXT_DARK;
      expect(numeralContrast(value, chosen), `value ${value}`)
        .toBeGreaterThanOrEqual(numeralContrast(value, other));
    }
  });

  it('makes the same eleven choices the authored-space rule made', () => {
    // Moving the decision into displayed space changed which tile the renderer
    // draws, not which numeral wins: the outputs are pinned.
    const dark = [2, 4, 8, 32, 64];
    for (const value of VALUES) {
      expect(textColorForValue(value), `value ${value}`)
        .toBe(dark.includes(value) ? TILE_TEXT_DARK : TILE_TEXT_LIGHT);
    }
  });

  it('applies brightness to the sRGB bytes, the space the numeral is chosen in', () => {
    // The old presenter multiplied after linearising: luminance b x L instead of
    // roughly b^2.4 x L, which is what drew the dark tiers so much lighter.
    const { hex, brightness } = appearanceForValue(512);
    expect(tileSrgb(512)).toEqual([(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]
      .map((c) => (c / 255) * brightness));
  });

  it('keeps every tile under the bloom-safe luminance, so no tile glows over its numeral', () => {
    for (const value of [0, ...VALUES]) {
      expect(linearLuminance(tileSrgb(value).map(srgbToLinear)), `value ${value}`)
        .toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    }
  });
});

describe('numeralSizeFor', () => {
  const TILE = 0.2;
  const BASE = 0.075;

  it('leaves short numbers at full size', () => {
    for (const value of [2, 4, 8]) {
      expect(numeralSizeFor(value, TILE, BASE), `${value}`).toBe(BASE);
    }
  });

  it('shrinks a number that would not fit, and only then', () => {
    const short = numeralSizeFor(2, TILE, BASE);
    const long = numeralSizeFor(2048, TILE, BASE);
    expect(long).toBeLessThan(short);
  });

  it('keeps every reachable value inside its tile', () => {
    // Most of what the standing "faint numerals" complaint was, once the tile
    // colours stopped blowing out to white: a four-digit 2048 spanned nearly the
    // whole tile and ran into its neighbours.
    for (const value of VALUES) {
      const size = numeralSizeFor(value, TILE, BASE);
      const width = GLYPH_ADVANCE * String(value).length * size;
      expect(width, `value ${value}`).toBeLessThanOrEqual(TILE * NUMERAL_FIT + 1e-9);
    }
  });

  it('shrinks monotonically with digit count', () => {
    const sizes = [8, 16, 128, 2048].map((v) => numeralSizeFor(v, TILE, BASE));
    for (let i = 1; i < sizes.length; i += 1) {
      expect(sizes[i], `step ${i}`).toBeLessThanOrEqual(sizes[i - 1]);
    }
  });

  it('never returns zero or a negative size', () => {
    for (const value of VALUES) {
      expect(numeralSizeFor(value, TILE, BASE), `${value}`).toBeGreaterThan(0);
    }
  });

  it('leaves an empty cell at the base size rather than dividing by zero digits', () => {
    expect(numeralSizeFor(0, TILE, BASE)).toBe(BASE);
  });
});
