import { describe, it, expect } from 'vitest';
import { PaintDocument, packPigment, unpackPigment } from '../../src/exhibits/paintStudio/core/PaintDocument.js';
import { STROKE_SPACING } from '../../src/exhibits/paintStudio/core/StrokeSampler.js';

function strokeThrough(doc, points) {
  for (const p of points) doc.step({ type: 'sample', x: p.x, y: p.y });
  return doc.step({ type: 'endStroke' });
}

describe('PaintDocument — the easel core (reset/step/state/events contract)', () => {
  it('exposes reset(), step(), state, and events', () => {
    const doc = new PaintDocument({ width: 32, height: 32 });
    expect(typeof doc.reset).toBe('function');
    expect(typeof doc.step).toBe('function');
    expect(doc.state).toBeDefined();
    expect(doc.events).toBeDefined();
  });

  it('drawing a stroke rasterizes it onto the canvas buffer', () => {
    const doc = new PaintDocument({ width: 32, height: 32 });
    strokeThrough(doc, [{ x: 2, y: 2 }, { x: 10, y: 2 }]);
    const painted = [...doc.state.buffer].some((v) => v !== 0);
    expect(painted).toBe(true);
    expect(doc.state.strokes).toHaveLength(1);
  });

  it('undo then redo restores the identical document state (deep-compare)', () => {
    const doc = new PaintDocument({ width: 24, height: 24 });
    strokeThrough(doc, [{ x: 1, y: 1 }, { x: 8, y: 1 }]);
    strokeThrough(doc, [{ x: 1, y: 10 }, { x: 8, y: 10 }]);
    const before = doc.state;

    doc.step({ type: 'undo' });
    doc.step({ type: 'redo' });

    expect(doc.state).toEqual(before);
  });

  it('a new stroke after undo clears the redo stack', () => {
    const doc = new PaintDocument({ width: 24, height: 24 });
    strokeThrough(doc, [{ x: 1, y: 1 }, { x: 8, y: 1 }]);
    doc.step({ type: 'undo' });
    expect(doc.state.redoDepth).toBe(1);

    strokeThrough(doc, [{ x: 1, y: 10 }, { x: 8, y: 10 }]);
    expect(doc.state.redoDepth).toBe(0);
  });

  it('undo removes the stroke\'s pixels from the buffer (rebuilds from the remaining history)', () => {
    const doc = new PaintDocument({ width: 24, height: 24 });
    strokeThrough(doc, [{ x: 4, y: 4 }, { x: 4, y: 4 }]);
    const paintedAfterStroke = [...doc.state.buffer].filter((v) => v !== 0).length;
    expect(paintedAfterStroke).toBeGreaterThan(0);

    doc.step({ type: 'undo' });
    const paintedAfterUndo = [...doc.state.buffer].filter((v) => v !== 0).length;
    expect(paintedAfterUndo).toBe(0);
  });

  it('setWidth and setColor update the brush, visible in state', () => {
    const doc = new PaintDocument({ width: 16, height: 16 });
    doc.step({ type: 'setWidth', width: 5 });
    doc.step({ type: 'setColor', color: { r: 10, g: 20, b: 30 } });
    expect(doc.state.brush.width).toBe(5);
    expect(doc.state.brush.color).toEqual({ r: 10, g: 20, b: 30 });
  });

  it('a completed stroke records the raw samples alongside the interpolated path', () => {
    const doc = new PaintDocument({ width: 32, height: 32, spacing: 3 });
    strokeThrough(doc, [{ x: 0, y: 0 }, { x: 20, y: 0 }]);
    const stroke = doc.state.strokes[0];
    expect(stroke.raw).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }]);
    expect(stroke.path.length).toBeGreaterThan(stroke.raw.length);
  });

  it('reset() returns to an empty document', () => {
    const doc = new PaintDocument({ width: 16, height: 16 });
    strokeThrough(doc, [{ x: 1, y: 1 }, { x: 5, y: 5 }]);
    doc.reset();
    expect(doc.state.strokes).toEqual([]);
    expect(doc.state.undoDepth).toBe(0);
    expect([...doc.state.buffer].every((v) => v === 0)).toBe(true);
  });

  it('emits only structurally-cloneable events', () => {
    const doc = new PaintDocument({ width: 16, height: 16 });
    strokeThrough(doc, [{ x: 1, y: 1 }, { x: 5, y: 5 }]);
    doc.step({ type: 'undo' });
    const events = doc.events;
    expect(() => structuredClone(events)).not.toThrow();
    expect(events.length).toBeGreaterThan(0);
  });
});

describe('pigment channel round-trip', () => {
  it('unpacking a packed {r,g,b} returns the exact original channels', () => {
    const samples = [
      { r: 0, g: 0, b: 0 },
      { r: 255, g: 255, b: 255 },
      { r: 124, g: 7, b: 200 },
      { r: 1, g: 254, b: 33 },
    ];
    for (const channels of samples) {
      expect(unpackPigment(packPigment(channels))).toEqual(channels);
    }
  });

  it('rejects an out-of-range channel', () => {
    expect(() => packPigment({ r: 256, g: 0, b: 0 })).toThrow();
    expect(() => packPigment({ r: 0, g: -1, b: 0 })).toThrow();
  });
});

describe('PaintDocument — the default step paints a solid stroke', () => {
  it('densifies at STROKE_SPACING unless told otherwise, and says so', () => {
    expect(new PaintDocument({ width: 28, height: 20 }).spacing).toBe(STROKE_SPACING);
    expect(new PaintDocument({ width: 28, height: 20, spacing: 3 }).spacing).toBe(3);
  });

  it('commits a default-width stroke with no hole in it (audit-6: x 19 was missing)', () => {
    const doc = new PaintDocument({ width: 28, height: 20 });
    strokeThrough(doc, [{ x: 14, y: 10 }, { x: 24, y: 10 }]);
    const { buffer } = doc.state;
    for (let x = 13; x <= 25; x += 1) expect(buffer[10 * 28 + x], `x ${x}`).toBe(1);
    expect(buffer[10 * 28 + 12]).toBe(0);
    expect(buffer[10 * 28 + 26]).toBe(0);
  });
});
