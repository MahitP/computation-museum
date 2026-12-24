import { rankValue } from './Deck.js';

/**
 * A set of cards that can total itself. It holds no strategy.
 *
 * The negative claim matters as much as the positive one: `Hand` is asked what
 * it is worth and never asked what to do about it. A visitor watching the
 * message light should never see `Hand` initiating anything.
 *
 * Queries are methods rather than getters so the bus records them — reading a
 * property is not a call a Proxy can see, and the Java original spells these as
 * methods anyway.
 */
export class Hand {
  constructor({ cards = [], bet = 0, fromSplit = false } = {}) {
    this._cards = cards.slice();
    this._bet = bet;
    this._fromSplit = fromSplit;
    this._done = false;
  }

  add(card) { this._cards.push(card); return this._cards.length; }
  cards() { return this._cards.map((c) => ({ ...c })); }
  size() { return this._cards.length; }
  bet() { return this._bet; }
  fromSplit() { return this._fromSplit; }
  isDone() { return this._done; }
  finish() { this._done = true; return true; }

  /**
   * Dynamic Ace valuation. Every Ace starts at 11, then demotes to 1 one at a
   * time — only as often as needed to stay under 22. A+A+A+8 walks 41 → 31 → 21
   * and stops, rather than flattening every Ace to 1 and reporting 11.
   */
  total() {
    let total = 0;
    let aces = 0;
    for (const c of this._cards) {
      total += rankValue(c.rank);
      if (c.rank === 'A') aces += 1;
    }
    while (total > 21 && aces > 0) { total -= 10; aces -= 1; }
    return total;
  }

  /** True while an Ace is still being counted as 11 — a soft total. */
  isSoft() {
    let total = 0;
    let aces = 0;
    for (const c of this._cards) {
      total += rankValue(c.rank);
      if (c.rank === 'A') aces += 1;
    }
    while (total > 21 && aces > 0) { total -= 10; aces -= 1; }
    return aces > 0;
  }

  isBust() { return this.total() > 21; }

  /**
   * Marks this hand as one half of a split pair. Both halves must be marked, not
   * just the new one: 21 on either half is an ordinary 21, and paying it 3:2
   * would be a real money error.
   */
  markSplit() { this._fromSplit = true; return true; }

  /** Blackjack is 21 on the opening two cards, and not after a split. */
  isBlackjack() { return this._cards.length === 2 && this.total() === 21 && !this._fromSplit; }

  /** A splittable pair: two cards of equal blackjack value. */
  canSplit() {
    return this._cards.length === 2
      && rankValue(this._cards[0].rank) === rankValue(this._cards[1].rank);
  }

  /** Removes and returns the second card, for `Round` to seed a split hand. */
  releaseSecond() { return this._cards.pop(); }
}
