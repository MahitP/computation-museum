import { Seat } from '../../exhibits/blackjackTable/core/Seat.js';
import { button, el, status } from './kit.js';

const PIPS = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' };
const card = ({ rank, suit }, hidden = false) => (hidden
  ? el('span', { class: 'card back', role: 'img', 'aria-label': 'face-down card' })
  : el('span', { class: 'card', 'data-red': suit === 'hearts' || suit === 'diamonds', role: 'img', 'aria-label': `${rank} of ${suit}` }, rank, el('b', {}, PIPS[suit])));

/** You decide; the dealer stands on seventeen. */
export function mount(root) {
  const seat = new Seat({ seed: Math.floor(Math.random() * 1e6) + 1 });
  const said = status();
  const hands = { dealer: el('div', { class: 'cards' }), you: el('div', { class: 'cards' }) };
  const totals = { dealer: el('span'), you: el('span') };
  const hit = button('Hit', () => { seat.hit(); settle(); });
  const stand = button('Stand', () => { seat.stand(); settle(); });
  const deal = button('Deal again', () => {
    if (seat.state.chips <= 0) seat.reset(); else seat.deal();
    settle();
  });
  // Everything that is not the visitor's decision: the stake, the deal, the dealer.
  function settle() {
    while (!seat.canAct && seat.phase !== 'done') seat.step();
    const { hand, dealer, chips, canAct, outcome } = seat.state;
    hands.you.replaceChildren(...hand.cards.map((c) => card(c)));
    hands.dealer.replaceChildren(...dealer.cards.map((c, i) => card(c, dealer.concealed && c !== dealer.upcard && i > 0)));
    totals.you.textContent = String(hand.total);
    totals.dealer.textContent = dealer.concealed ? '' : String(dealer.total);
    for (const b of [hit, stand]) b.hidden = !canAct;
    deal.hidden = canAct;
    deal.textContent = chips <= 0 ? 'Start over with 100 chips' : 'Deal again';
    said.textContent = `${{
      win: 'You win.', blackjack: 'Blackjack. It pays three to two.', push: 'A tie. Your stake comes back.',
      loss: hand.bust ? 'Over twenty-one. The dealer wins.' : 'The dealer wins.',
    }[outcome] ?? 'Your move.'} ${chips} chips.`;
  }
  root.append(el('div', { class: 'felt' },
    el('p', {}, 'Dealer ', totals.dealer), hands.dealer, el('p', {}, 'You ', totals.you), hands.you),
  el('div', { class: 'play-side' }, said, el('div', { class: 'play-row' }, hit, stand, deal)));
  settle();
}
