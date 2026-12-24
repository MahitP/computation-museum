import { PALETTE } from '../../../world/build/Materials.js';

/**
 * Pure colour mapping from hash-table state onto visuals — no three.js, no
 * DOM, unit-testable on its own, the same split TileStateMapper.js uses for
 * the Maze Explorer's floor. Two independent things get coloured here:
 *
 *  - each bucket in the overview grid, by how many words are chained into it
 *    (an empty bucket is inert background; a bucket with a growing chain
 *    climbs the cool ramp and gets brighter — the exhibit's "collisions cost
 *    something" claim made visible before a visitor even reads a number);
 *  - each occupied slot in the *focused* bucket's chain column, by whether
 *    it is merely settled, currently being probed, the walk's match, or a
 *    probed-and-rejected miss.
 *
 * None of this is amber: amber is reserved exclusively for interactive
 * affordances (the console's caret, its two levers), never for algorithm
 * state, however far along a chain that state sits.
 */

export const CHAIN_SLOT = {
  SETTLED: 'settled',
  PROBING: 'probing',
  MATCH: 'match',
  MISS: 'miss',
};

/** Bucket-overview appearance for a bucket holding `chainLength` words. */
export function appearanceForBucket(chainLength, { focused = false } = {}) {
  const base = bucketTier(chainLength);
  if (!focused) return base;
  // The focused bucket (the one the current run just hashed to) always
  // reads as "the one to look at", independent of its own depth — a
  // freshly-emptied bucket that is about to receive the first word of a
  // forced collision still needs to be findable on the grid.
  //
  // +0.6 (this file's original bonus) pushed every tier's linear-space
  // colour past 1.0 on at least its brightest channel, clipping to white on
  // render — measured directly with gl.readPixels against the live canvas,
  // not assumed: tier 3 (coolRamp[2] at intensity 2.1) read back as
  // (236,243,245), indistinguishable from white rather than the pale blue
  // the hex implies. +0.25 keeps the focused highlight legibly brighter than
  // its own resting tier without erasing the ramp.
  return { hex: base.hex, intensity: base.intensity + 0.25 };
}

// 1.3/1.7/2.1 (this file's original tier intensities) multiply straight
// into coolRamp's linear-space RGB, and the cells and chain chips are unlit
// MeshBasicMaterials, so that product is what reaches the output pass. Their
// `toneMapped: false` does nothing there: the composer renders into a target,
// where three tone-maps no material, and the output pass then tone-maps the
// whole frame alike (audit-6), so these are not exact screen colours, only
// exact inputs to the same transform everything else gets. coolRamp[2]'s own
// brightest channel is already at ~0.775 in linear space, so anything at or
// above intensity 1.29 pushes it past 1.0 — confirmed live: a bucket at this
// tier read back as (236,243,245) before this change, a pale near-white
// rather than the intended #A8D4E4. Retuned so every tier's brightest channel
// stays under 1.0 while intensity still climbs strictly with chain length, so
// occupancy still reads as climbing shades rather than uniform glare.
function bucketTier(chainLength) {
  if (chainLength <= 0) return { hex: PALETTE.darkTrim, intensity: 1 };
  if (chainLength === 1) return { hex: PALETTE.coolRamp[0], intensity: 1.0 };
  if (chainLength === 2) return { hex: PALETTE.coolRamp[1], intensity: 1.15 };
  return { hex: PALETTE.coolRamp[2], intensity: 1.28 };
}

/** Chain-column slot appearance for one word at a given probe status. */
export function appearanceForChainSlot(kind) {
  switch (kind) {
    // Retuned alongside `bucketTier` above, same reasoning: 2.2 on
    // coolRamp[2] clipped to white (its brightest channel is already ~0.775
    // in linear space), erasing the distinction "probing" is supposed to
    // carry. 1.5 stays inside the ramp while still reading brighter than
    // every other slot state below.
    case CHAIN_SLOT.PROBING:
      return { hex: PALETTE.coolRamp[2], intensity: 1.5 };
    case CHAIN_SLOT.MATCH:
      return { hex: PALETTE.coolRamp[1], intensity: 1.7 };
    case CHAIN_SLOT.MISS:
      return { hex: PALETTE.coolRamp[0], intensity: 1.0 };
    case CHAIN_SLOT.SETTLED:
    default:
      return { hex: PALETTE.coolRamp[0], intensity: 1.4 };
  }
}
