import { describe, it, expect } from 'vitest';
import { Lexer } from '../../src/exhibits/expressionParser/core/Lexer.js';
import { Parser } from '../../src/exhibits/expressionParser/core/Parser.js';
import { evaluate, EvalError } from '../../src/exhibits/expressionParser/core/Evaluator.js';

function evaluateSource(source) {
  const { tokens } = new Lexer(source).tokenize();
  const { ast } = new Parser(tokens).parse();
  return { ast, result: evaluate(ast) };
}

function evalOf(source) {
  return evaluateSource(source).result;
}

describe('Evaluator', () => {
  it('1. a number node evaluates to its value', () => {
    const { value, error } = evalOf('7');
    expect(error).toBeNull();
    expect(value).toBe(7);
  });

  it('2. each of + - * / computes correctly on two numbers', () => {
    expect(evalOf('3 + 4').value).toBe(7);
    expect(evalOf('7 - 4').value).toBe(3);
    expect(evalOf('3 * 4').value).toBe(12);
    expect(evalOf('12 / 4').value).toBe(3);
  });

  it('3. unary - negates; unary + is identity', () => {
    expect(evalOf('-4').value).toBe(-4);
    expect(evalOf('+4').value).toBe(4);
  });

  it('4. precedence is respected end-to-end: 2 + 3 * 4 is 14', () => {
    expect(evalOf('2 + 3 * 4').value).toBe(14);
  });

  it('5. parenthesised override: (2 + 3) * 4 is 20', () => {
    expect(evalOf('(2 + 3) * 4').value).toBe(20);
  });

  it('6. left-associativity end-to-end: 10 - 3 - 2 is 5, not 9', () => {
    expect(evalOf('10 - 3 - 2').value).toBe(5);
  });

  it('7. 8 / 4 / 2 is 1, not 4', () => {
    expect(evalOf('8 / 4 / 2').value).toBe(1);
  });

  it('8. division by zero yields an EvalError naming the position, not Infinity', () => {
    const { ast, result } = evaluateSource('1 / 0');
    expect(result.value).toBeNull();
    expect(result.error).toBeInstanceOf(EvalError);
    expect(result.error.position).toBe(ast.right.token.position);
    expect(result.value).not.toBe(Infinity);
  });

  it('9. division by a zero subexpression is also caught', () => {
    const { value, error } = evalOf('1 / (2 - 2)');
    expect(value).toBeNull();
    expect(error).toBeInstanceOf(EvalError);
  });

  it('10. floating-point division produces the expected value within tolerance', () => {
    expect(evalOf('1 / 3').value).toBeCloseTo(0.3333333333, 9);
  });

  it('11. trace value events are post-order — both children resolve before the parent', () => {
    const { ast, result } = evaluateSource('12 + 7 * (3 - 1)');
    const valueEvents = result.trace.filter((e) => e.type === 'value');
    const indexOf = new Map(valueEvents.map((e, i) => [e.nodeId, i]));
    (function check(node) {
      if (node.left) {
        expect(indexOf.get(node.left.id)).toBeLessThan(indexOf.get(node.id));
        check(node.left);
      }
      if (node.right) {
        expect(indexOf.get(node.right.id)).toBeLessThan(indexOf.get(node.id));
        check(node.right);
      }
      if (node.operand) {
        expect(indexOf.get(node.operand.id)).toBeLessThan(indexOf.get(node.id));
        check(node.operand);
      }
    })(ast);
  });

  it("12. the final value event's nodeId is the root's, and its value equals the returned value", () => {
    const { ast, result } = evaluateSource('2 + 3 * 4');
    const valueEvents = result.trace.filter((e) => e.type === 'value');
    const last = valueEvents[valueEvents.length - 1];
    expect(last.nodeId).toBe(ast.id);
    expect(last.value).toBe(result.value);
  });

  it('13. every node in the tree produces exactly one visit and one value event', () => {
    const { ast, result } = evaluateSource('12 + 7 * (3 - 1)');
    const ids = [];
    (function collect(node) {
      ids.push(node.id);
      if (node.left) collect(node.left);
      if (node.right) collect(node.right);
      if (node.operand) collect(node.operand);
    })(ast);
    const visits = result.trace.filter((e) => e.type === 'visit');
    const values = result.trace.filter((e) => e.type === 'value');
    expect(visits.length).toBe(ids.length);
    expect(values.length).toBe(ids.length);
    for (const id of ids) {
      expect(visits.filter((e) => e.nodeId === id).length).toBe(1);
      expect(values.filter((e) => e.nodeId === id).length).toBe(1);
    }
  });

  it('14. on error, value is null and the trace ends with the error event', () => {
    const { result } = evaluateSource('1 / 0');
    expect(result.value).toBeNull();
    const last = result.trace[result.trace.length - 1];
    expect(last.type).toBe('error');
  });

  it('15. evaluating does not mutate the AST', () => {
    const { tokens } = new Lexer('12 + 7 * (3 - 1)').tokenize();
    const { ast } = new Parser(tokens).parse();
    const before = structuredClone(ast);
    evaluate(ast);
    expect(ast).toEqual(before);
  });

  it('16. a deeply nested expression (~50 levels) evaluates without stack failure', () => {
    const source = '-'.repeat(51) + '1';
    const { value, error } = evalOf(source);
    expect(error).toBeNull();
    expect(value).toBe(-1);
  });
});
