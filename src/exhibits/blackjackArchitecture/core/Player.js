/**
 * The seat: chips, stakes, and the decision of what to do with a hand.
 *
 * Strategy lives here rather than in `Hand` because a hand is a fact and a
 * decision is a judgement. The split is the exhibit's clearest boundary, and it
 * is visible in the trace — `Player` asks `Hand` for a total, never the reverse.
 *
 * The policy below is real basic strategy for hard and soft totals, not a
 * placeholder: pairs of Aces and 8s split, small totals always hit, and the
 * 12–16 band is decided by the dealer's upcard rather than by a fixed threshold.
 */
export class Player {
  constructor({ chips = 100 } = {}) {
    this._startingChips = chips;
    this._chips = chips;
  }

  reset() { this._chips = this._startingChips; return this._chips; }
  chips() { return this._chips; }

  /** Debits the stake. Returns the amount actually committed. */
  placeBet(amount) {
    const stake = Math.max(0, Math.min(amount, this._chips));
    this._chips -= stake;
    return stake;
  }

  /** Credits a settled hand. The stake was already debited when it was placed. */
  collect(amount) {
    this._chips += Math.max(0, amount);
    return this._chips;
  }

  /**
   * 'hit', 'stand', or 'split'. Takes the dealer's upcard because that is the
   * only information a player legitimately has.
   */
  decide(hand, upcard) {
    if (hand.canSplit() && this._canAffordSplit(hand)) {
      const rank = hand.cards()[0].rank;
      if (rank === 'A' || rank === '8') return 'split';
    }
    const total = hand.total();
    if (total >= 21) return 'stand';
    if (hand.isSoft()) return total <= 17 ? 'hit' : 'stand';
    if (total <= 11) return 'hit';
    if (total >= 17) return 'stand';
    // 12–16: stand and let the dealer break when the dealer is weak (2–6),
    // otherwise take the card.
    const up = upcard ? this._upValue(upcard.rank) : 10;
    return up >= 7 ? 'hit' : 'stand';
  }

  _canAffordSplit(hand) { return this._chips >= hand.bet(); }

  _upValue(rank) {
    if (rank === 'A') return 11;
    if (rank === 'K' || rank === 'Q' || rank === 'J') return 10;
    return Number(rank);
  }
}
