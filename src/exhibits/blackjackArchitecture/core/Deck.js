/**
 * The card supply, and nothing else.
 *
 * `Deck` knows about cards. It does not know that hands exist, that anyone is
 * betting, or what 21 means. That ignorance is the point the exhibit makes: the
 * diagram should show `Deck` answering `deal` and never reaching further.
 *
 * Shuffling is seeded. Cores may not call `Math.random()` — the same seed must
 * replay the same hand, or the exhibit could not be stepped backwards or
 * reproduced in a test.
 */
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];

/** Blackjack rank values. An Ace is 11 here; demoting it is `Hand`'s job. */
export function rankValue(rank) {
  if (rank === 'A') return 11;
  if (rank === 'K' || rank === 'Q' || rank === 'J') return 10;
  return Number(rank);
}

/**
 * mulberry32 — a small, well-distributed PRNG chosen because it is seven lines
 * of arithmetic a visitor can read, not because it is the strongest available.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Deck {
  constructor({ seed = 1, decks = 1 } = {}) {
    this._seed = seed >>> 0;
    this._decks = Math.max(1, Math.round(decks));
    this.reset();
  }

  reset() {
    this._random = mulberry32(this._seed);
    this._cards = [];
    for (let d = 0; d < this._decks; d += 1) {
      for (const suit of SUITS) for (const rank of RANKS) this._cards.push({ rank, suit });
    }
    this.shuffle();
    return this.remaining();
  }

  /** Fisher–Yates, drawing from the seeded stream. */
  shuffle() {
    for (let i = this._cards.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this._random() * (i + 1));
      const tmp = this._cards[i];
      this._cards[i] = this._cards[j];
      this._cards[j] = tmp;
    }
    return this._cards.length;
  }

  remaining() { return this._cards.length; }

  /** Hands one card off the top. Reshuffles a fresh pack if exhausted. */
  deal() {
    if (this._cards.length === 0) this.reset();
    return this._cards.pop();
  }
}
