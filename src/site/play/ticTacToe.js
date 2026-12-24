import { Board, X, O } from '../../exhibits/ticTacToe/core/Board.js';
import { search } from '../../exhibits/ticTacToe/core/Minimax.js';
import { button, el, status } from './kit.js';

const PLACES = ['top left', 'top middle', 'top right', 'middle left', 'centre', 'middle right', 'bottom left', 'bottom middle', 'bottom right'];

/** You are X. It looks at every way the game can go. */
export function mount(root) {
  const board = new Board();
  const said = status();
  const squares = PLACES.map((place, i) => el('button', { type: 'button', onclick: () => turn(i) }));

  const show = () => {
    const line = board.winningLine() ?? [];
    squares.forEach((s, i) => {
      const mark = { [X]: 'X', [O]: 'O' }[board.at(i)] ?? '';
      s.textContent = mark;
      s.setAttribute('aria-label', `${PLACES[i]}, ${mark || 'empty'}`);
      s.toggleAttribute('data-won', line.includes(i));
    });
  };
  const reply = () => {
    const { move, nodes } = search(board);
    board.play(move);
    return `It looked at ${nodes.toLocaleString('en-US')} positions before that move.`;
  };
  function turn(i) {
    if (!board.play(i)) return;
    const looked = board.isOver() ? '' : reply();
    show();
    said.textContent = {
      draw: 'A draw. That is the best anyone can do against it.',
      o: 'It wins. Try again: a draw is possible, a win is not.',
      x: 'You won, which should be impossible.',
    }[board.outcome()] ?? `${looked} Your turn.`;
  }
  const reset = () => {
    board.reset();
    show();
    said.textContent = 'You are X. Pick a square.';
  };
  root.append(el('div', { class: 'ttt', role: 'group', 'aria-label': 'Tic-tac-toe board' }, ...squares),
    el('div', { class: 'play-side' }, said, el('div', { class: 'play-row' }, button('Start again', reset))));
  reset();
}
