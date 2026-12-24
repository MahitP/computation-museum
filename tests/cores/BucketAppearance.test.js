import { describe, it, expect } from 'vitest';
import {
  appearanceForBucket, appearanceForChainSlot, CHAIN_SLOT,
} from '../../src/exhibits/spellChecker/presenter/BucketAppearance.js';
import { PALETTE } from '../../src/world/build/Materials.js';

const AMBER = PALETTE.amber;

describe('appearanceForBucket', () => {
  it('an empty bucket is inert dark trim, not a cool-ramp colour', () => {
    expect(appearanceForBucket(0)).toEqual({ hex: PALETTE.darkTrim, intensity: 1 });
  });

  it('chain length climbs the cool ramp: 1, 2, 3+ are each distinct', () => {
    const one = appearanceForBucket(1);
    const two = appearanceForBucket(2);
    const three = appearanceForBucket(3);
    const many = appearanceForBucket(9);
    expect(new Set([one.hex, two.hex, three.hex]).size).toBe(3);
    expect(three).toEqual(many); // clamps rather than growing unboundedly
    expect(one.intensity).toBeLessThan(two.intensity);
    expect(two.intensity).toBeLessThan(three.intensity);
  });

  it('never returns amber, at any chain length', () => {
    for (const length of [0, 1, 2, 3, 10]) {
      expect(appearanceForBucket(length).hex).not.toBe(AMBER);
      expect(appearanceForBucket(length, { focused: true }).hex).not.toBe(AMBER);
    }
  });

  it('focusing a bucket boosts intensity without changing its hue', () => {
    const plain = appearanceForBucket(2);
    const focused = appearanceForBucket(2, { focused: true });
    expect(focused.hex).toBe(plain.hex);
    expect(focused.intensity).toBeGreaterThan(plain.intensity);
  });
});

describe('appearanceForChainSlot', () => {
  it('every slot kind resolves to a distinct, non-amber appearance', () => {
    const kinds = Object.values(CHAIN_SLOT);
    const appearances = kinds.map((kind) => appearanceForChainSlot(kind));
    for (const a of appearances) expect(a.hex).not.toBe(AMBER);
    // At least the reserved states read as visually distinct from each other.
    const signatures = new Set(appearances.map((a) => `${a.hex}:${a.intensity}`));
    expect(signatures.size).toBe(kinds.length);
  });

  it('an unrecognised kind falls back to the settled appearance', () => {
    expect(appearanceForChainSlot('nonsense')).toEqual(appearanceForChainSlot(CHAIN_SLOT.SETTLED));
  });

  it('a probing slot is the brightest — it is the one currently under scrutiny', () => {
    const probing = appearanceForChainSlot(CHAIN_SLOT.PROBING);
    const settled = appearanceForChainSlot(CHAIN_SLOT.SETTLED);
    const miss = appearanceForChainSlot(CHAIN_SLOT.MISS);
    expect(probing.intensity).toBeGreaterThan(settled.intensity);
    expect(probing.intensity).toBeGreaterThan(miss.intensity);
  });
});
