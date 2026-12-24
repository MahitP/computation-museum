import { describe, it, expect } from 'vitest';
import { PALETTE } from '../../src/world/build/Materials.js';
import { LEGEND_COLOR } from '../../src/ui3d/ControlLegend.js';

/**
 * Contrast guard for the museum's authored colour pairs.
 *
 * Scope, stated up front: this checks *authored* sRGB values, not rendered pixels.
 * Every readout in this museum is emissive text on a dark panel under real
 * lighting, so what reaches the screen is brighter than the hex written in the
 * source — which makes this a **floor**, not a measurement. A pair that fails here
 * is definitely too close; a pair that passes here is very likely fine and was
 * separately checked against real framebuffer pixels.
 *
 * It is worth having as a floor anyway. These pairs are edited by hand across
 * twenty-odd files, and the failure mode — a caption a shade too close to the
 * panel behind it — is invisible in a screenshot taken on a good monitor and
 * obvious to someone reading it on a laptop in daylight.
 *
 * WCAG 2.1 relative luminance and the (L1+0.05)/(L2+0.05) ratio.
 */
const channel = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function relativeLuminance(hex) {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

export function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The dark panel behind every readout, and the alcove trim behind every legend. */
const PANEL = 0x1b1f24;

const TEXT_PAIRS = [
  ['readout rows on a panel', PALETTE.coolRamp[2], PANEL],
  ['readout rows on dark trim', PALETTE.coolRamp[2], PALETTE.darkTrim],
  ['control legend on dark trim', LEGEND_COLOR, PALETTE.darkTrim],
  ['captions on a panel', PALETTE.aluminum, PANEL],
  ['plaque body on concrete', PALETTE.darkTrim, PALETTE.concrete],
  ['card rank on a card face', 0x161a1e, 0xd9dcdf],
];

const GRAPHIC_PAIRS = [
  ['an active grid cell on a panel', PALETTE.coolRamp[1], PANEL],
  ['the amber cursor on a panel', PALETTE.amber, PANEL],
  ['a frame-time bar on dark trim', PALETTE.coolRamp[1], PALETTE.darkTrim],
  ['an over-budget bar on dark trim', 0xe8f3fa, PALETTE.darkTrim],
];

describe('contrast of the museum\'s authored colour pairs', () => {
  it('sanity-checks the ratio function against the known extremes', () => {
    // Black on white is 21:1 and anything on itself is 1:1. Without this the whole
    // file could be asserting a broken formula against itself.
    expect(contrastRatio(0x000000, 0xffffff)).toBeCloseTo(21, 2);
    expect(contrastRatio(0x777777, 0x777777)).toBeCloseTo(1, 6);
    expect(contrastRatio(0xffffff, 0x000000)).toBeCloseTo(21, 2);
  });

  it('clears WCAG AA for normal text on every text pair', () => {
    for (const [name, fg, bg] of TEXT_PAIRS) {
      expect(contrastRatio(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('clears WCAG AAA for normal text on every text pair', () => {
    // Held to AAA rather than AA because they all clear it, so a change that
    // quietly halves a ratio fails here instead of passing at AA. The control
    // legend needed brightening from PALETTE.aluminum to reach it — 6.86:1 — and
    // it is the smallest type in the museum, so it is the one that mattered most.
    for (const [name, fg, bg] of TEXT_PAIRS) {
      expect(contrastRatio(fg, bg), name).toBeGreaterThanOrEqual(7);
    }
  });

  it('clears the 3:1 non-text threshold for graphic elements', () => {
    for (const [name, fg, bg] of GRAPHIC_PAIRS) {
      expect(contrastRatio(fg, bg), name).toBeGreaterThanOrEqual(3);
    }
  });

  it('records that amber is NOT distinguishable from the cool ramp by brightness', () => {
    // Recorded rather than asserted away. Amber's relative luminance is 0.483,
    // which sits between coolRamp[1] at 0.409 and coolRamp[2] at 0.610 — so an
    // amber affordance next to an active cool cell differs by hue and almost not at
    // all by brightness, which is exactly the distinction a red-green colour-blind
    // visitor cannot make. No amber value stays amber and escapes that band.
    //
    // The consequence is a design rule, not a palette change: anything amber must
    // carry a second, non-colour cue. Most already do — legends and the engage
    // plate are labelled text. The Music Box cursor was the exception and now
    // stands proud of the grid; see CURSOR_RELIEF and StepGrid.test.js.
    expect(contrastRatio(PALETTE.amber, PALETTE.coolRamp[1])).toBeLessThan(1.5);
    expect(relativeLuminance(PALETTE.amber))
      .toBeGreaterThan(relativeLuminance(PALETTE.coolRamp[1]));
    expect(relativeLuminance(PALETTE.amber))
      .toBeLessThan(relativeLuminance(PALETTE.coolRamp[2]));
  });

  it('keeps an over-budget bar clearly brighter than an in-budget one', () => {
    // The only colour distinction the telemetry strip makes.
    expect(contrastRatio(0xe8f3fa, PALETTE.coolRamp[1])).toBeGreaterThanOrEqual(1.8);
  });

  it('keeps the recessed alcove darker than the wall it is cut into', () => {
    // The alcove reads as a recess only if it is meaningfully darker; measured at
    // roughly 25% in M1 and worth not losing.
    expect(relativeLuminance(PALETTE.concrete))
      .toBeGreaterThan(relativeLuminance(PALETTE.darkTrim) * 4);
  });
});
