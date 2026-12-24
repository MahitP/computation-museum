/**
 * Polynomial rolling hash, exposed one character at a time so the presenter
 * can turn a physical wheel one digit per character rather than jump
 * straight to the answer.
 *
 * value = (value * base + code) mod modulus, fed left to right.
 */
export class RollingHash {
  constructor({ base = 31, modulus } = {}) {
    if (!Number.isInteger(modulus) || modulus < 1) {
      throw new Error('RollingHash: modulus must be a positive integer');
    }
    this.base = base;
    this.modulus = modulus;
    this.reset();
  }

  reset() {
    this._value = 0;
    this._steps = [];
    return this._value;
  }

  get value() { return this._value; }

  get steps() { return [...this._steps]; }

  /** Feeds one character, updating and returning the running value. */
  feed(char) {
    const code = char.codePointAt(0);
    this._value = (this._value * this.base + code) % this.modulus;
    this._steps.push({ char, code, runningValue: this._value });
    return this._value;
  }

  /** One-shot hash of a whole word. Resets this instance's state first. */
  hash(word) {
    this.reset();
    for (const char of word) this.feed(char);
    return this._value;
  }
}
