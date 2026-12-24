import { describe, it, expect } from 'vitest';
import { TOKEN, LexError } from '../../src/exhibits/expressionParser/core/Tokens.js';
import { Lexer } from '../../src/exhibits/expressionParser/core/Lexer.js';

function tokenize(source) {
  return new Lexer(source).tokenize();
}

describe('Lexer', () => {
  it('1. empty source yields only EOF', () => {
    const { tokens, error } = tokenize('');
    expect(error).toBeNull();
    expect(tokens.map((t) => t.type)).toEqual([TOKEN.EOF]);
  });

  it('2. a single integer yields NUMBER then EOF, value is a number', () => {
    const { tokens, error } = tokenize('42');
    expect(error).toBeNull();
    expect(tokens.map((t) => t.type)).toEqual([TOKEN.NUMBER, TOKEN.EOF]);
    expect(tokens[0].value).toBe(42);
    expect(typeof tokens[0].value).toBe('number');
  });

  it('3. a decimal lexes to one NUMBER with the right value', () => {
    const { tokens } = tokenize('3.5');
    expect(tokens.map((t) => t.type)).toEqual([TOKEN.NUMBER, TOKEN.EOF]);
    expect(tokens[0].value).toBe(3.5);
  });

  it('4. a leading-dot decimal lexes as NUMBER 0.5', () => {
    const { tokens, error } = tokenize('.5');
    expect(error).toBeNull();
    expect(tokens[0].value).toBe(0.5);
  });

  it('5. a trailing-dot number lexes as NUMBER 5', () => {
    const { tokens, error } = tokenize('5.');
    expect(error).toBeNull();
    expect(tokens[0].value).toBe(5);
  });

  it('6. multiple dots produce a LexError at the second dot position', () => {
    const { error } = tokenize('1.2.3');
    expect(error).toBeInstanceOf(LexError);
    expect(error.position).toBe(3);
  });

  it('7. each of + - * / ( ) maps to its token type', () => {
    const { tokens } = tokenize('+-*/()');
    expect(tokens.map((t) => t.type)).toEqual([
      TOKEN.PLUS, TOKEN.MINUS, TOKEN.STAR, TOKEN.SLASH, TOKEN.LPAREN, TOKEN.RPAREN, TOKEN.EOF,
    ]);
  });

  it('8. whitespace between tokens is skipped and emits skip events', () => {
    const { trace } = tokenize('1 + 2');
    const skips = trace.filter((e) => e.type === 'skip');
    expect(skips.length).toBe(2);
    expect(skips[0]).toEqual({ type: 'skip', position: 1, length: 1 });
  });

  it('9. whitespace does not appear in tokens', () => {
    const { tokens } = tokenize('1 + 2');
    expect(tokens.every((t) => t.lexeme.trim() !== '' || t.type === TOKEN.EOF)).toBe(true);
    expect(tokens.map((t) => t.type)).toEqual([TOKEN.NUMBER, TOKEN.PLUS, TOKEN.NUMBER, TOKEN.EOF]);
  });

  it('10. position on every token indexes the original source correctly', () => {
    const source = '12 + 7 * (3 - 1)';
    const { tokens } = tokenize(source);
    for (const token of tokens) {
      if (token.type === TOKEN.EOF) continue;
      expect(source.slice(token.position, token.position + token.length)).toBe(token.lexeme);
    }
  });

  it('11. a multi-digit number reports length equal to its digit count', () => {
    const { tokens } = tokenize('12345');
    expect(tokens[0].length).toBe(5);
  });

  it('12. an unrecognised character produces a LexError naming the character and its position', () => {
    const { error } = tokenize('1 @ 2');
    expect(error).toBeInstanceOf(LexError);
    expect(error.position).toBe(2);
    expect(error.message).toContain('@');
  });

  it('13. on error, tokens scanned before the failure are still returned', () => {
    const { tokens, error } = tokenize('1 + @');
    expect(error).not.toBeNull();
    expect(tokens.map((t) => t.type)).toEqual([TOKEN.NUMBER, TOKEN.PLUS]);
  });

  it('14. EOF is always the final token when there is no error', () => {
    const { tokens, error } = tokenize('1 + 2 * 3');
    expect(error).toBeNull();
    expect(tokens[tokens.length - 1].type).toBe(TOKEN.EOF);
  });

  it("15. EOF's position equals the source length", () => {
    const source = '1 + 2';
    const { tokens } = tokenize(source);
    expect(tokens[tokens.length - 1].position).toBe(source.length);
  });

  it("16. the trace's token events, in order, equal tokens minus EOF", () => {
    const source = '12 + 7 * (3 - 1)';
    const { tokens, trace } = tokenize(source);
    const tokenEvents = trace.filter((e) => e.type === 'token').map((e) => e.token);
    expect(tokenEvents).toEqual(tokens.filter((t) => t.type !== TOKEN.EOF));
  });

  it('17. tokenizing is pure: calling tokenize() twice on the same Lexer yields equal results', () => {
    const lexer = new Lexer('12 + 7 * (3 - 1)');
    const first = lexer.tokenize();
    const second = lexer.tokenize();
    expect(second).toEqual(first);
  });

  it('18. a realistic expression yields exactly the expected token type sequence', () => {
    const { tokens, error } = tokenize('12 + 7 * (3 - 1)');
    expect(error).toBeNull();
    expect(tokens.map((t) => t.type)).toEqual([
      TOKEN.NUMBER, TOKEN.PLUS, TOKEN.NUMBER, TOKEN.STAR, TOKEN.LPAREN,
      TOKEN.NUMBER, TOKEN.MINUS, TOKEN.NUMBER, TOKEN.RPAREN, TOKEN.EOF,
    ]);
  });
});
