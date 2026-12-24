import { describe, it, expect } from 'vitest';
import { HistoryStacks } from '../../src/exhibits/paintStudio/core/HistoryStacks.js';

describe('HistoryStacks — the dual-stack undo/redo', () => {
  it('push after undo clears the redo stack (the classic dual-stack invariant)', () => {
    const history = new HistoryStacks();
    history.push({ id: 1 });
    history.push({ id: 2 });
    history.undo(); // redo now holds { id: 2 }
    expect(history.redoDepth).toBe(1);

    history.push({ id: 3 }); // a fresh operation must invalidate the old redo branch
    expect(history.redoDepth).toBe(0);
    expect(history.redoStack).toEqual([]);
    expect(history.undoStack).toEqual([{ id: 1 }, { id: 3 }]);
  });

  it('undo then redo restores the identical stack contents', () => {
    const history = new HistoryStacks();
    history.push({ id: 'a' });
    history.push({ id: 'b' });
    const before = { undo: history.undoStack, redo: history.redoStack };

    const undone = history.undo();
    expect(undone).toEqual({ id: 'b' });
    const redone = history.redo();
    expect(redone).toEqual({ id: 'b' });

    expect(history.undoStack).toEqual(before.undo);
    expect(history.redoStack).toEqual(before.redo);
  });

  it('undo on an empty stack is a no-op, not an error', () => {
    const history = new HistoryStacks();
    expect(() => history.undo()).not.toThrow();
    expect(history.undo()).toBeNull();
    expect(history.undoDepth).toBe(0);
    expect(history.redoDepth).toBe(0);
  });

  it('redo on an empty stack is a no-op, not an error', () => {
    const history = new HistoryStacks();
    history.push({ id: 1 });
    expect(() => history.redo()).not.toThrow();
    expect(history.redo()).toBeNull();
  });

  it('depth counts on both stacks match the operations performed', () => {
    const history = new HistoryStacks();
    history.push({ id: 1 });
    history.push({ id: 2 });
    history.push({ id: 3 });
    expect(history.undoDepth).toBe(3);
    expect(history.redoDepth).toBe(0);

    history.undo();
    history.undo();
    expect(history.undoDepth).toBe(1);
    expect(history.redoDepth).toBe(2);

    history.redo();
    expect(history.undoDepth).toBe(2);
    expect(history.redoDepth).toBe(1);
  });

  it('reset() empties both stacks', () => {
    const history = new HistoryStacks();
    history.push({ id: 1 });
    history.undo();
    history.reset();
    expect(history.undoDepth).toBe(0);
    expect(history.redoDepth).toBe(0);
  });

  it('emits a push event carrying how many redo entries it just cleared', () => {
    const history = new HistoryStacks();
    history.push({ id: 1 });
    history.undo();
    history.events; // drain
    history.push({ id: 2 });
    const events = history.events;
    const pushEvent = events.find((e) => e.type === 'push');
    expect(pushEvent.redoCleared).toBe(1);
  });

  it('emits only structurally-cloneable events', () => {
    const history = new HistoryStacks();
    history.push({ id: 1, stroke: { points: [{ x: 0, y: 0 }] } });
    history.undo();
    history.redo();
    const events = history.events;
    expect(() => structuredClone(events)).not.toThrow();
    expect(events.length).toBeGreaterThan(0);
  });
});
