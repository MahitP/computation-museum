import { Hand } from './Hand.js';

/**
 * One hand of blackjack, advanced one action at a time.
 *
 * `Round` is the only object that talks to all the others, and that is
 * deliberate: it is the coordinator, so the diagram should show a hub here and
 * sparse edges everywhere else. If `Deck` and `Player` ever became adjacent, the
 * shape of the picture would change — which is the whole reason to draw it.
 *
 * Stepping is genuine rather than a replay of a precomputed script. Each
 * `step()` performs exactly one real action — deal a card, take one decision,
 * settle — so the message light traces work as it happens.
 */
export const MAX_HANDS = 4;

export class Round {
  constructor({ deck, dealer, player, bus, stake = 10 }) {
    this._deck = deck;
    this._dealer = dealer;
    this._player = player;
    this._bus = bus;
    this._stake = stake;
    this.reset();
  }

  reset() {
    this._phase = 'bet';
    this._hands = [];
    this._dealerHand = this._bus.observe('Hand', new Hand());
    this._active = 0;
    this._dealt = 0;
    this._outcomes = [];
    return this._phase;
  }

  phase() { return this._phase; }
  hands() { return this._hands; }
  dealerHand() { return this._dealerHand; }
  outcomes() { return this._outcomes.map((o) => ({ ...o })); }

  /** Performs one action. Returns a description of what happened. */
  step() {
    switch (this._phase) {
      case 'bet': return this._bet();
      case 'deal': return this._dealOne();
      case 'player': return this._playerAction();
      case 'dealer': return this._dealerAction();
      case 'settle': return this._settle();
      default: return { action: 'idle', done: true };
    }
  }

  _bet() {
    const stake = this._player.placeBet(this._stake);
    this._hands = [this._bus.observe('Hand', new Hand({ bet: stake }))];
    this._phase = 'deal';
    return { action: 'bet', stake, done: false };
  }

  _dealOne() {
    // Opening deal alternates player, dealer, player, dealer — the real order,
    // because the dealer's second card arriving last is what makes one card
    // face-down and the upcard the only thing a player may reason from.
    const toPlayer = this._dealt % 2 === 0;
    const card = this._deck.deal();
    if (toPlayer) this._hands[0].add(card); else this._dealerHand.add(card);
    this._dealt += 1;
    if (this._dealt >= 4) {
      const naturals = this._hands[0].isBlackjack() || this._dealerHand.isBlackjack();
      this._phase = naturals ? 'settle' : 'player';
    }
    return { action: 'deal', to: toPlayer ? 'player' : 'dealer', card, done: false };
  }

  _playerAction() {
    const hand = this._hands[this._active];

    // A hand left holding one card is the far side of a split, still owed its
    // second card.
    if (hand.size() === 1) {
      const card = this._deck.deal();
      hand.add(card);
      return { action: 'deal', to: 'player', hand: this._active, card, done: false };
    }

    if (hand.isDone() || hand.isBust()) return this._advance();

    const action = this._player.decide(hand, this._dealer.upcard(this._dealerHand));

    if (action === 'split' && this._hands.length < MAX_HANDS) {
      const moved = hand.releaseSecond();
      hand.markSplit();
      const stake = this._player.placeBet(hand.bet());
      const split = this._bus.observe('Hand', new Hand({ cards: [moved], bet: stake, fromSplit: true }));
      this._hands.splice(this._active + 1, 0, split);
      return { action: 'split', hand: this._active, card: moved, done: false };
    }

    if (action === 'hit') {
      const card = this._deck.deal();
      hand.add(card);
      if (hand.isBust()) hand.finish();
      return { action: 'hit', hand: this._active, card, bust: hand.isBust(), done: false };
    }

    hand.finish();
    return this._advance('stand');
  }

  _advance(action = 'next') {
    this._active += 1;
    if (this._active >= this._hands.length) {
      this._active = this._hands.length - 1;
      // Nothing left to resolve if every hand busted — the dealer does not draw
      // to an empty table.
      const live = this._hands.some((h) => !h.isBust());
      this._phase = live ? 'dealer' : 'settle';
    }
    return { action, done: false };
  }

  _dealerAction() {
    const decision = this._dealer.decide(this._dealerHand);
    if (decision === 'hit') {
      const card = this._deck.deal();
      this._dealerHand.add(card);
      return { action: 'hit', to: 'dealer', card, done: false };
    }
    this._phase = 'settle';
    return { action: 'stand', to: 'dealer', done: false };
  }

  _settle() {
    const dealerTotal = this._dealerHand.total();
    const dealerBust = this._dealerHand.isBust();
    const dealerNatural = this._dealerHand.isBlackjack();

    this._outcomes = this._hands.map((hand, i) => {
      const bet = hand.bet();
      const total = hand.total();
      let result;
      if (hand.isBust()) result = 'loss';
      else if (hand.isBlackjack() && !dealerNatural) result = 'blackjack';
      else if (dealerNatural) result = total === 21 ? 'push' : 'loss';
      else if (dealerBust) result = 'win';
      else if (total > dealerTotal) result = 'win';
      else if (total < dealerTotal) result = 'loss';
      else result = 'push';

      // The stake left the player's chips when it was placed, so a push must
      // return it and a win must return it alongside the winnings.
      const payout = result === 'blackjack' ? Math.floor(bet * 2.5)
        : result === 'win' ? bet * 2
          : result === 'push' ? bet : 0;
      if (payout > 0) this._player.collect(payout);
      return { hand: i, total, result, bet, payout };
    });

    this._phase = 'done';
    return { action: 'settle', outcomes: this.outcomes(), dealerTotal, done: true };
  }
}
