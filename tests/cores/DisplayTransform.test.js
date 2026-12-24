import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  EXPOSURE, BLOOM, BLOOM_SAFE_LUMINANCE, GRADE, VIGNETTE, DITHER_LSB,
  srgbToLinear, linearToSrgb, hexToLinear, neutralToneMap, grade, luminance,
  displayedLuminance, contrastRatio, bloomSafeScale,
} from '../../src/core/DisplayTransform.js';
import { PALETTE } from '../../src/world/build/Materials.js';

describe('neutralToneMap (Khronos Neutral without its black offset)', () => {
  it('passes any colour under the compression knee unchanged, darks included', () => {
    // This is the property the whole tone-mapping decision rests on: an authored
    // colour arrives on screen as itself. Khronos' black offset would take
    // graphite (0.018 linear) to 0.002, a pure black.
    for (const c of [[0.5, 0.5, 0.5], [0.3, 0.05, 0.2], [0.018, 0.02, 0.024], [0, 0, 0]]) {
      expect(neutralToneMap(c)).toEqual(c);
    }
  });

  it('compresses an overbright grey below 1 and keeps it grey', () => {
    const out = neutralToneMap([2, 2, 2]);
    expect(out[0]).toBeLessThan(1);
    expect(out[0]).toBeCloseTo(1 - 0.0576 / (2 + 0.24 - 0.76), 12);
    expect(out[1]).toBe(out[0]);
    expect(out[2]).toBe(out[0]);
  });

  it('desaturates a compressed colour toward its new peak', () => {
    const before = [3, 0.5, 0.2];
    const after = neutralToneMap(before);
    expect(Math.max(...after)).toBeLessThan(1);
    // Ratio of smallest to largest channel rises: the hue is pulled toward white.
    expect(after[2] / after[0]).toBeGreaterThan(before[2] / before[0]);
  });

  it('is monotonic in exposure', () => {
    const lum = (e) => luminance(neutralToneMap([0.6, 0.5, 0.4], e));
    expect(lum(0.8)).toBeLessThan(lum(1));
    expect(lum(1)).toBeLessThan(lum(1.5));
    expect(EXPOSURE).toBe(1);
  });
});

describe('sRGB transfer', () => {
  it('round-trips every channel value to within 1e-9', () => {
    for (let i = 0; i <= 1000; i += 1) {
      const v = i / 1000;
      expect(Math.abs(linearToSrgb(srgbToLinear(v)) - v)).toBeLessThan(1e-9);
      expect(Math.abs(srgbToLinear(linearToSrgb(v)) - v)).toBeLessThan(1e-9);
    }
  });

  it('decodes a hex colour exactly as three.js does', () => {
    // Shared constants are only useful if they agree with the renderer: THREE.Color
    // stores the linear working-space value of an sRGB hex.
    for (const hex of [PALETTE.concrete, PALETTE.amber, ...PALETTE.coolRamp, 0x000000, 0xffffff]) {
      const c = new THREE.Color(hex);
      const [r, g, b] = hexToLinear(hex);
      expect(r).toBeCloseTo(c.r, 9);
      expect(g).toBeCloseTo(c.g, 9);
      expect(b).toBeCloseTo(c.b, 9);
    }
  });
});

describe('displayed luminance and contrast', () => {
  it('shows an authored white as a bright but compressed white', () => {
    // Neutral's shoulder takes 1.0 to about 0.87 linear (sRGB 240), the grade a
    // touch less; it is no longer ACES's 0.78 (#e4e4e4).
    const l = displayedLuminance(hexToLinear(0xffffff));
    expect(l).toBeGreaterThan(0.85);
    expect(l).toBeLessThan(0.93);
  });

  it('uses the Rec. 709 weights, which sum to 1', () => {
    expect(luminance([1, 1, 1])).toBeCloseTo(1, 12);
    expect(luminance([0, 1, 0])).toBe(0.7152);
  });

  it('computes the WCAG contrast ratio symmetrically', () => {
    expect(contrastRatio(1, 0)).toBeCloseTo(21, 12);
    expect(contrastRatio(0.2, 0.6)).toBe(contrastRatio(0.6, 0.2));
    expect(contrastRatio(0.3, 0.3)).toBe(1);
  });

  it('grades with gain on the light end and lift on the dark end', () => {
    expect(grade([0, 0, 0])).toEqual([...GRADE.lift]);
    expect(grade([1, 1, 1])).toEqual([...GRADE.gain]);
  });
});

describe('bloomSafeScale', () => {
  it('clamps the pale cool ramp so emissive text cannot cross the bloom-safe line', () => {
    // coolRamp[2] is the palest data colour; at the 1.6 emissive multiplier it
    // would reach L 0.98, past the safe line, so the scale is cut to 0.95 / 0.610.
    const lin = hexToLinear(PALETTE.coolRamp[2]);
    const k = bloomSafeScale(lin, 1.6);
    expect(k).toBeCloseTo(1.557, 3);
    expect(luminance(lin.map((v) => v * k))).toBeCloseTo(BLOOM_SAFE_LUMINANCE, 9);
  });

  it('leaves the multiplier alone when there is headroom', () => {
    expect(bloomSafeScale(hexToLinear(PALETTE.coolRamp[0]), 1.2)).toBe(1.2);
  });

  it('does not divide by zero on black', () => {
    expect(bloomSafeScale([0, 0, 0], 2)).toBe(2);
  });
});

describe('shared constants', () => {
  it('keeps the bloom-safe line under the threshold by the smoothstep margin', () => {
    expect(BLOOM_SAFE_LUMINANCE).toBeLessThan(BLOOM.threshold);
    expect(BLOOM).toEqual({ threshold: 1.05, smooth: 0.2, strength: 0.3, radius: 0.55 });
  });

  it('keeps the vignette multiplicative and the dither at one LSB', () => {
    expect(VIGNETTE.amount).toBeGreaterThan(0);
    expect(VIGNETTE.amount).toBeLessThan(0.5);
    expect(VIGNETTE.inner).toBeLessThan(VIGNETTE.outer);
    expect(DITHER_LSB).toBe(1 / 255);
  });

  it('freezes the constants the shader is built from', () => {
    expect(Object.isFrozen(BLOOM)).toBe(true);
    expect(Object.isFrozen(GRADE.lift)).toBe(true);
    expect(Object.isFrozen(VIGNETTE)).toBe(true);
  });
});
