/**
 * Which exhibit spotlights occupy the fixed pool of light slots, as data.
 *
 * Each of the 16 exhibits used to parent its own SpotLight inside its sector's
 * group, and only the active sector and its neighbours are visible. So the number
 * of lights three.js collected changed as the visitor walked: depth-1 sets hold
 * 2 (atrium) to 8 (Data Structures) spots. Light count is part of every lit
 * program's key, so the first time each new count appeared, every lit material
 * in view recompiled synchronously, a frame hitch exactly at a doorway.
 *
 * The fix keeps the count constant: a pool of N SpotLights that never changes
 * size while walking, and this function deciding which of the visible exhibits'
 * spots fill it. Two properties keep it from being its own source of popping:
 * - **Stable slots.** A spot that stays selected keeps its slot index, so its
 *   light is not torn down and re-faded just because a neighbour changed.
 * - **Hysteresis.** An incumbent's score is improved by `keepBonus` (metres,
 *   for the distance score Museum uses), so two spots at nearly the same
 *   distance do not trade places every reassignment as the visitor drifts.
 *
 * Lower score is better. Pure: no three.js.
 */

/** The default advantage, in score units, an already-assigned spot has over a newcomer. */
export const KEEP_BONUS = 2;

/**
 * @param {object} args
 * @param {Array<string|null>} [args.previous]  the last assignment, one entry per slot
 * @param {Array<{id: string, score: number}>} args.candidates  lower score = more deserving
 * @param {number} args.size  number of slots
 * @param {number} [args.keepBonus]  subtracted from an incumbent's score
 * @returns {Array<string|null>} exactly `size` entries: an id, or null for an unused slot
 */
export function assignSlots({
  previous = [], candidates = [], size, keepBonus = KEEP_BONUS,
}) {
  const n = Math.max(0, Math.floor(Number.isFinite(size) ? size : 0));
  const prior = Array.isArray(previous) ? previous : [];
  const incumbentSlot = new Map();
  prior.forEach((id, slot) => {
    if (id !== null && id !== undefined && !incumbentSlot.has(id)) incumbentSlot.set(id, slot);
  });

  // One entry per id, at its best score. A NaN score cannot be ranked, so it is
  // not a candidate at all rather than an arbitrary winner or loser.
  const best = new Map();
  candidates.forEach(({ id, score }, order) => {
    if (id === null || id === undefined || Number.isNaN(score)) return;
    const effective = incumbentSlot.has(id) ? score - keepBonus : score;
    const seen = best.get(id);
    if (!seen || effective < seen.effective) best.set(id, { id, effective, order: seen?.order ?? order });
  });

  // Ties: an incumbent beats a newcomer (no churn at equal merit), then the
  // caller's own order decides, so the result never depends on Map iteration.
  const chosen = [...best.values()]
    .sort((a, b) => (a.effective - b.effective)
      || (Number(incumbentSlot.has(b.id)) - Number(incumbentSlot.has(a.id)))
      || (a.order - b.order))
    .slice(0, n);

  const slots = new Array(n).fill(null);
  const newcomers = [];
  for (const entry of chosen) {
    const slot = incumbentSlot.get(entry.id);
    // An incumbent keeps its index if that index still exists after a resize.
    if (slot !== undefined && slot < n && slots[slot] === null) slots[slot] = entry.id;
    else newcomers.push(entry.id);
  }
  // Newcomers, best first, take the freed slots from the lowest index up.
  let cursor = 0;
  for (const id of newcomers) {
    while (slots[cursor] !== null) cursor += 1;
    slots[cursor] = id;
  }
  return slots;
}
