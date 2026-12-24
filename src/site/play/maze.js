import { generateMaze } from '../../exhibits/mazeExplorer/core/Grid.js';
import { Search, STRATEGY } from '../../exhibits/mazeExplorer/core/Search.js';
import { button, canvas, el, run, status } from './kit.js';

const SIZE = { width: 25, height: 17 };

function lane(name, how) {
  const count = el('span', { class: 'maze-count' }, '0');
  let maze = null;
  let search = null;
  const board = canvas(SIZE.width / SIZE.height, (ctx, w) => {
    const s = w / SIZE.width;
    const cell = (c, colour, inset = 0.06) => {
      ctx.fillStyle = colour;
      ctx.fillRect((c.x + inset) * s, (c.y + inset) * s, s * (1 - 2 * inset), s * (1 - 2 * inset));
    };
    const { visited, frontier, path } = search.state;
    for (let y = 0; y < SIZE.height; y += 1) {
      for (let x = 0; x < SIZE.width; x += 1) {
        if (!maze.grid.isWall(x, y)) cell({ x, y }, visited.has(`${x},${y}`) ? '#5b9bb0' : '#1d4a55');
      }
    }
    for (const n of frontier) cell(n.cell, '#b9e0ea');
    for (const c of path) cell(c, '#ffa51f', 0);
    for (const c of [maze.start, maze.goal]) cell(c, '#ffffff', 0.18);
  }, { role: 'img', 'aria-label': `${name} searching the maze` });
  return {
    node: el('div', { class: 'maze-lane' }, board.node,
      el('p', { class: 'maze-label' }, el('strong', {}, name), ` ${how}`),
      el('p', { class: 'maze-total' }, count, ' squares checked')),
    load(next, strategy) { maze = next; search = new Search({ ...maze, strategy }); count.textContent = '0'; board.paint(); },
    step() {
      const { done } = search.step();
      board.paint();
      count.textContent = String(search.state.expansions);
      return done;
    },
    get state() { return search.state; },
  };
}

/** The same maze searched two ways at the same speed. */
export function mount(root) {
  let seed = 11;
  let stop = () => {};
  const wide = lane('Breadth-first', 'checks everywhere evenly.');
  const aimed = lane('A*', 'favours squares nearer the exit.');
  const said = status();

  const start = () => {
    stop();
    const maze = generateMaze({ ...SIZE, seed });
    wide.load(maze, STRATEGY.BFS);
    aimed.load(maze, STRATEGY.ASTAR);
    said.textContent = 'Both leave the top left corner at the same moment.';
    let a = false;
    let b = false;
    stop = run(() => {
      a ||= wide.step();
      b ||= aimed.step();
      if (!a || !b) return true;
      const [x, y] = [wide.state.expansions, aimed.state.expansions];
      const steps = aimed.state.path.length - 1;
      said.textContent = y < x
        ? `Same ${steps}-step route, both ways. A* checked ${x - y} fewer squares to find it.`
        : `Same ${steps}-step route, and this time the hunch saved nothing. Try another maze.`;
      return false;
    }, 45);
  };
  root.append(el('div', { class: 'maze-pair' }, wide.node, aimed.node),
    el('div', { class: 'play-row' },
      button('Run again', start),
      button('New maze', () => { seed += 1; start(); }, { class: 'btn quiet' })),
    said);
  start();
}
