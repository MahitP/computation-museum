import { TOKEN, makeToken, LexError } from './Tokens.js';

const SINGLE_CHAR_TOKENS = {
  '+': TOKEN.PLUS,
  '-': TOKEN.MINUS,
  '*': TOKEN.STAR,
  '/': TOKEN.SLASH,
  '(': TOKEN.LPAREN,
  ')': TOKEN.RPAREN,
};

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

/**
 * Handwritten scanner: source string -> tokens + a trace of what the cursor
 * did. Never throws — a scan failure is returned as `error`, with everything
 * scanned up to that point still present in `tokens`.
 */
export class Lexer {
  constructor(source) {
    this.source = source;
  }

  tokenize() {
    const source = this.source;
    const tokens = [];
    const trace = [];
    let position = 0;

    while (position < source.length) {
      const ch = source[position];

      if (isWhitespace(ch)) {
        const start = position;
        while (position < source.length && isWhitespace(source[position])) position += 1;
        trace.push({ type: 'skip', position: start, length: position - start });
        continue;
      }

      trace.push({ type: 'scan', position });

      if (isDigit(ch) || ch === '.') {
        const result = this._scanNumber(position);
        if (result.error) {
          trace.push({ type: 'error', position: result.error.position, message: result.error.message });
          return { tokens, trace, error: result.error };
        }
        tokens.push(result.token);
        trace.push({ type: 'token', token: result.token });
        position = result.token.position + result.token.length;
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(SINGLE_CHAR_TOKENS, ch)) {
        const token = makeToken(SINGLE_CHAR_TOKENS[ch], ch, null, position, 1);
        tokens.push(token);
        trace.push({ type: 'token', token });
        position += 1;
        continue;
      }

      const message = `Unrecognized character '${ch}' at position ${position}`;
      const error = new LexError(message, position);
      trace.push({ type: 'error', position, message });
      return { tokens, trace, error };
    }

    tokens.push(makeToken(TOKEN.EOF, '', null, source.length, 0));
    return { tokens, trace, error: null };
  }

  /** Scans a NUMBER starting at `start`, which is a digit or a leading dot. */
  _scanNumber(start) {
    const source = this.source;
    let i = start;
    let sawDot = false;

    while (i < source.length) {
      const ch = source[i];
      if (isDigit(ch)) {
        i += 1;
      } else if (ch === '.') {
        if (sawDot) {
          const message = `Unexpected second '.' in number at position ${i}`;
          return { error: new LexError(message, i) };
        }
        sawDot = true;
        i += 1;
      } else {
        break;
      }
    }

    const lexeme = source.slice(start, i);
    const token = makeToken(TOKEN.NUMBER, lexeme, parseFloat(lexeme), start, i - start);
    return { token };
  }
}
