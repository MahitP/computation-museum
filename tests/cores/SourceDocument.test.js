import { describe, it, expect } from 'vitest';
import {
  SourceDocument, HELLO_WORLD_SOURCE, HELLO_WORLD_META,
} from '../../src/exhibits/helloWorld/core/SourceDocument.js';

describe('HELLO_WORLD_SOURCE', () => {
  it('is the verbatim source, declaring the class', () => {
    expect(HELLO_WORLD_SOURCE).toContain('public class HelloWorld');
  });

  it('prints from the constructor rather than from main', () => {
    const lines = HELLO_WORLD_SOURCE.split('\n');
    const printIndex = lines.findIndex((l) => l.includes('System.out.println'));
    const ctorIndex = lines.findIndex((l) => l.includes('public HelloWorld()'));
    const mainIndex = lines.findIndex((l) => l.includes('static void main'));
    expect(ctorIndex).toBeGreaterThan(-1);
    expect(printIndex).toBeGreaterThan(ctorIndex);
    expect(printIndex).toBeLessThan(mainIndex);
  });

  it('constructs an instance in main', () => {
    expect(HELLO_WORLD_SOURCE).toContain('HelloWorld app = new HelloWorld();');
  });

  it('prints exactly "Hello World" with no trailing punctuation', () => {
    expect(HELLO_WORLD_SOURCE).toContain('System.out.println("Hello World");');
  });

  it('preserves the original tab indentation rather than normalising it', () => {
    expect(HELLO_WORLD_SOURCE).toContain('\t');
  });
});

describe('HELLO_WORLD_META', () => {
  it('records the real first-commit date', () => {
    expect(HELLO_WORLD_META.firstCommit).toBe('2026-04-13');
  });

  it('names the repository', () => {
    expect(HELLO_WORLD_META.repository).toBe('MahitP/hello-world');
  });

  it('reports a line count matching the source', () => {
    expect(HELLO_WORLD_META.lineCount).toBe(HELLO_WORLD_SOURCE.split('\n').length);
  });
});

describe('SourceDocument', () => {
  it('splits the source into lines', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    expect(doc.lineCount).toBe(HELLO_WORLD_SOURCE.split('\n').length);
    expect(doc.lines[0]).toBe('public class HelloWorld');
  });

  it('starts with nothing revealed', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    expect(doc.state.revealed).toBe(0);
    expect(doc.done).toBe(false);
  });

  it('reveals one line per step', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    doc.step();
    expect(doc.state.revealed).toBe(1);
    doc.step();
    expect(doc.state.revealed).toBe(2);
  });

  it('emits a lineRevealed event carrying the line text and index', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    const { events } = doc.step();
    expect(events).toEqual([
      { type: 'lineRevealed', index: 0, text: 'public class HelloWorld' },
    ]);
  });

  it('drains events so the same event is not delivered twice', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    doc.step();
    expect(doc.events).toEqual([]);
  });

  it('reports done after the last line', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    for (let i = 0; i < doc.lineCount; i += 1) doc.step();
    expect(doc.done).toBe(true);
  });

  it('emits a printed event when the println line is revealed', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    let printed = null;
    while (!doc.done && printed === null) {
      const { events } = doc.step();
      printed = events.find((e) => e.type === 'printed') ?? null;
    }
    expect(printed).toEqual({ type: 'printed', text: 'Hello World' });
  });

  it('reports done and emits nothing further once exhausted', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    for (let i = 0; i < doc.lineCount; i += 1) doc.step();
    const result = doc.step();
    expect(result.done).toBe(true);
    expect(result.events).toEqual([]);
  });

  it('resets to the initial state', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    doc.step(); doc.step();
    doc.reset();
    expect(doc.state.revealed).toBe(0);
    expect(doc.done).toBe(false);
  });

  it('handles an empty source without throwing', () => {
    const doc = new SourceDocument('');
    expect(doc.done).toBe(true);
    expect(doc.step().events).toEqual([]);
  });

  it('exposes state as a structurally cloneable snapshot', () => {
    const doc = new SourceDocument(HELLO_WORLD_SOURCE);
    doc.step();
    expect(() => structuredClone(doc.state)).not.toThrow();
  });
});
