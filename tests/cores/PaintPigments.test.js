import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { PIGMENT_SWATCHES } from '../../src/exhibits/paintStudio/presenter/PaintConsole.js';
import { pigmentColor } from '../../src/exhibits/paintStudio/presenter/PaintCanvas.js';
import {
  srgbToLinear, hexToLinear, displayedLuminance, contrastRatio,
} from '../../src/core/DisplayTransform.js';
import { PALETTE } from '../../src/world/build/Materials.js';

const linearOf = ({ r, g, b }) => [r, g, b].map((c) => srgbToLinear(c / 255));
/** The blank canvas cell: darkTrim, unscaled (PaintCanvas BLANK). */
const BLANK = displayedLuminance(hexToLinear(PALETTE.darkTrim));

describe('Paint Studio pigments (audit-6)', () => {
  it('every swatch reads on the blank canvas at 3:1 or better, through the display transform', () => {
    for (const pigment of PIGMENT_SWATCHES) {
      const ratio = contrastRatio(displayedLuminance(linearOf(pigment)), BLANK);
      expect(ratio, JSON.stringify(pigment)).toBeGreaterThanOrEqual(3);
    }
  });

  it('no longer carries the near-black that is lost on a blank cell', () => {
    const nearBlack = { r: 20, g: 20, b: 20 };
    expect(contrastRatio(displayedLuminance(linearOf(nearBlack)), BLANK)).toBeLessThan(1.5);
    expect(PIGMENT_SWATCHES).not.toContainEqual(nearBlack);
  });

  it('never uses amber, the affordance colour', () => {
    const amber = { r: (PALETTE.amber >> 16) & 255, g: (PALETTE.amber >> 8) & 255, b: PALETTE.amber & 255 };
    expect(PIGMENT_SWATCHES).not.toContainEqual(amber);
  });

  it('decodes pigment bytes as sRGB, so mid grey is linear 0.216, not 0.502', () => {
    const c = pigmentColor({ r: 128, g: 128, b: 128 });
    expect(c).toBeInstanceOf(THREE.Color);
    expect(c.r).toBeCloseTo(srgbToLinear(128 / 255), 9);
    expect(c.r).toBeCloseTo(0.2159, 4);
  });
});
