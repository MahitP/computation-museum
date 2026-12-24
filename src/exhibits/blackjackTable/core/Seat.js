import { Deck } from '../../blackjackArchitecture/core/Deck.js';
import { Hand } from '../../blackjackArchitecture/core/Hand.js';
import { Dealer } from '../../blackjackArchitecture/core/Dealer.js';

/**
 * A blackjack seat the visitor plays, on the museum's own cards.
 *
 * The point of this exhibit is that there is no second implementation. `Deck`,
 * `Hand` and `Dealer` are imported from the Software Architecture wing's cores —
 * the same files whose message traffic is drawn upstairs, the same seeded shuffle,
 * the same dynamic Ace valuation, the same stand-on-17. What changes is only who
 * decides: upstairs `Player` applies basic strategy, here a person does.
 *
 * That is why this file is short, and why a guard test asserts it declares no
 * `Deck`, `Hand` or `Dealer` of its own. A copy would make the claim false while
 * looking identical from the outside.
 *
 * Scope, stated plainly: this table takes **hit** and **stand**. Splitting and
 * dynamic Ace revaluation across split hands are modelled upstairs by `Round`,
 * which owns that logic; reimplementing it here would be exactly the duplication
 * the exhibit exists to avoid.
 */
export class Seat {
  constructor({ seed = 7, chips = 100, stake = 10 } = {}) {
    this._seed = seed;
    this._startingChips = chips;
    this._stake = stake;
    this.deck = new Deck({ seed });
    this.dealer = new Dealer();
    this.reset();
  }

  reset() {
    this.deck.reset();
    this._chips = this._startingChips;
    this._events = [];
    this._roundIndex = 0;
    this._startRound();
    return this.state;
  }

  _startRound() {
    this._phase = 'bet';
    this._hand = new Hand();
    this._dealerHand = new Hand();
    this._dealt = 0;
    this._outcome = null;
    this._payout = 0;
  }

  /**
   * Begins the next round, carrying chips over. Only between hands: once a round is
   * settled, or before the opening round has taken its stake.
   *
   * The old guard let any deal through in round 0, so that the very first one worked.
   * But round 0 is the hand the presenter deals by itself on engage, so it is always in
   * progress: [D] during the visitor's first move threw that hand away with the 10
   * chips already staked on it and burned four cards (seed 19: 190 chips, [D], 180,
   * no settlement shown; audit-7).
   */
  deal() {
    const unstarted = this._phase === 'bet' && this._roundIndex === 0;
    if (this._phase !== 'done' && !unstarted) return { done: false, events: [] };
    this._startRound();
    this._roundIndex += 1;
    return this._emit({ type: 'round', index: this._roundIndex });
  }

  /**
   * Advances everything the visitor is not responsible for. In the `player`
   * phase it deliberately does nothing: the whole exhibit is that the next move
   * is theirs, so a step that decided for them would be the one wrong behaviour.
   */
  step() {
    switch (this._phase) {
      case 'bet': return this._bet();
      case 'deal': return this._dealOne();
      case 'player': return { done: false, events: [] };
      case 'dealer': return this._dealerAction();
      case 'settle': return this._settle();
      default: return { done: true, events: [] };
    }
  }

  /** Takes a card. Only legal while it is the visitor's turn. */
  hit() {
    if (this._phase !== 'player') return { done: false, events: [] };
    const card = this.deck.deal();
    this._hand.add(card);
    const bust = this._hand.isBust();
    if (bust) { this._hand.finish(); this._phase = 'settle'; }
    return this._emit({ type: 'hit', card, total: this._hand.total(), bust });
  }

  /** Stops taking cards and hands over to the dealer. */
  stand() {
    if (this._phase !== 'player') return { done: false, events: [] };
    this._hand.finish();
    this._phase = 'dealer';
    return this._emit({ type: 'stand', total: this._hand.total() });
  }

  _bet() {
    const stake = Math.max(0, Math.min(this._stake, this._chips));
    this._chips -= stake;
    this._hand = new Hand({ bet: stake });
    this._phase = 'deal';
    return this._emit({ type: 'bet', stake });
  }

  _dealOne() {
    const toPlayer = this._dealt % 2 === 0;
    const card = this.deck.deal();
    if (toPlayer) this._hand.add(card); else this._dealerHand.add(card);
    this._dealt += 1;
    if (this._dealt >= 4) {
      // A natural on either side ends the round before anyone acts, exactly as
      // upstairs — the visitor is never asked to decide a hand already settled.
      const natural = this._hand.isBlackjack() || this._dealerHand.isBlackjack();
      this._phase = natural ? 'settle' : 'player';
    }
    return this._emit({ type: 'deal', to: toPlayer ? 'player' : 'dealer', card });
  }

  _dealerAction() {
    if (this.dealer.decide(this._dealerHand) === 'hit') {
      const card = this.deck.deal();
      this._dealerHand.add(card);
      return this._emit({ type: 'dealerHit', card, total: this._dealerHand.total() });
    }
    this._phase = 'settle';
    return this._emit({ type: 'dealerStand', total: this._dealerHand.total() });
  }

  _settle() {
    const bet = this._hand.bet();
    const total = this._hand.total();
    const dealerTotal = this._dealerHand.total();
    const dealerNatural = this._dealerHand.isBlackjack();

    if (this._hand.isBust()) this._outcome = 'loss';
    else if (this._hand.isBlackjack() && !dealerNatural) this._outcome = 'blackjack';
    else if (dealerNatural) this._outcome = total === 21 ? 'push' : 'loss';
    else if (this._dealerHand.isBust()) this._outcome = 'win';
    else if (total > dealerTotal) this._outcome = 'win';
    else if (total < dealerTotal) this._outcome = 'loss';
    else this._outcome = 'push';

    // The stake left the chips when it was placed, so a push returns it and a win
    // returns it alongside the winnings.
    this._payout = this._outcome === 'blackjack' ? Math.floor(bet * 2.5)
      : this._outcome === 'win' ? bet * 2
        : this._outcome === 'push' ? bet : 0;
    this._chips += this._payout;
    this._phase = 'done';
    const result = this._emit({
      type: 'settle', outcome: this._outcome, payout: this._payout, dealerTotal,
    });
    return { done: true, events: result.events };
  }

  _emit(event) {
    this._events.push(event);
    return { done: false, events: [event] };
  }

  get events() { return this._events.map((e) => ({ ...e })); }

  // Scalar reads for the presenter's per-step checks. `state` copies both hands' cards
  // into a new object, and the table read it every docked step, waiting or not.

  get phase() { return this._phase; }

  get canAct() { return this._phase === 'player'; }

  get state() {
    return {
      phase: this._phase,
      roundIndex: this._roundIndex,
      chips: this._chips,
      canAct: this._phase === 'player',
      hand: {
        cards: this._hand.cards(),
        total: this._hand.total(),
        soft: this._hand.isSoft(),
        bust: this._hand.isBust(),
        blackjack: this._hand.isBlackjack(),
        bet: this._hand.bet(),
      },
      dealer: {
        cards: this._dealerHand.cards(),
        total: this._dealerHand.total(),
        bust: this._dealerHand.isBust(),
        blackjack: this._dealerHand.isBlackjack(),
        // Before the visitor stands, only the upcard is theirs to reason from.
        upcard: this.dealer.upcard(this._dealerHand),
        concealed: this._phase === 'player' || this._phase === 'deal',
      },
      outcome: this._outcome,
      payout: this._payout,
      remaining: this.deck.remaining(),
    };
  }
}
