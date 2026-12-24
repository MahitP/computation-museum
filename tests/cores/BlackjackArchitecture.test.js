import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Deck, rankValue } from '../../src/exhibits/blackjackArchitecture/core/Deck.js';
import { Hand } from '../../src/exhibits/blackjackArchitecture/core/Hand.js';
import { Dealer } from '../../src/exhibits/blackjackArchitecture/core/Dealer.js';
import { Player } from '../../src/exhibits/blackjackArchitecture/core/Player.js';
import { Bus } from '../../src/exhibits/blackjackArchitecture/core/Bus.js';
import { Table, CLASSES } from '../../src/exhibits/blackjackArchitecture/core/Table.js';

const CORE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src/exhibits/blackjackArchitecture/core');
const card = (rank, suit = 'spades') => ({ rank, suit });
const handOf = (...ranks) => new Hand({ cards: ranks.map((r) => card(r)) });

/** Plays a table to settlement. Returns the table. */
const play = (opts = {}) => {
  const t = new Table(opts);
  let guard = 0;
  while (!t.step().done && guard < 400) guard += 1;
  return t;
};

describe('Hand — dynamic Ace valuation', () => {
  it('counts an Ace as 11 when it fits', () => {
    expect(handOf('A', 'K').total()).toBe(21);
    expect(handOf('A', '6').total()).toBe(17);
  });

  it('demotes exactly as many Aces as it must, and no more', () => {
    // 11+11+9 = 31, one demotion reaches 21 and the second Ace stays at 11.
    expect(handOf('A', 'A', '9').total()).toBe(21);
    // 11+11+11+8 = 41 → 31 → 21. Flattening every Ace to 1 would report 11.
    expect(handOf('A', 'A', 'A', '8').total()).toBe(21);
    expect(handOf('A', 'A').total()).toBe(12);
  });

  it('does not call a demotable hand bust', () => {
    const h = handOf('A', '9');
    h.add(card('5')); // 11+9+5 = 25 → demote → 15
    expect(h.total()).toBe(15);
    expect(h.isBust()).toBe(false);
  });

  it('is bust when no Ace is left to demote', () => {
    expect(handOf('K', 'Q', '5').isBust()).toBe(true);
    expect(handOf('A', 'K', 'Q', 'J').isBust()).toBe(true); // 1+10+10+10
  });

  it('reports soft only while an Ace is still worth 11', () => {
    expect(handOf('A', '6').isSoft()).toBe(true);
    expect(handOf('A', '6', 'K').isSoft()).toBe(false); // the Ace demoted
    expect(handOf('9', '7').isSoft()).toBe(false);
  });

  it('is blackjack only on two opening cards', () => {
    expect(handOf('A', 'K').isBlackjack()).toBe(true);
    expect(handOf('7', '7', '7').isBlackjack()).toBe(false);
  });

  it('is never blackjack after a split, on either half', () => {
    const h = handOf('A', 'K');
    h.markSplit();
    // 21 on a split hand is an ordinary 21. Paying it 3:2 is a money error.
    expect(h.total()).toBe(21);
    expect(h.isBlackjack()).toBe(false);
  });

  it('splits on equal blackjack value, not equal rank', () => {
    expect(handOf('8', '8').canSplit()).toBe(true);
    expect(handOf('K', 'Q').canSplit()).toBe(true); // both worth 10
    expect(handOf('9', '8').canSplit()).toBe(false);
  });

  it('hands out copies of its cards', () => {
    const h = handOf('A', 'K');
    h.cards()[0].rank = '2';
    expect(h.total()).toBe(21);
  });

  it('decides nothing — it exposes no strategy method', () => {
    const h = handOf('A', 'K');
    for (const name of ['decide', 'shouldHit', 'play', 'strategy', 'act']) {
      expect(h[name]).toBeUndefined();
    }
  });
});

describe('Dealer — a policy with no discretion', () => {
  it('stands on 17 and hits on 16', () => {
    const d = new Dealer();
    expect(d.decide(handOf('K', '7'))).toBe('stand');
    expect(d.decide(handOf('K', '6'))).toBe('hit');
  });

  it('hits every total below 17', () => {
    const d = new Dealer();
    for (const ranks of [['2', '3'], ['5', '6'], ['K', '2'], ['4', '8']]) {
      expect(d.decide(handOf(...ranks))).toBe('hit');
    }
  });

  it('stands on soft 17 under S17, and hits it under the H17 variant', () => {
    expect(new Dealer().decide(handOf('A', '6'))).toBe('stand');
    expect(new Dealer({ hitsSoft17: true }).decide(handOf('A', '6'))).toBe('hit');
    // The variant must not change hard 17.
    expect(new Dealer({ hitsSoft17: true }).decide(handOf('K', '7'))).toBe('stand');
  });

  it('shows the first card as the upcard', () => {
    expect(new Dealer().upcard(handOf('9', 'A')).rank).toBe('9');
    expect(new Dealer().upcard(new Hand())).toBeNull();
  });
});

describe('Deck — the card supply, and nothing else', () => {
  it('builds a full 52-card pack', () => {
    expect(new Deck().remaining()).toBe(52);
    expect(new Deck({ decks: 2 }).remaining()).toBe(104);
  });

  it('deals off the top and shrinks', () => {
    const d = new Deck({ seed: 5 });
    d.deal();
    expect(d.remaining()).toBe(51);
  });

  it('is reproducible from its seed', () => {
    const a = new Deck({ seed: 99 });
    const b = new Deck({ seed: 99 });
    const seq = (d) => Array.from({ length: 20 }, () => { const c = d.deal(); return `${c.rank}${c.suit}`; });
    expect(seq(a)).toEqual(seq(b));
  });

  it('deals a different order under a different seed', () => {
    const seq = (seed) => { const d = new Deck({ seed }); return Array.from({ length: 20 }, () => d.deal().rank).join(''); };
    expect(seq(1)).not.toBe(seq(2));
  });

  it('shuffles rather than dealing in pack order', () => {
    const d = new Deck({ seed: 3 });
    const dealt = Array.from({ length: 13 }, () => d.deal().rank);
    expect(dealt.join('')).not.toBe('KQJ109876543A2');
  });

  it('reshuffles a fresh pack when exhausted rather than dealing undefined', () => {
    const d = new Deck({ seed: 4 });
    for (let i = 0; i < 52; i += 1) d.deal();
    expect(d.remaining()).toBe(0);
    const next = d.deal();
    expect(next).toBeDefined();
    expect(next.rank).toBeDefined();
  });

  it('values ranks per blackjack, Ace high before demotion', () => {
    expect(rankValue('A')).toBe(11);
    expect(rankValue('K')).toBe(10);
    expect(rankValue('10')).toBe(10);
    expect(rankValue('7')).toBe(7);
  });

  it('knows nothing about hands, players or scoring', () => {
    const d = new Deck();
    for (const name of ['score', 'total', 'player', 'hand', 'settle']) expect(d[name]).toBeUndefined();
  });

  it('uses no Math.random anywhere in the core', () => {
    // Determinism is a hard requirement: the exhibit replays hands, and a test
    // cannot pin a hand that is drawn from an unseeded source.
    for (const file of readdirSync(CORE_DIR)) {
      // Strip comments first. Prose explaining the rule is not a breach of it,
      // and a scan that cannot tell the difference would push the explanation
      // out of the file to stay green.
      const code = readFileSync(join(CORE_DIR, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
      expect(code, `${file} reads Math.random`).not.toMatch(/Math\s*\.\s*random/);
    }
  });
});

describe('Player — chips and judgement', () => {
  it('debits the stake when the bet is placed', () => {
    const p = new Player({ chips: 100 });
    expect(p.placeBet(10)).toBe(10);
    expect(p.chips()).toBe(90);
  });

  it('never stakes more than it holds', () => {
    const p = new Player({ chips: 5 });
    expect(p.placeBet(50)).toBe(5);
    expect(p.chips()).toBe(0);
  });

  it('splits pairs of Aces and 8s and stands on other tens', () => {
    const p = new Player({ chips: 100 });
    const pair = (r) => new Hand({ cards: [card(r), card(r)], bet: 10 });
    expect(p.decide(pair('A'), card('9'))).toBe('split');
    expect(p.decide(pair('8'), card('9'))).toBe('split');
    expect(p.decide(pair('K'), card('9'))).toBe('stand'); // 20 — never split
  });

  it('always takes a card on 11 or less', () => {
    const p = new Player({ chips: 100 });
    for (const ranks of [['5', '4'], ['2', '3'], ['6', '5']]) {
      expect(p.decide(handOf(...ranks), card('K'))).toBe('hit');
    }
  });

  it('decides the 12-16 band from the dealer upcard, not a fixed threshold', () => {
    const p = new Player({ chips: 100 });
    const h = handOf('K', '4'); // hard 14
    expect(p.decide(h, card('6'))).toBe('stand'); // weak dealer — let it break
    expect(p.decide(h, card('9'))).toBe('hit');   // strong dealer — take the card
  });

  it('stands on hard 17 and up', () => {
    const p = new Player({ chips: 100 });
    expect(p.decide(handOf('K', '7'), card('9'))).toBe('stand');
    expect(p.decide(handOf('K', 'Q'), card('2'))).toBe('stand');
  });
});

describe('Bus — the trace is derived, not narrated', () => {
  it('records the caller, taken from the live call stack', () => {
    const bus = new Bus();
    const leaf = bus.observe('Leaf', { touch() { return 1; } });
    const root = bus.observe('Root', { go() { return leaf.touch(); } });
    bus.as('Table', () => root.go());
    expect(bus.edges).toEqual(['Table→Root', 'Root→Leaf']);
  });

  it('does not record a method calling its own sibling', () => {
    const bus = new Bus();
    const o = bus.observe('Solo', { outer() { return this.inner(); }, inner() { return 2; } });
    bus.as('Table', () => o.outer());
    // Not filtered — structural. The wrapper applies methods to the raw target,
    // so the inner `this.inner()` never passes back through the proxy.
    expect(bus.entries).toHaveLength(1);
    expect(bus.entries[0].message).toBe('outer');
  });

  it('does record two distinct instances that share a diagram name', () => {
    const bus = new Bus();
    const b = bus.observe('Twin', { touch() { return 1; } });
    const a = bus.observe('Twin', { poke() { return b.touch(); } });
    bus.as('Table', () => a.poke());
    // One block in the diagram, but two objects: a self-loop here would be a
    // real finding, so suppressing it would hide traffic rather than tidy it.
    expect(bus.entries.map((e) => `${e.from}→${e.to}`)).toEqual(['Table→Twin', 'Twin→Twin']);
  });

  it('records nothing while silenced, so reading state is not traffic', () => {
    const bus = new Bus();
    const o = bus.observe('Thing', { read() { return 1; } });
    bus.silence(() => o.read());
    expect(bus.entries).toHaveLength(0);
    o.read();
    expect(bus.entries).toHaveLength(1);
  });

  it('restores recording after a silenced call throws', () => {
    const bus = new Bus();
    const o = bus.observe('Thing', { read() { return 1; } });
    expect(() => bus.silence(() => { throw new Error('x'); })).toThrow();
    o.read();
    expect(bus.entries).toHaveLength(1);
  });

  it('restores the actor stack after a call throws', () => {
    const bus = new Bus();
    const o = bus.observe('Boom', { go() { throw new Error('x'); }, ok() { return 1; } });
    expect(() => bus.as('Table', () => o.go())).toThrow();
    o.ok();
    expect(bus.entries[1]).toMatchObject({ from: 'visitor', to: 'Boom' });
  });

  it('returns a stable proxy per target, so identity survives wrapping', () => {
    const bus = new Bus();
    const target = { go() { return 1; } };
    expect(bus.observe('A', target)).toBe(bus.observe('A', target));
  });

  it('drains only what is new', () => {
    const bus = new Bus();
    const o = bus.observe('Thing', { a() {}, b() {} });
    o.a();
    expect(bus.drain()).toHaveLength(1);
    o.b();
    const second = bus.drain();
    expect(second).toHaveLength(1);
    expect(second[0].message).toBe('b');
  });

  it('passes non-function properties through untouched', () => {
    const bus = new Bus();
    const o = bus.observe('Thing', { count: 7 });
    expect(o.count).toBe(7);
    expect(bus.entries).toHaveLength(0);
  });
});

describe('Table — the architecture, asserted', () => {
  it('exposes the exhibit contract', () => {
    const t = new Table();
    expect(typeof t.reset).toBe('function');
    expect(typeof t.step).toBe('function');
    expect(t.state).toBeTypeOf('object');
    expect(Array.isArray(t.events)).toBe(true);
  });

  it('produces cloneable state and events', () => {
    const t = play({ seed: 3 });
    expect(() => structuredClone(t.state)).not.toThrow();
    expect(() => structuredClone(t.events)).not.toThrow();
  });

  it('plays a full round to settlement', () => {
    const t = play({ seed: 3 });
    const s = t.state;
    expect(s.phase).toBe('done');
    expect(s.outcomes.length).toBeGreaterThan(0);
    for (const o of s.outcomes) expect(['win', 'loss', 'push', 'blackjack']).toContain(o.result);
  });

  it('deals four opening cards, two to each side', () => {
    const t = new Table({ seed: 3 });
    for (let i = 0; i < 5; i += 1) t.step(); // bet + four cards
    const s = t.state;
    expect(s.hands[0].cards).toHaveLength(2);
    expect(s.dealer.cards).toHaveLength(2);
  });

  it('records real traffic: taking a card is a Round→Deck message', () => {
    // Direction is caller → callee. The card travelling back is a return value,
    // not a message; `Round` is what reaches for it.
    const t = play({ seed: 3 });
    expect(t.state.edges).toContain('Round→Deck');
    expect(t.bus.entries.some((e) => e.from === 'Round' && e.to === 'Deck' && e.message === 'deal')).toBe(true);
  });

  it('never lets Deck message Player directly — the boundary claim', () => {
    for (const seed of [3, 7, 11, 42, 51, 82, 267]) {
      const edges = play({ seed, chips: 200 }).state.edges;
      expect(edges, `seed ${seed}`).not.toContain('Deck→Player');
      expect(edges, `seed ${seed}`).not.toContain('Player→Deck');
      expect(edges, `seed ${seed}`).not.toContain('Deck→Hand');
    }
  });

  it('never lets Hand initiate anything', () => {
    // Hand is asked what it is worth and never asked what to do about it, so it
    // appears in the trace only ever as a destination.
    const t = play({ seed: 11, chips: 200 });
    expect(t.bus.entries.filter((e) => e.from === 'Hand')).toHaveLength(0);
    expect(t.bus.entries.some((e) => e.to === 'Hand')).toBe(true);
  });

  it('names only real classes at both ends of every message', () => {
    const t = play({ seed: 42, chips: 200 });
    expect(t.bus.entries.length).toBeGreaterThan(10);
    for (const e of t.bus.entries) {
      expect(CLASSES, `from ${e.from}`).toContain(e.from);
      expect(CLASSES, `to ${e.to}`).toContain(e.to);
    }
  });

  it('reaches the Dealer on a hand that is not settled by a natural', () => {
    const t = play({ seed: 11, chips: 200 });
    expect(t.state.edges).toContain('Round→Dealer');
  });

  it('settles a win, a loss and a push correctly against the stake', () => {
    const seen = new Map();
    for (let seed = 1; seed < 200; seed += 1) {
      const t = play({ seed, chips: 200 });
      for (const o of t.state.outcomes) if (!seen.has(o.result)) seen.set(o.result, { seed, o });
    }
    for (const result of ['win', 'loss', 'push']) expect(seen.has(result), `no ${result} found`).toBe(true);
    expect(seen.get('win').o.payout).toBe(seen.get('win').o.bet * 2);
    expect(seen.get('loss').o.payout).toBe(0);
    expect(seen.get('push').o.payout).toBe(seen.get('push').o.bet);
  });

  it('pays a natural blackjack at 3:2', () => {
    const t = play({ seed: 7 });
    const nat = t.state.outcomes.find((o) => o.result === 'blackjack');
    expect(nat).toBeDefined();
    expect(nat.payout).toBe(Math.floor(nat.bet * 2.5));
  });

  it('splits a pair into two hands, each ending with its own cards and stake', () => {
    const t = play({ seed: 51, chips: 200 });
    const s = t.state;
    expect(s.hands.length).toBeGreaterThanOrEqual(2);
    for (const h of s.hands) {
      expect(h.cards.length).toBeGreaterThanOrEqual(2);
      expect(h.bet).toBeGreaterThan(0);
      expect(h.fromSplit).toBe(true);
    }
  });

  it('pays no split hand as a natural, across 200 seeds', () => {
    for (let seed = 1; seed < 200; seed += 1) {
      const t = play({ seed, chips: 200 });
      const s = t.state;
      for (const o of s.outcomes) {
        if (s.hands[o.hand].fromSplit) expect(o.result, `seed ${seed}`).not.toBe('blackjack');
      }
    }
  });

  it('is deterministic: same seed, same hand and same trace', () => {
    const a = play({ seed: 42, chips: 200 });
    const b = play({ seed: 42, chips: 200 });
    expect(b.state.hands).toEqual(a.state.hands);
    expect(b.state.dealer).toEqual(a.state.dealer);
    expect(b.bus.entries).toEqual(a.bus.entries);
  });

  it('steps once per action rather than resolving the round in one call', () => {
    const t = new Table({ seed: 11 });
    const first = t.step();
    expect(first.done).toBe(false);
    expect(t.state.phase).not.toBe('done');
  });

  it('is idle once settled, until dealt again', () => {
    const t = play({ seed: 3 });
    expect(t.step()).toEqual({ done: true, events: [] });
    t.deal();
    expect(t.state.phase).toBe('bet');
    expect(t.state.roundIndex).toBe(1);
  });

  it('carries chips across rounds and never goes negative', () => {
    const t = new Table({ seed: 9, chips: 500 });
    for (let r = 0; r < 12; r += 1) {
      let guard = 0;
      while (!t.step().done && guard < 400) guard += 1;
      t.deal();
    }
    expect(Number.isInteger(t.state.chips)).toBe(true);
    expect(t.state.chips).toBeGreaterThanOrEqual(0);
  });

  it('reset returns the table to a fresh, empty trace', () => {
    const t = play({ seed: 3 });
    t.reset();
    const s = t.state;
    expect(s.phase).toBe('bet');
    expect(s.chips).toBe(100);
    expect(s.messageCount).toBe(0);
    expect(s.hands).toHaveLength(0);
    expect(s.roundIndex).toBe(0);
  });

  it('drawing state does not add messages to the trace', () => {
    const t = play({ seed: 3 });
    const before = t.state.messageCount;
    for (let i = 0; i < 5; i += 1) void t.state;
    expect(t.state.messageCount).toBe(before);
  });
});

describe('Table — the deal lever only works between hands', () => {
  /** Steps until the stake is down and the hand is under way. */
  const midHand = (seed) => {
    const t = new Table({ seed, chips: 200 });
    let guard = 0;
    while (t.state.phase !== 'player' && t.state.phase !== 'done' && guard < 40) { t.step(); guard += 1; }
    return t;
  };
  const finish = (t) => { let guard = 0; while (!t.step().done && guard < 400) guard += 1; return t; };

  it('refuses a deal mid-hand, keeping the stake, the cards and the trace', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const t = midHand(seed);
      if (t.state.phase !== 'player') continue;
      const before = t.state;
      expect(before.chips).toBe(190);
      expect(t.deal()).toEqual({ done: false, events: [] });
      const after = t.state;
      expect(after.chips).toBe(190);
      expect(after.remaining).toBe(before.remaining);
      expect(after.roundIndex).toBe(before.roundIndex);
      expect(after.messageCount).toBe(before.messageCount);
      // And the hand settles exactly as one nobody touched.
      const twin = finish(midHand(seed));
      expect(finish(t).state.chips).toBe(twin.state.chips);
      return;
    }
    throw new Error('no seed reached a player turn');
  });

  it('deals once the round is done, and before the opening stake is taken', () => {
    const fresh = new Table({ seed: 3 });
    expect(fresh.deal().events.length).toBeGreaterThan(0);
    expect(fresh.state.roundIndex).toBe(1);
    // A second pull before anything is staked is not a second round.
    expect(fresh.deal().events).toEqual([]);
    expect(fresh.state.roundIndex).toBe(1);
    const settled = finish(new Table({ seed: 3 }));
    expect(settled.deal().events.length).toBeGreaterThan(0);
    expect(settled.state.phase).toBe('bet');
  });
});

describe('Bus — counts and channels without copying the log', () => {
  it('count and edges agree with the full entry log', () => {
    const t = new Table({ seed: 5 });
    let guard = 0;
    while (!t.step().done && guard < 400) guard += 1;
    const entries = t.bus.entries;
    expect(t.bus.count).toBe(entries.length);
    expect(t.bus.edges).toEqual([...new Set(entries.map((e) => `${e.from}→${e.to}`))]);
    expect(t.state.messageCount).toBe(entries.length);
    t.reset();
    expect(t.bus.count).toBe(0);
    expect(t.bus.edges).toEqual([]);
  });

  it('reads the phase without recording a message', () => {
    const t = new Table({ seed: 5 });
    t.step();
    const n = t.bus.count;
    expect(t.phase).toBe(t.state.phase);
    expect(t.bus.count).toBe(n);
  });
});
