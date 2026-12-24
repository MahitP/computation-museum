import { describe, it, expect } from 'vitest';
import { Lexer } from '../../src/exhibits/expressionParser/core/Lexer.js';
import { Parser } from '../../src/exhibits/expressionParser/core/Parser.js';
import { layoutTree } from '../../src/exhibits/expressionParser/core/TreeLayout.js';

function astOf(source) {
  const { tokens } = new Lexer(source).tokenize();
  const { ast } = new Parser(tokens).parse();
  return ast;
}

function allNodes(ast) {
  const nodes = [];
  (function collect(node) {
    nodes.push(node);
    if (node.left) collect(node.left);
    if (node.right) collect(node.right);
    if (node.operand) collect(node.operand);
  })(ast);
  return nodes;
}

describe('TreeLayout', () => {
  it('1. a single number node is at the origin, depth 0', () => {
    const ast = astOf('5');
    const { positions } = layoutTree(ast);
    const pos = positions.get(ast.id);
    expect(pos.x).toBe(0);
    expect(pos.y).toBe(0);
    expect(pos.depth).toBe(0);
  });

  it('2. a binary node with two number leaves centres the parent between its children', () => {
    const ast = astOf('1 + 2');
    const { positions } = layoutTree(ast);
    const left = positions.get(ast.left.id);
    const right = positions.get(ast.right.id);
    const parent = positions.get(ast.id);
    expect(parent.x).toBeCloseTo((left.x + right.x) / 2, 10);
  });

  it('3. sibling leaves are exactly xGap apart', () => {
    const ast = astOf('1 + 2');
    const { positions } = layoutTree(ast, { xGap: 1.0 });
    const left = positions.get(ast.left.id);
    const right = positions.get(ast.right.id);
    expect(right.x - left.x).toBeCloseTo(1.0, 10);
  });

  it('4. y decreases by yGap per level', () => {
    const ast = astOf('2 + 3 * 4');
    const { positions } = layoutTree(ast, { yGap: 0.85 });
    const root = positions.get(ast.id);
    const star = positions.get(ast.right.id);
    const four = positions.get(ast.right.right.id);
    expect(root.y).toBe(0);
    expect(star.y).toBeCloseTo(-0.85, 10);
    expect(four.y).toBeCloseTo(-1.7, 10);
  });

  it('5. the tree is centred on x = 0', () => {
    const ast = astOf('12 + 7 * (3 - 1)');
    const { positions } = layoutTree(ast);
    const nodes = allNodes(ast);
    const xs = nodes.map((n) => positions.get(n.id).x);
    const min = Math.min(...xs);
    const max = Math.max(...xs);
    expect((min + max) / 2).toBeCloseTo(0, 10);
  });

  it('6. no two nodes share the same (x, y) position', () => {
    const ast = astOf('12 + 7 * (3 - 1)');
    const { positions } = layoutTree(ast);
    const seen = new Set();
    for (const pos of positions.values()) {
      const key = `${pos.x},${pos.y}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('7. leaves never overlap horizontally, even in a lopsided tree', () => {
    const ast = astOf('((1 + 2) + 3) + 4');
    const { positions } = layoutTree(ast);
    // leaves are the number nodes: 1, 2, 3, 4 — collect in left-to-right source order
    const leaves = [];
    (function collect(node) {
      if (node.type === 'number') { leaves.push(node); return; }
      if (node.left) collect(node.left);
      if (node.right) collect(node.right);
      if (node.operand) collect(node.operand);
    })(ast);
    const xs = leaves.map((n) => positions.get(n.id).x);
    for (let i = 1; i < xs.length; i += 1) {
      expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    }
  });

  it('8. a unary node is centred over its single child', () => {
    const ast = astOf('-5');
    const { positions } = layoutTree(ast);
    const parent = positions.get(ast.id);
    const child = positions.get(ast.operand.id);
    expect(parent.x).toBeCloseTo(child.x, 10);
  });

  it('9. reported width matches the actual span of placed nodes', () => {
    const ast = astOf('12 + 7 * (3 - 1)');
    const { positions, width } = layoutTree(ast, { xGap: 1.0 });
    const xs = [...positions.values()].map((p) => p.x);
    const span = Math.max(...xs) - Math.min(...xs);
    expect(width).toBeCloseTo(span, 10);
  });

  it("10. reported depth matches the tree's real height", () => {
    const ast = astOf('12 + 7 * (3 - 1)');
    const { depth } = layoutTree(ast);
    // 12 + (7 * (3 - 1)): + at depth0, * at depth1, - at depth2, leaves at depth3
    expect(depth).toBe(3);
  });

  it('11. every node in the AST appears in positions', () => {
    const ast = astOf('12 + 7 * (3 - 1)');
    const { positions } = layoutTree(ast);
    const nodes = allNodes(ast);
    for (const node of nodes) {
      expect(positions.has(node.id)).toBe(true);
    }
    expect(positions.size).toBe(nodes.length);
  });

  it('12. layout is deterministic — the same AST twice yields identical positions', () => {
    const ast = astOf('12 + 7 * (3 - 1)');
    const first = layoutTree(ast);
    const second = layoutTree(ast);
    expect([...second.positions.entries()]).toEqual([...first.positions.entries()]);
  });

  it('13. custom xGap/yGap scale positions proportionally', () => {
    const ast = astOf('1 + 2');
    const base = layoutTree(ast, { xGap: 1.0, yGap: 0.85 });
    const scaled = layoutTree(ast, { xGap: 2.0, yGap: 1.7 });
    for (const node of allNodes(ast)) {
      const b = base.positions.get(node.id);
      const s = scaled.positions.get(node.id);
      expect(s.x).toBeCloseTo(b.x * 2, 10);
      expect(s.y).toBeCloseTo(b.y * 2, 10);
    }
  });
});
