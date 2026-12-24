import { Board } from '../../exhibits/connect4/core/Board.js';
import { button, el, status } from './kit.js';

const NAMES = { 1: 'Terracotta', 2: 'Ivory' };

/** Two players, one screen. After every disc the scan looks for four in a line. */
export function mount(root) {
  const board = new Board();
  const said = status();
  const columns = Array.from({ length: board.cols }, (_, c) => el('button', {
    type: 'button', class: 'c4-col', onclick: () => drop(c),
  }, ...Array.from({ length: board.rows }, () => el('span', { class: 'c4-hole' }))));

  const show = (fresh = null) => {
    const { grid, winningCells, gameOver, currentPlayer } = board.state;
    columns.forEach((col, c) => {
      const filled = grid.filter((row) => row[c] !== 0).length;
      col.setAttribute('aria-label', `Column ${c + 1}, ${filled} of ${board.rows} filled`);
      col.disabled = gameOver || filled === board.rows;
      [...col.children].forEach((hole, r) => {
        hole.dataset.disc = grid[r][c] || '';
        hole.toggleAttribute('data-won', winningCells.some((w) => w.row === r && w.col === c));
        hole.toggleAttribute('data-fresh', fresh?.row === r && fresh.col === c);
        hole.style.setProperty('--fall', r + 1);
      });
    });
    root.dataset.turn = currentPlayer;
  };
  function drop(c) {
    const { events } = board.step(c);
    show(events[0]);
    const { winner, draw, currentPlayer } = board.state;
    said.textContent = winner ? `Four in a line. ${NAMES[winner]} wins.`
      : draw ? 'The board is full. Nobody wins.' : `${NAMES[currentPlayer]} to drop.`;
  }
  const reset = () => { board.reset(); show(); said.textContent = 'Terracotta starts. Pick a column.'; };
  root.append(el('div', { class: 'c4', role: 'group', 'aria-label': 'Connect Four board' }, ...columns),
    el('div', { class: 'play-side' }, said, el('div', { class: 'play-row' }, button('Start again', reset))));
  reset();
}
