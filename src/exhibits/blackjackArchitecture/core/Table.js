import { Bus } from './Bus.js';
import { Deck } from './Deck.js';
import { Dealer } from './Dealer.js';
import { Player } from './Player.js';
import { Round } from './Round.js';

/**
 * The exhibit-facing aggregator: owns the other five classes, wires them
 * through the bus, and exposes `reset()`/`step()`/`state`/`events`.
 *
 * Wiring is where the architecture is actually decided, so it is worth reading
 * closely. `Round` receives `Deck`, `Dealer` and `Player` — already wrapped — so
 * every call it makes is recorded. Nobody hands `Deck` a reference to `Player`,
 * and because the trace is derived from real invocations rather than written by
 * hand, the absence of that edge in the diagram is evidence rather than a
 * drawing decision.
 */
export const CLASSES = ['Table', 'Round', 'Deck', 'Dealer', 'Player', 'Hand'];

export class Table {
  constructor({ seed = 7, chips = 100, stake = 10 } = {}) {
    this._seed = seed;
    this._chips = chips;
    this._stake = stake;
    this.bus = new Bus();
    this._deck = this.bus.observe('Deck', new Deck({ seed }));
    this._dealer = this.bus.observe('Dealer', new Dealer());
    this._player = this.bus.observe('Player', new Player({ chips }));
    this._round = this.bus.observe('Round', new Round({
      deck: this._deck, dealer: this._dealer, player: this._player, bus: this.bus, stake,
    }));
    this._events = [];
    this._roundIndex = 0;
    this._last = null;
  }

  reset() {
    // Silenced: putting the exhibit back to its start is the museum acting on
    // the program, not the program playing. A visitor pressing reset should see
    // the diagram go dark, then light up as the hand runs — three pre-lit edges
    // from the teardown itself would be traffic they never caused.
    this.bus.reset();
    this.bus.silence(() => {
      this._deck.reset();
      this._player.reset();
      this._round.reset();
    });
    this._events = [];
    this._roundIndex = 0;
    this._last = null;
    return this.state;
  }

  /**
   * Starts the next hand, carrying chips over. The deal lever calls this, and
   * unlike `reset()` it stays recorded: pulling the lever really is `Table`
   * messaging `Round`, and it is the one edge a visitor causes by hand.
   *
   * Only between hands: once the round is settled, or before the opening round has
   * taken its stake. Unguarded, a deal mid-hand reset the round with the stake already
   * taken from the player, so 10 chips silently vanished: 190 at the deal, 200 after
   * the next hand won, where 210 was owed (audit-7). Refused, it records nothing.
   */
  deal() {
    const { phase } = this;
    const unstarted = phase === 'bet' && this._roundIndex === 0;
    if (phase !== 'done' && !unstarted) return { done: false, events: [] };
    this.bus.as('Table', () => this._round.reset());
    this._roundIndex += 1;
    this._last = null;
    const events = this.bus.drain().map((m) => ({ type: 'message', ...m }));
    this._events.push(...events);
    return { done: false, events };
  }

  /**
   * One real action, plus every message it generated. The action events are
   * what the readout narrates; the message events are what the light traces.
   */
  step() {
    if (this.bus.silence(() => this._round.phase()) === 'done') return { done: true, events: [] };
    const action = this.bus.as('Table', () => this._round.step());
    this._last = action;
    const events = this.bus.drain().map((m) => ({ type: 'message', ...m }));
    events.push({ type: 'action', ...action });
    this._events.push(...events);
    return { done: Boolean(action.done), events };
  }

  get events() { return this._events.map((e) => ({ ...e })); }

  /** The round's phase, without building the whole state. Unrecorded, like `state`. */
  get phase() { return this.bus.silence(() => this._round.phase()); }

  get state() {
    return this.bus.silence(() => this._readState());
  }

  _readState() {
    const hands = this._round.hands().map((h, i) => ({
      index: i,
      cards: h.cards(),
      total: h.total(),
      soft: h.isSoft(),
      bust: h.isBust(),
      blackjack: h.isBlackjack(),
      fromSplit: h.fromSplit(),
      done: h.isDone(),
      bet: h.bet(),
    }));
    const dealer = this._round.dealerHand();
    return {
      phase: this._round.phase(),
      roundIndex: this._roundIndex,
      chips: this._player.chips(),
      hands,
      dealer: {
        cards: dealer.cards(),
        total: dealer.total(),
        bust: dealer.isBust(),
        blackjack: dealer.isBlackjack(),
      },
      outcomes: this._round.outcomes(),
      remaining: this._deck.remaining(),
      // Scalar and cached reads: `entries` copies every message since the reset and
      // `edges` used to rebuild a Set from all of them, on every read of the state.
      messageCount: this.bus.count,
      edges: this.bus.edges,
      lastAction: this._last ? { ...this._last } : null,
    };
  }
}
