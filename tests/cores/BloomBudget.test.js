import { describe, it, expect } from 'vitest';
import {
  BLOOM, BLOOM_SAFE_LUMINANCE, hexToLinear, luminance, srgbToLinear,
} from '../../src/core/DisplayTransform.js';
import { PALETTE, AMBER_EMISSIVE_INTENSITY } from '../../src/world/build/Materials.js';
import { ENGAGE_PEAK_EMISSIVE } from '../../src/ui3d/EngagePlate.js';
import { TILE_STATE, appearanceFor as mazeAppearance } from '../../src/exhibits/mazeExplorer/presenter/TileStateMapper.js';
import {
  CHAIN_SLOT, appearanceForBucket, appearanceForChainSlot,
} from '../../src/exhibits/spellChecker/presenter/BucketAppearance.js';
import { tileSrgb } from '../../src/exhibits/game2048/presenter/TileAppearance.js';
import { CELL_APPEARANCE } from '../../src/exhibits/graphics2d/presenter/RasterGrid.js';
import { APPEARANCE as RACE_APPEARANCE } from '../../src/exhibits/structureRace/presenter/RaceTrack.js';

/**
 * The museum's bloom budget, in one place (spec B4 item 7).
 *
 * UnrealBloomPass keeps what is over BLOOM.threshold (1.05 linear luminance),
 * ramping in across BLOOM.smooth (0.2). Algorithm state (maze tiles, hash
 * buckets, chain slots, 2048 tiles, raster pixels, race lights) is data a
 * visitor reads cell by cell, so none of it may bloom: a halo spreads over the
 * gaps that make the cells countable. Each is held at or under
 * BLOOM_SAFE_LUMINANCE (0.95), the threshold less a 0.1 margin, so a value on
 * the limit is still clear of the smoothstep's lower edge.
 *
 * Amber is the opposite case twice over. The alcove reveal strips are the
 * museum's "this responds to you" signal and must glow; the engage plate is
 * amber too but carries dark lettering, and bloom over that would take its
 * contrast to about 2:1, so it must not.
 *
 * Every presenter applies these the same way: `color.setHex(hex)` (sRGB to
 * linear) times the intensity, on unlit materials, so the product's luminance
 * is what reaches the high pass. 2048 is the exception and scales the sRGB
 * bytes instead (`tileSrgb`, set with SRGBColorSpace), so it is decoded first.
 */

const lum = ({ hex, intensity }) => luminance(hexToLinear(hex)) * intensity;

describe('bloom budget: algorithm state never blooms', () => {
  it('holds every maze tile state at or under the safe luminance', () => {
    for (const state of Object.values(TILE_STATE)) {
      expect(lum(mazeAppearance(state)), state).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    }
  });

  it('orders the maze visited < frontier < path, with the path 1.5 times the frontier', () => {
    const visited = lum(mazeAppearance(TILE_STATE.VISITED));
    const frontier = lum(mazeAppearance(TILE_STATE.FRONTIER));
    const path = lum(mazeAppearance(TILE_STATE.PATH));
    expect(visited).toBeLessThan(frontier);
    expect(frontier).toBeLessThan(path);
    expect(path / frontier).toBeGreaterThanOrEqual(1.5);
  });

  it('holds every bucket tier, 0 to 9 words, focused or not', () => {
    for (let chain = 0; chain <= 9; chain += 1) {
      for (const focused of [false, true]) {
        expect(lum(appearanceForBucket(chain, { focused })), `${chain} focused ${focused}`)
          .toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
      }
    }
  });

  it('holds every chain slot', () => {
    for (const kind of Object.values(CHAIN_SLOT)) {
      expect(lum(appearanceForChainSlot(kind)), kind).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    }
  });

  it('holds every 2048 value, from the empty cell to 2^17, on its sRGB-scaled bytes', () => {
    for (let k = 0; k <= 17; k += 1) {
      const value = k === 0 ? 0 : 2 ** k;
      const linear = tileSrgb(value).map(srgbToLinear);
      expect(luminance(linear), String(value)).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    }
  });

  it('holds every raster pixel and every race light', () => {
    for (const [value, appearance] of Object.entries(CELL_APPEARANCE)) {
      expect(lum(appearance), `pixel ${value}`).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    }
    for (const [name, appearance] of Object.entries(RACE_APPEARANCE)) {
      expect(lum(appearance), `race ${name}`).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    }
  });

  it('keeps the safe luminance clear of the high pass', () => {
    expect(BLOOM_SAFE_LUMINANCE).toBeLessThanOrEqual(BLOOM.threshold - 0.1 + 1e-12);
  });
});

describe('bloom budget: amber', () => {
  const amber = luminance(hexToLinear(PALETTE.amber));

  it('makes the alcove reveal strips glow, past the middle of the threshold ramp', () => {
    expect(amber * AMBER_EMISSIVE_INTENSITY).toBeGreaterThanOrEqual(BLOOM.threshold + BLOOM.smooth / 2);
  });

  it('keeps the engage plate under the threshold with 0.1 to spare for the light it catches', () => {
    expect(amber * ENGAGE_PEAK_EMISSIVE + 0.1).toBeLessThan(BLOOM.threshold);
  });
});
