/**
 * Tidy tree layout over a Parser AST: pure geometry, no rendering. Leaves are
 * placed left-to-right in source order at even `xGap` spacing; each internal
 * node is centred over the mean x of its children; `y` is `-depth * yGap` so
 * the root sits at the top in layout space (the presenter flips this to grow
 * upward in world space). The whole tree is then shifted to be horizontally
 * centred on x = 0.
 *
 * @param {object} ast a node from Parser.parse()
 * @param {{ xGap?: number, yGap?: number }} [options]
 * @returns {{ positions: Map<number, {x:number,y:number,depth:number}>, width: number, height: number, depth: number }}
 */
export function layoutTree(ast, options = {}) {
  const { xGap = 1.0, yGap = 0.85 } = options;
  const positions = new Map();

  let nextLeafIndex = 0;
  let maxDepth = 0;

  function place(node, depth) {
    maxDepth = Math.max(maxDepth, depth);
    const children = childrenOf(node);

    let x;
    if (children.length === 0) {
      x = nextLeafIndex * xGap;
      nextLeafIndex += 1;
    } else {
      const childXs = children.map((child) => place(child, depth + 1));
      x = childXs.reduce((sum, cx) => sum + cx, 0) / childXs.length;
    }

    // `+ 0` normalises the `-0` that `-depth * yGap` produces at depth 0.
    positions.set(node.id, { x, y: -depth * yGap + 0, depth });
    return x;
  }

  place(ast, 0);

  const xs = [...positions.values()].map((p) => p.x);
  const shift = (Math.min(...xs) + Math.max(...xs)) / 2;
  for (const [id, pos] of positions) {
    positions.set(id, { x: pos.x - shift, y: pos.y, depth: pos.depth });
  }

  const shiftedXs = [...positions.values()].map((p) => p.x);
  const width = Math.max(...shiftedXs) - Math.min(...shiftedXs);

  return { positions, width, height: maxDepth * yGap, depth: maxDepth };
}

function childrenOf(node) {
  if (node.type === 'binary') return [node.left, node.right];
  if (node.type === 'unary') return [node.operand];
  return [];
}
