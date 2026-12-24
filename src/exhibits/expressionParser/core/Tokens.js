/**
 * Token vocabulary and shapes shared by the lexer and parser.
 *
 * A token is plain data: { type, lexeme, value, position, length }. `value`
 * is the parsed number for a NUMBER token and null otherwise. `position` and
 * `length` index the original source string exactly, so
 * `source.slice(position, position + length) === lexeme` always holds — the
 * terminal draws its error caret from these two numbers alone.
 */
export const TOKEN = {
  NUMBER: 'NUMBER',
  PLUS: 'PLUS',
  MINUS: 'MINUS',
  STAR: 'STAR',
  SLASH: 'SLASH',
  LPAREN: 'LPAREN',
  RPAREN: 'RPAREN',
  EOF: 'EOF',
};

/**
 * @param {string} type one of TOKEN
 * @param {string} lexeme the exact source substring
 * @param {number|null} value parsed numeric value for NUMBER tokens, else null
 * @param {number} position index into the source where the lexeme starts
 * @param {number} length lexeme length in characters
 */
export function makeToken(type, lexeme, value, position, length) {
  return { type, lexeme, value, position, length };
}

/** Raised (as a returned error, never thrown) when the lexer cannot scan a character. */
export class LexError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'LexError';
    this.position = position;
  }
}
