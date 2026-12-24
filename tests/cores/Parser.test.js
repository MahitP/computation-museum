import { describe, it, expect } from 'vitest';
import { Lexer } from '../../src/exhibits/expressionParser/core/Lexer.js';
import { Parser, ParseError } from '../../src/exhibits/expressionParser/core/Parser.js';

function parseSource(source) {
  const { tokens } = new Lexer(source).tokenize();
  return new Parser(tokens).parse();
}

describe('Parser', () => {
  it('1. a single number parses to a number node', () => {
    const { ast, error } = parseSource('5');
    expect(error).toBeNull();
    expect(ast).toMatchObject({ type: 'number', value: 5 });
  });

  it('2. "1 + 2" parses to a binary + with two number children', () => {
    const { ast } = parseSource('1 + 2');
    expect(ast).toMatchObject({
      type: 'binary', op: '+',
      left: { type: 'number', value: 1 },
      right: { type: 'number', value: 2 },
    });
  });

  it('3. "1 + 2 + 3" is left-associative', () => {
    const { ast } = parseSource('1 + 2 + 3');
    expect(ast.type).toBe('binary');
    expect(ast.op).toBe('+');
    expect(ast.right).toMatchObject({ type: 'number', value: 3 });
    expect(ast.left).toMatchObject({
      type: 'binary', op: '+',
      left: { type: 'number', value: 1 },
      right: { type: 'number', value: 2 },
    });
  });

  it('4. "1 - 2 - 3" is left-associative', () => {
    const { ast } = parseSource('1 - 2 - 3');
    expect(ast.op).toBe('-');
    expect(ast.right).toMatchObject({ type: 'number', value: 3 });
    expect(ast.left).toMatchObject({
      type: 'binary', op: '-',
      left: { type: 'number', value: 1 },
      right: { type: 'number', value: 2 },
    });
  });

  it('5. "2 * 3 + 4" puts + at the root', () => {
    const { ast } = parseSource('2 * 3 + 4');
    expect(ast.type).toBe('binary');
    expect(ast.op).toBe('+');
    expect(ast.left).toMatchObject({ type: 'binary', op: '*' });
    expect(ast.right).toMatchObject({ type: 'number', value: 4 });
  });

  it('6. "2 + 3 * 4" puts + at the root with * on the right', () => {
    const { ast } = parseSource('2 + 3 * 4');
    expect(ast.op).toBe('+');
    expect(ast.left).toMatchObject({ type: 'number', value: 2 });
    expect(ast.right).toMatchObject({ type: 'binary', op: '*' });
  });

  it('7. "(2 + 3) * 4" puts * at the root', () => {
    const { ast } = parseSource('(2 + 3) * 4');
    expect(ast.op).toBe('*');
    expect(ast.left).toMatchObject({ type: 'binary', op: '+' });
    expect(ast.right).toMatchObject({ type: 'number', value: 4 });
  });

  it('8. "-5" parses to a unary - wrapping a number', () => {
    const { ast } = parseSource('-5');
    expect(ast).toMatchObject({ type: 'unary', op: '-', operand: { type: 'number', value: 5 } });
  });

  it('9. "-2 + 3" parses as (-2) + 3', () => {
    const { ast } = parseSource('-2 + 3');
    expect(ast.type).toBe('binary');
    expect(ast.op).toBe('+');
    expect(ast.left).toMatchObject({ type: 'unary', op: '-', operand: { type: 'number', value: 2 } });
    expect(ast.right).toMatchObject({ type: 'number', value: 3 });
  });

  it('10. "2 * -3" accepts a unary operand on the right of a binary operator', () => {
    const { ast, error } = parseSource('2 * -3');
    expect(error).toBeNull();
    expect(ast.op).toBe('*');
    expect(ast.right).toMatchObject({ type: 'unary', op: '-', operand: { type: 'number', value: 3 } });
  });

  it('11. "--5" parses as nested unary', () => {
    const { ast } = parseSource('--5');
    expect(ast).toMatchObject({
      type: 'unary', op: '-',
      operand: { type: 'unary', op: '-', operand: { type: 'number', value: 5 } },
    });
  });

  it('12. "+5" parses to a unary +', () => {
    const { ast } = parseSource('+5');
    expect(ast).toMatchObject({ type: 'unary', op: '+', operand: { type: 'number', value: 5 } });
  });

  it('13. deeply nested parentheses parse to a single number node', () => {
    const { ast, error } = parseSource('((((1))))');
    expect(error).toBeNull();
    expect(ast).toMatchObject({ type: 'number', value: 1 });
  });

  it('14. empty input yields a ParseError', () => {
    const { ast, error } = parseSource('');
    expect(ast).toBeNull();
    expect(error).toBeInstanceOf(ParseError);
  });

  it('15. "1 +" yields a ParseError positioned at EOF', () => {
    const source = '1 +';
    const { error } = parseSource(source);
    expect(error).toBeInstanceOf(ParseError);
    expect(error.position).toBe(source.length);
  });

  it('16. "(1 + 2" yields a ParseError naming the missing )', () => {
    const { error } = parseSource('(1 + 2');
    expect(error).toBeInstanceOf(ParseError);
    expect(error.message).toContain(')');
  });

  it('17. "1 + 2)" yields a ParseError at the stray )', () => {
    const source = '1 + 2)';
    const { error } = parseSource(source);
    expect(error).toBeInstanceOf(ParseError);
    expect(error.position).toBe(source.indexOf(')'));
  });

  it('18. "1 2" yields a ParseError at the second number', () => {
    const source = '1 2';
    const { error } = parseSource(source);
    expect(error).toBeInstanceOf(ParseError);
    expect(error.position).toBe(2);
  });

  it('19. "*" alone yields a ParseError at position 0', () => {
    const { error } = parseSource('*');
    expect(error).toBeInstanceOf(ParseError);
    expect(error.position).toBe(0);
  });

  it('20. every node id in a parsed tree is unique', () => {
    const { ast } = parseSource('12 + 7 * (3 - 1)');
    const ids = [];
    (function collect(node) {
      ids.push(node.id);
      if (node.left) collect(node.left);
      if (node.right) collect(node.right);
      if (node.operand) collect(node.operand);
    })(ast);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('21. node ids are assigned in construction order (children strictly less than parent)', () => {
    const { ast } = parseSource('1 + 2 * 3');
    expect(ast.left.id).toBeLessThan(ast.id);
    expect(ast.right.id).toBeLessThan(ast.id);
    expect(ast.right.left.id).toBeLessThan(ast.right.id);
    expect(ast.right.right.id).toBeLessThan(ast.right.id);
  });

  it("22. each node's token refers back to the token that produced it, with correct position", () => {
    const source = '12 + 7';
    const { ast } = parseSource(source);
    expect(source.slice(ast.token.position, ast.token.position + ast.token.length)).toBe('+');
    expect(source.slice(ast.left.token.position, ast.left.token.position + ast.left.token.length)).toBe('12');
    expect(source.slice(ast.right.token.position, ast.right.token.position + ast.right.token.length)).toBe('7');
  });

  it('23. trace node events appear children-before-parents for "1 + 2 * 3"', () => {
    const { ast, trace } = parseSource('1 + 2 * 3');
    const nodeEvents = trace.filter((e) => e.type === 'node').map((e) => e.node);
    const idOrder = nodeEvents.map((n) => n.id);
    // root (the '+') must be last
    expect(idOrder[idOrder.length - 1]).toBe(ast.id);
    // every node's children appear before it in this list
    const indexOf = new Map(idOrder.map((id, i) => [id, i]));
    for (const node of nodeEvents) {
      if (node.left) expect(indexOf.get(node.left.id)).toBeLessThan(indexOf.get(node.id));
      if (node.right) expect(indexOf.get(node.right.id)).toBeLessThan(indexOf.get(node.id));
    }
  });

  it('24. trace enter/exit events are balanced and correctly nested by depth', () => {
    const { trace } = parseSource('12 + 7 * (3 - 1)');
    const stack = [];
    for (const event of trace) {
      if (event.type === 'enter') {
        stack.push(event.rule);
        expect(event.depth).toBe(stack.length - 1);
      } else if (event.type === 'exit') {
        expect(event.depth).toBe(stack.length - 1);
        const rule = stack.pop();
        expect(event.rule).toBe(rule);
      }
    }
    expect(stack.length).toBe(0);
  });

  it('25. on error, ast is null and the trace\'s final event is the error', () => {
    const { ast, trace, error } = parseSource('1 +');
    expect(ast).toBeNull();
    expect(error).not.toBeNull();
    expect(trace[trace.length - 1]).toEqual({ type: 'error', position: error.position, message: error.message });
  });

  it('26. a parse error does not throw', () => {
    expect(() => parseSource('1 + * 2')).not.toThrow();
  });

  it('27. "12 + 7 * (3 - 1)" produces the exact expected tree shape', () => {
    const { ast, error } = parseSource('12 + 7 * (3 - 1)');
    expect(error).toBeNull();
    expect(ast).toMatchObject({
      type: 'binary',
      op: '+',
      left: { type: 'number', value: 12 },
      right: {
        type: 'binary',
        op: '*',
        left: { type: 'number', value: 7 },
        right: {
          type: 'binary',
          op: '-',
          left: { type: 'number', value: 3 },
          right: { type: 'number', value: 1 },
        },
      },
    });
  });
});
