import { Bresenham } from '../../exhibits/graphics2d/core/Bresenham.js';
import { canvas, el, status } from './kit.js';

const COLS = 36;
const ROWS = 22;

/** Drag either end and see which squares stand in for the line. */
export function mount(root) {
  const ends = [{ x: 4, y: 17 }, { x: 31, y: 5 }];
  const said = status();
  let held = null;
  const pixels = () => {
    const line = new Bresenham({ x0: ends[0].x, y0: ends[0].y, x1: ends[1].x, y1: ends[1].y });
    while (!line.step().done);
    return line.state.pixels;
  };
  const board = canvas(COLS / ROWS, (ctx, w) => {
    const s = w / COLS;
    ctx.fillStyle = '#d9dbd8';
    for (let y = 0; y < ROWS; y += 1) for (let x = 0; x < COLS; x += 1) ctx.fillRect(x * s + 1, y * s + 1, s - 2, s - 2);
    const lit = pixels();
    ctx.fillStyle = '#1f6076';
    for (const p of lit) ctx.fillRect(p.x * s + 0.5, p.y * s + 0.5, s - 1, s - 1);
    ctx.strokeStyle = '#ffa51f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const p of ends) ctx.lineTo((p.x + 0.5) * s, (p.y + 0.5) * s);
    ctx.stroke();
    ctx.fillStyle = '#ffa51f';
    for (const p of ends) { ctx.beginPath(); ctx.arc((p.x + 0.5) * s, (p.y + 0.5) * s, Math.max(9, s * 0.7), 0, 7); ctx.fill(); }
    said.textContent = `${lit.length} squares, each the closest one to the true line. No division, only adding and comparing.`;
  }, {
    class: 'line-board', tabindex: '0', role: 'application',
    'aria-label': 'Line drawing grid. Drag either end, or use the arrow keys to move the right-hand end.',
    onpointerdown: (e) => {
      const p = at(e);
      const far = (q) => Math.hypot(q.x - p.x, q.y - p.y);
      held = far(ends[0]) < far(ends[1]) ? 0 : 1;
      board.node.setPointerCapture(e.pointerId);
      move(p);
    },
    onpointermove: (e) => { if (held !== null) move(at(e)); },
    onpointerup: () => { held = null; },
    onpointercancel: () => { held = null; },
    onkeydown: (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      held = 1;
      move({ x: ends[1].x + d[0], y: ends[1].y + d[1] });
      held = null;
    },
  });
  const at = (e) => {
    const r = board.node.getBoundingClientRect();
    return { x: Math.floor(((e.clientX - r.left) / r.width) * COLS), y: Math.floor(((e.clientY - r.top) / r.height) * ROWS) };
  };
  function move({ x, y }) {
    ends[held] = { x: Math.min(COLS - 1, Math.max(0, x)), y: Math.min(ROWS - 1, Math.max(0, y)) };
    board.paint();
  }
  root.append(board.node, said);
}
