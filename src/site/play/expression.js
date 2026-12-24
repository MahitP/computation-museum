import { Lexer } from '../../exhibits/expressionParser/core/Lexer.js';
import { Parser } from '../../exhibits/expressionParser/core/Parser.js';
import { evaluate } from '../../exhibits/expressionParser/core/Evaluator.js';
import { layoutTree } from '../../exhibits/expressionParser/core/TreeLayout.js';
import { el } from './kit.js';

const SVG = 'http://www.w3.org/2000/svg';
const X_GAP = 74;
const Y_GAP = 82;
const R = 25;
const SIGNS = { '*': '×', '/': '÷', '-': '−' };

const svg = (tag, attrs, ...children) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};
const tidy = (n) => String(Number(n.toPrecision(8))).replace('-', '−');
const childrenOf = (n) => (n.type === 'binary' ? [n.left, n.right] : n.type === 'unary' ? [n.operand] : []);

/** Source text to a tree and an answer, or to what is wrong with it and where. Pure. */
export function read(source) {
  const lexed = new Lexer(source).tokenize();
  if (lexed.error) return { error: lexed.error };
  const parsed = new Parser(lexed.tokens).parse();
  if (parsed.error) return { error: parsed.error };
  const { value, trace, error } = evaluate(parsed.ast);
  const values = new Map(trace.filter((t) => t.type === 'value').map((t) => [t.nodeId, t.value]));
  return { ast: parsed.ast, value, values, error, layout: layoutTree(parsed.ast, { xGap: X_GAP, yGap: Y_GAP }) };
}

/** Type arithmetic, watch it become a tree. */
export function mount(root) {
  const input = el('input', {
    class: 'expr-input', value: '12 + 7 * (3 - 1)', 'aria-label': 'Arithmetic to read',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 40,
  });
  const answer = el('output', { class: 'expr-answer' });
  const caret = el('p', { class: 'expr-error', role: 'status' });
  const tree = svg('svg', { class: 'expr-tree', role: 'img' });
  root.append(el('div', { class: 'expr-line' }, input, answer), caret, tree);

  const draw = () => {
    const { ast, value, values, error, layout } = read(input.value);
    answer.textContent = error ? '' : `= ${tidy(value)}`;
    caret.textContent = '';
    if (error) {
      const at = Math.min(error.position, input.value.length);
      const token = input.value.slice(at, at + 1).trim();
      caret.textContent = input.value.trim() === '' ? 'Type some arithmetic, like 2 + 3 * 4.'
        : /zero/.test(error.message) ? 'That divides by zero.'
          : token ? `Stuck at “${token}”, character ${at + 1}.` : 'Something is missing at the end.';
    }
    if (!ast) { tree.classList.add('stale'); return; }
    tree.classList.remove('stale');

    const w = layout.width + R * 2 + 90;
    const h = layout.height + R * 2 + 12;
    tree.setAttribute('viewBox', `${-w / 2} ${-R - 6} ${w} ${h}`);
    tree.style.maxWidth = `${w * 1.25}px`;
    tree.setAttribute('aria-label', `The tree for ${input.value}. Its answer is ${error ? 'undefined' : tidy(value)}.`);
    const edges = svg('g', { class: 'expr-edges' });
    const nodes = svg('g', {});
    const visit = (node) => {
      const p = layout.positions.get(node.id);
      for (const child of childrenOf(node)) {
        const c = layout.positions.get(child.id);
        edges.append(svg('line', { x1: p.x, y1: -p.y, x2: c.x, y2: -c.y }));
        visit(child);
      }
      const leaf = node.type === 'number';
      const g = svg('g', { transform: `translate(${p.x} ${-p.y})`, class: leaf ? 'leaf' : 'op' });
      const face = svg('g', { style: `animation-delay:${(layout.depth - p.depth) * 70}ms` });
      face.append(leaf ? svg('rect', { x: -R, y: -R, width: R * 2, height: R * 2 }) : svg('circle', { r: R }),
        svg('text', { dy: '0.35em' }, leaf ? tidy(node.value) : SIGNS[node.op] ?? node.op));
      if (!leaf && values.has(node.id)) face.append(svg('text', { class: 'value', x: R + 9, dy: '0.35em' }, tidy(values.get(node.id))));
      g.append(face);
      nodes.append(g);
    };
    visit(ast);
    tree.replaceChildren(edges, nodes);
  };
  input.addEventListener('input', draw);
  draw();
}
