import { Board } from '../../exhibits/game2048/core/Board.js';
import { button, el, status } from './kit.js';

const KEYS = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  a: 'left', d: 'right', w: 'up', s: 'down',
};
const SWIPE = 24;

/** Arrow keys or swipes. A tile outlined after a move has merged and is locked until the next. */
export function mount(root) {
  let board = new Board({ seed: 7 });
  const said = status();
  const tiles = Array.from({ length: 16 }, () => el('span'));
  const move = (direction) => {
    const { events } = board.step(direction);
    show(events.find((e) => e.type === 'spawn'));
  };
  const show = (spawned = null) => {
    const { grid, lock, score, gameOver } = board.state;
    tiles.forEach((tile, i) => {
      const [r, c] = [Math.floor(i / 4), i % 4];
      const v = grid[r][c];
      tile.textContent = v || '';
      tile.dataset.step = v ? Math.min(11, Math.log2(v)) : 0;
      tile.toggleAttribute('data-locked', Boolean(lock?.[r]?.[c]));
      tile.toggleAttribute('data-fresh', spawned?.row === r && spawned.col === c);
    });
    said.textContent = gameOver ? `No moves left. You scored ${score}.` : `Score ${score}.`;
  };
  let from = null;
  const pad = el('div', {
    class: 'g2048', tabindex: '0', role: 'application', 'aria-label': '2048 board. Use the arrow keys or swipe.',
    onkeydown: (e) => {
      const direction = KEYS[e.key];
      if (!direction || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      move(direction);
    },
    onpointerdown: (e) => { from = [e.clientX, e.clientY]; pad.setPointerCapture(e.pointerId); },
    onpointerup: (e) => {
      if (!from) return;
      const [dx, dy] = [e.clientX - from[0], e.clientY - from[1]];
      from = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE) return;
      move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    },
    onpointercancel: () => { from = null; },
  }, ...tiles);
  root.append(pad, el('div', { class: 'play-side' }, said,
    el('p', {}, 'Swipe, or click the board and use the arrow keys. An outlined tile has already merged this move, so it cannot merge again.'),
    el('div', { class: 'play-row' }, button('Start again', () => { board = new Board({ seed: board.seed + 1 }); show(); }))));
  show();
}
