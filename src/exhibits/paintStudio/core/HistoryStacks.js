/**
 * The dual-stack undo/redo the source project advertises as "a dual-stack
 * architecture for lossless operations". Two physical stacks: `undo` holds
 * everything that can be undone, `redo` holds everything an undo just
 * displaced. The one invariant that makes this the *classic* dual-stack
 * design rather than a single history list: pushing a new operation
 * abandons whatever redo branch existed, because that branch was only ever
 * a record of undone operations, and it is no longer valid once the
 * document has diverged from it.
 */
export class HistoryStacks {
  constructor() {
    this.reset();
  }

  reset() {
    this._undo = [];
    this._redo = [];
    this._events = [];
    return { undoDepth: 0, redoDepth: 0 };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  get undoDepth() { return this._undo.length; }

  get redoDepth() { return this._redo.length; }

  get undoStack() { return [...this._undo]; }

  get redoStack() { return [...this._redo]; }

  /** Pushes a new operation. Clears the redo stack — the invariant. */
  push(op) {
    this._undo.push(op);
    const redoCleared = this._redo.length;
    this._redo = [];
    this._events.push({ type: 'push', op, redoCleared });
    return { undoDepth: this.undoDepth, redoDepth: this.redoDepth };
  }

  /** Moves the top of undo onto redo. A no-op on an empty undo stack. */
  undo() {
    if (this._undo.length === 0) {
      this._events.push({ type: 'undo-empty' });
      return null;
    }
    const op = this._undo.pop();
    this._redo.push(op);
    this._events.push({ type: 'undo', op });
    return op;
  }

  /** Moves the top of redo back onto undo. A no-op on an empty redo stack. */
  redo() {
    if (this._redo.length === 0) {
      this._events.push({ type: 'redo-empty' });
      return null;
    }
    const op = this._redo.pop();
    this._undo.push(op);
    this._events.push({ type: 'redo', op });
    return op;
  }
}
