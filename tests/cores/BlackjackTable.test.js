import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Seat } from '../../src/exhibits/blackjackTable/core/Seat.js';
import { Deck } from '../../src/exhibits/blackjackArchitecture/core/Deck.js';
import { Hand } from '../../src/exhibits/blackjackArchitecture/core/Hand.js';

const CORE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src/exhibits/blackjackTable/core');

/** Steps until the visitor is asked to act, or the round settles without them. */
function toPlayerTurn(seat, guard = 40) {
  let n = 0;
  while (seat.state.phase !== 'player' && seat.state.phase !== 'done' && n < guard) {
    seat.step();
    n += 1;
  }
  return seat.state;
}

/** Steps the automatic phases to settlement. */
function settle(seat, guard = 60) {
  let n = 0;
  while (!seat.step().done && n < guard) n += 1;
  return seat.state;
}

/** A seat whose first decision point is reachable, searching seeds if needed. */
function seatWithTurn({ from = 1, chips = 200 } = {}) {
  for (let seed = from; seed < from + 60; seed += 1) {
    const seat = new Seat({ seed, chips });
    if (toPlayerTurn(seat).phase === 'player') return seat;
  }
  throw new Error('no seed reached a player turn');
}

describe('Seat — the same logic, a different decider', () => {
  it('exposes the exhibit contract', () => {
    const seat = new Seat();
    expect(typeof seat.reset).toBe('function');
    expect(typeof seat.step).toBe('function');
    expect(seat.state).toBeTypeOf('object');
    expect(Array.isArray(seat.events)).toBe(true);
  });

  it('produces cloneable state and events', () => {
    const seat = seatWithTurn();
    expect(() => structuredClone(seat.state)).not.toThrow();
    expect(() => structuredClone(seat.events)).not.toThrow();
  });

  it('deals four opening cards, alternating player and dealer', () => {
    const seat = new Seat({ seed: 7 });
    toPlayerTurn(seat);
    const s = seat.state;
    expect(s.hand.cards).toHaveLength(2);
    expect(s.dealer.cards).toHaveLength(2);
  });

  it('deals exactly the cards the shared Deck deals, in the same order', () => {
    // The claim this whole exhibit rests on: it is not a second implementation.
    const deck = new Deck({ seed: 7 });
    const expected = [deck.deal(), deck.deal(), deck.deal(), deck.deal()];
    const seat = new Seat({ seed: 7 });
    toPlayerTurn(seat);
    const s = seat.state;
    // Alternating: player, dealer, player, dealer.
    expect(s.hand.cards[0]).toEqual(expected[0]);
    expect(s.dealer.cards[0]).toEqual(expected[1]);
    expect(s.hand.cards[1]).toEqual(expected[2]);
    expect(s.dealer.cards[1]).toEqual(expected[3]);
  });

  it('stops and waits for the visitor rather than deciding for them', () => {
    const seat = seatWithTurn();
    expect(seat.state.canAct).toBe(true);
    const before = seat.state.hand.cards.length;
    // Stepping in the player phase must change nothing. Deciding here would be
    // the one behaviour that defeats the exhibit.
    for (let i = 0; i < 10; i += 1) seat.step();
    expect(seat.state.phase).toBe('player');
    expect(seat.state.hand.cards).toHaveLength(before);
  });

  it('obeys hit', () => {
    const seat = seatWithTurn();
    const before = seat.state.hand.cards.length;
    seat.hit();
    expect(seat.state.hand.cards).toHaveLength(before + 1);
  });

  it('obeys stand, and hands over to the dealer', () => {
    const seat = seatWithTurn();
    seat.stand();
    expect(seat.state.phase).toBe('dealer');
    expect(seat.state.canAct).toBe(false);
  });

  it('ignores hit and stand outside the visitor\'s turn', () => {
    const seat = new Seat({ seed: 7 });
    expect(seat.state.phase).toBe('bet');
    expect(seat.hit().events).toHaveLength(0);
    expect(seat.stand().events).toHaveLength(0);
    expect(seat.state.hand.cards).toHaveLength(0);
  });

  it('ends the visitor\'s turn on a bust', () => {
    // Hit until bust, which basic strategy would never do — the point being that
    // the visitor may.
    const seat = seatWithTurn();
    let guard = 0;
    while (seat.state.phase === 'player' && guard < 12) { seat.hit(); guard += 1; }
    if (seat.state.hand.bust) {
      expect(seat.state.phase).not.toBe('player');
      settle(seat);
      expect(seat.state.outcome).toBe('loss');
      expect(seat.state.payout).toBe(0);
    }
    expect(seat.state.hand.total).toBeGreaterThan(0);
  });

  it('keeps the dealer standing on 17 — the shared Dealer, unchanged', () => {
    const seat = new Seat({ seed: 3, chips: 200 });
    toPlayerTurn(seat);
    if (seat.state.phase === 'player') seat.stand();
    settle(seat);
    const dealerTotal = seat.state.dealer.total;
    // Either the dealer reached 17+ or it went bust reaching for it. It can never
    // have stopped below 17.
    expect(dealerTotal >= 17 || dealerTotal > 21).toBe(true);
  });

  it('conceals the hole card until the visitor is done', () => {
    const seat = seatWithTurn();
    expect(seat.state.dealer.concealed).toBe(true);
    expect(seat.state.dealer.upcard).not.toBeNull();
    seat.stand();
    expect(seat.state.dealer.concealed).toBe(false);
  });

  it('pays a natural at 3:2 and settles the chips', () => {
    const seat = new Seat({ seed: 7, chips: 100 });
    settle(seat);
    expect(seat.state.outcome).toBe('blackjack');
    expect(seat.state.payout).toBe(25); // 10 stake back plus 15
    expect(seat.state.chips).toBe(115);
  });

  it('debits the stake when the round opens', () => {
    const seat = new Seat({ seed: 11, chips: 100 });
    seat.step(); // bet
    expect(seat.state.chips).toBe(90);
    expect(seat.state.hand.bet).toBe(10);
  });

  it('returns the stake on a push', () => {
    for (let seed = 1; seed < 120; seed += 1) {
      const seat = new Seat({ seed, chips: 200 });
      toPlayerTurn(seat);
      if (seat.state.phase === 'player') seat.stand();
      settle(seat);
      if (seat.state.outcome === 'push') {
        expect(seat.state.payout).toBe(seat.state.hand.bet);
        expect(seat.state.chips).toBe(200);
        return;
      }
    }
    throw new Error('no push found in 120 seeds');
  });

  it('carries chips across rounds and never goes negative', () => {
    const seat = new Seat({ seed: 9, chips: 300 });
    for (let r = 0; r < 10; r += 1) {
      toPlayerTurn(seat);
      if (seat.state.phase === 'player') seat.stand();
      settle(seat);
      seat.deal();
    }
    expect(Number.isInteger(seat.state.chips)).toBe(true);
    expect(seat.state.chips).toBeGreaterThanOrEqual(0);
  });

  it('is deterministic under a seed, given the same decisions', () => {
    const run = () => {
      const seat = new Seat({ seed: 21, chips: 200 });
      toPlayerTurn(seat);
      if (seat.state.phase === 'player') seat.hit();
      if (seat.state.phase === 'player') seat.stand();
      settle(seat);
      return seat.state;
    };
    expect(run()).toEqual(run());
  });

  it('reset returns to a fresh seat', () => {
    const seat = new Seat({ seed: 7, chips: 100 });
    settle(seat);
    seat.reset();
    const s = seat.state;
    expect(s.chips).toBe(100);
    expect(s.hand.cards).toHaveLength(0);
    expect(s.outcome).toBeNull();
  });

  it('values Aces with the shared Hand, not a local copy of the rule', () => {
    // Cross-check the imported Hand against the seat's own reported totals.
    const shared = new Hand({ cards: [{ rank: 'A', suit: 'spades' }, { rank: 'A', suit: 'hearts' }] });
    expect(shared.total()).toBe(12);
    const seat = seatWithTurn();
    const s = seat.state.hand;
    const recomputed = new Hand({ cards: s.cards });
    expect(recomputed.total()).toBe(s.total);
    expect(recomputed.isSoft()).toBe(s.soft);
  });
});

describe('architectural guard: the table declares no cards of its own', () => {
  it('imports Deck, Hand and Dealer from the architecture wing', () => {
    const src = readFileSync(join(CORE_DIR, 'Seat.js'), 'utf8');
    for (const name of ['Deck', 'Hand', 'Dealer']) {
      expect(src).toMatch(
        new RegExp(`import \\{ ${name} \\} from '\\.\\./\\.\\./blackjackArchitecture/core/${name}\\.js'`),
      );
    }
  });

  it('defines no Deck, Hand or Dealer anywhere in its core', () => {
    // A copy would leave the exhibit looking identical from the outside while
    // making its entire claim false, so this is asserted rather than trusted.
    for (const file of readdirSync(CORE_DIR)) {
      const code = readFileSync(join(CORE_DIR, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
      for (const name of ['Deck', 'Hand', 'Dealer']) {
        expect(code, `${file} declares its own ${name}`)
          .not.toMatch(new RegExp(`class\\s+${name}\\b`));
      }
      expect(code, `${file} reimplements the shuffle`).not.toMatch(/mulberry32|Math\s*\.\s*random/);
      expect(code, `${file} reimplements Ace demotion`).not.toMatch(/total\s*-=\s*10/);
    }
  });

  it('keeps its core to a single file — there is nothing else to write', () => {
    expect(readdirSync(CORE_DIR)).toEqual(['Seat.js']);
  });
});

describe('Seat — [D] only between hands', () => {
  it('refuses a deal during the auto-dealt first hand, keeping the stake (seed 19: 190 stayed 190)', () => {
    const seat = new Seat({ seed: 19, chips: 200 });
    const s = toPlayerTurn(seat);
    expect(s.phase).toBe('player');
    expect(s.chips).toBe(190);
    expect(seat.deal()).toEqual({ done: false, events: [] });
    seat.step();
    const after = seat.state;
    expect(after.phase).toBe('player');
    expect(after.chips).toBe(190);
    expect(after.remaining).toBe(s.remaining);
    expect(after.hand.bet).toBe(10);
  });

  it('refuses a deal while the dealer draws, and deals once the round is done', () => {
    const seat = seatWithTurn();
    seat.stand();
    expect(seat.state.phase).toBe('dealer');
    expect(seat.deal().events).toEqual([]);
    settle(seat);
    expect(seat.state.phase).toBe('done');
    expect(seat.deal().events).toEqual([{ type: 'round', index: 1 }]);
    expect(seat.state.phase).toBe('bet');
    // A second press before the stake is taken is not a second round.
    expect(seat.deal().events).toEqual([]);
    expect(seat.state.roundIndex).toBe(1);
  });

  it('still deals before the opening stake is taken', () => {
    const seat = new Seat({ seed: 4, chips: 200 });
    expect(seat.deal().events).toEqual([{ type: 'round', index: 1 }]);
    expect(seat.state.chips).toBe(200);
  });

  it('phase and canAct agree with state', () => {
    const seat = new Seat({ seed: 11 });
    for (let i = 0; i < 12; i += 1) {
      expect(seat.phase).toBe(seat.state.phase);
      expect(seat.canAct).toBe(seat.state.canAct);
      seat.step();
    }
  });
});
