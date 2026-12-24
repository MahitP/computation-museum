import { TOKEN } from './Tokens.js';

/** Raised (as a returned error, never thrown) when the token stream does not match the grammar. */
export class ParseError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'ParseError';
    this.position = position;
  }
}

/**
 * Recursive-descent parser over the grammar:
 *
 *   expression := term   (('+' | '-') term)*        left-associative
 *   term       := factor (('*' | '/') factor)*      left-associative
 *   factor     := NUMBER
 *               | '(' expression ')'
 *               | ('+' | '-') factor                unary, binds tighter than '*'
 *
 * Every node is stamped with a monotonically increasing `id` at the moment
 * it is constructed, so ids are always smaller in children than in the
 * parents built from them, and the `node` trace fires children-before-parents.
 */
export class Parser {
  constructor(tokens) {
    this.tokens = tokens;
  }

  parse() {
    this._pos = 0;
    this._nextId = 0;
    this._trace = [];
    this._depth = 0;

    try {
      const ast = this._expression();
      if (this._peek().type !== TOKEN.EOF) {
        throw new ParseError(
          `Unexpected token '${this._peek().lexeme}' at position ${this._peek().position}`,
          this._peek().position,
        );
      }
      return { ast, trace: this._trace, error: null };
    } catch (err) {
      if (err instanceof ParseError) {
        this._trace.push({ type: 'error', position: err.position, message: err.message });
        return { ast: null, trace: this._trace, error: err };
      }
      throw err;
    }
  }

  // -- grammar rules --------------------------------------------------

  _expression() {
    return this._binaryLevel('expression', ['+', '-'], () => this._term());
  }

  _term() {
    return this._binaryLevel('term', ['*', '/'], () => this._factor());
  }

  _binaryLevel(rule, ops, next) {
    this._enter(rule);
    let left = next();
    while (ops.includes(this._peekOp())) {
      const opToken = this._advance();
      const right = next();
      left = this._makeNode({ type: 'binary', op: opToken.lexeme, left, right, token: opToken });
    }
    this._exit(rule, left.id);
    return left;
  }

  _factor() {
    this._enter('factor');
    const token = this._peek();

    if (token.type === TOKEN.PLUS || token.type === TOKEN.MINUS) {
      this._advance();
      const operand = this._factor();
      const node = this._makeNode({ type: 'unary', op: token.lexeme, operand, token });
      this._exit('factor', node.id);
      return node;
    }

    if (token.type === TOKEN.NUMBER) {
      this._advance();
      const node = this._makeNode({ type: 'number', value: token.value, token });
      this._exit('factor', node.id);
      return node;
    }

    if (token.type === TOKEN.LPAREN) {
      this._advance();
      const inner = this._expression();
      this._expect(TOKEN.RPAREN, "Expected ')'");
      this._exit('factor', inner.id);
      return inner;
    }

    throw new ParseError(`Unexpected token '${token.lexeme || token.type}' at position ${token.position}`, token.position);
  }

  // -- helpers ----------------------------------------------------------

  _peek() {
    return this.tokens[this._pos];
  }

  _peekOp() {
    const token = this._peek();
    return token.type === TOKEN.PLUS || token.type === TOKEN.MINUS
      || token.type === TOKEN.STAR || token.type === TOKEN.SLASH
      ? token.lexeme
      : null;
  }

  _advance() {
    const token = this._peek();
    this._pos += 1;
    this._trace.push({ type: 'consume', token });
    return token;
  }

  _expect(type, message) {
    const token = this._peek();
    if (token.type !== type) {
      throw new ParseError(`${message} at position ${token.position}`, token.position);
    }
    return this._advance();
  }

  _makeNode(node) {
    node.id = this._nextId;
    this._nextId += 1;
    this._trace.push({ type: 'node', node });
    return node;
  }

  _enter(rule) {
    this._trace.push({ type: 'enter', rule, depth: this._depth, position: this._peek().position });
    this._depth += 1;
  }

  _exit(rule, nodeId) {
    this._depth -= 1;
    this._trace.push({ type: 'exit', rule, depth: this._depth, nodeId: nodeId ?? null });
  }
}
