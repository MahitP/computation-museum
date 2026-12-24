/**
 * The house's decision logic, and only that.
 *
 * The dealer has no discretion in blackjack — that is what makes it a good
 * exhibit of a policy object. It stands on 17 and hits on 16, and the same rule
 * runs every time regardless of what the player holds.
 *
 * This models S17 (stand on all 17s, hard or soft), which is the rule the source
 * project implements. H17 tables exist; the flag is here so the exhibit can be
 * honest that the choice is a rule variant rather than a law.
 */
export const STAND_ON = 17;

export class Dealer {
  constructor({ hitsSoft17 = false } = {}) {
    this._hitsSoft17 = hitsSoft17;
  }

  /** 'hit' or 'stand', from the hand's total alone. */
  decide(hand) {
    const total = hand.total();
    if (total < STAND_ON) return 'hit';
    if (total === STAND_ON && this._hitsSoft17 && hand.isSoft()) return 'hit';
    return 'stand';
  }

  /** The card the table shows face up. */
  upcard(hand) {
    const cards = hand.cards();
    return cards.length > 0 ? cards[0] : null;
  }
}
