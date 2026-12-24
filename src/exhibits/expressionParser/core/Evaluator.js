/** Raised (as a returned error, never thrown out of `evaluate`) on an evaluation failure. */
export class EvalError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'EvalError';
    this.position = position;
  }
}

/**
 * Post-order evaluator over the AST produced by Parser. Never mutates its
 * input — every intermediate result lives in the trace and the call stack,
 * never on the node objects themselves.
 *
 * @param {object} ast a node from Parser.parse()
 * @returns {{ value: number|null, trace: object[], error: EvalError|null }}
 */
export function evaluate(ast) {
  const trace = [];
  try {
    const value = visit(ast, trace);
    return { value, trace, error: null };
  } catch (err) {
    if (err instanceof EvalError) {
      trace.push({ type: 'error', nodeId: err.nodeId, position: err.position, message: err.message });
      return { value: null, trace, error: err };
    }
    throw err;
  }
}

function visit(node, trace) {
  trace.push({ type: 'visit', nodeId: node.id });

  let value;
  if (node.type === 'number') {
    value = node.value;
  } else if (node.type === 'unary') {
    const operandValue = visit(node.operand, trace);
    value = node.op === '-' ? -operandValue : operandValue;
  } else {
    const leftValue = visit(node.left, trace);
    const rightValue = visit(node.right, trace);
    switch (node.op) {
      case '+': value = leftValue + rightValue; break;
      case '-': value = leftValue - rightValue; break;
      case '*': value = leftValue * rightValue; break;
      case '/': {
        if (rightValue === 0) {
          const position = node.right.token.position;
          const err = new EvalError(`Division by zero at position ${position}`, position);
          err.nodeId = node.id;
          throw err;
        }
        value = leftValue / rightValue;
        break;
      }
      default:
        throw new Error(`Unknown operator '${node.op}'`);
    }
  }

  trace.push({ type: 'value', nodeId: node.id, value });
  return value;
}
