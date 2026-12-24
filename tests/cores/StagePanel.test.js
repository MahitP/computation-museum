import { describe, it, expect } from 'vitest';
import {
  colourFor, STAGE_KINDS, DATA_WHITE,
} from '../../src/exhibits/gestureMachine/presenter/StagePanel.js';
import { appearanceFor } from '../../src/exhibits/graphics2d/presenter/RasterGrid.js';
import {
  srgbToLinear, linearToSrgb, hexToLinear, luminance, BLOOM_SAFE_LUMINANCE,
} from '../../src/core/DisplayTransform.js';

/** A colourFor result as linear RGB: hex decoded from sRGB, times the intensity. */
const linearOf = ({ hex, intensity }) => hexToLinear(hex).map((c) => c * intensity);
/** The sRGB byte a linear grey is shown as. */
const shownByte = (linear) => Math.round(linearToSrgb(linear) * 255);

describe('StagePanel colourFor — data in sRGB, under the bloom threshold (spec B4, audit-7)', () => {
  it('shows a luma v at 0.06 + 0.87 v/255 of full scale, decoded from sRGB', () => {
    for (const v of [0, 60, 128, 200, 255]) {
      expect(colourFor('grey', v).intensity).toBeCloseTo(srgbToLinear(0.06 + (0.87 * v) / 255), 12);
    }
  });

  it('shows the dark subject (60) darker than the threshold the next panel draws (128)', () => {
    // It displayed at about 148 when 0.08 + 0.92 t was taken as linear.
    expect(shownByte(colourFor('grey', 60).intensity)).toBe(68);
    expect(shownByte(colourFor('grey', 128).intensity)).toBe(127);
  });

  it('rises with the luma it shows', () => {
    let last = -1;
    for (let v = 0; v <= 255; v += 1) {
      const { intensity } = colourFor('grey', v);
      expect(intensity).toBeGreaterThan(last);
      last = intensity;
    }
  });

  it('draws white at DATA_WHITE (0.93 sRGB, linear 0.848), on the rgb path and the fallback', () => {
    expect(DATA_WHITE).toBe(0.93);
    expect(colourFor('rgb', 0).intensity).toBeCloseTo(0.848, 3);
    expect(colourFor('grey', 255).intensity).toBeCloseTo(srgbToLinear(DATA_WHITE), 12);
  });

  it('keeps every value of every stage at or under BLOOM_SAFE_LUMINANCE', () => {
    for (const kind of STAGE_KINDS) {
      for (let v = 0; v <= 255; v += 1) {
        expect(luminance(linearOf(colourFor(kind, v))), `${kind} ${v}`).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
      }
    }
  });
});

describe('RasterGrid appearanceFor — a plotted pixel does not bloom (spec B4)', () => {
  it('keeps every cell value at or under BLOOM_SAFE_LUMINANCE, and the primitive the brightest', () => {
    const lums = [0, 1, 2].map((v) => luminance(linearOf(appearanceFor(v))));
    for (const l of lums) expect(l).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    expect(lums[2]).toBeCloseTo(0.915, 3);
    expect(lums[2]).toBeGreaterThan(lums[1]);
    expect(lums[1]).toBeGreaterThan(lums[0]);
  });
});
