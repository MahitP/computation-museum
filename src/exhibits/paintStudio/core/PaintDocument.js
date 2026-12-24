/**
 * The easel's driving core — the registry contract's `reset()`/`step()`/
 * `state`/`events` object this exhibit will hand to its presenter, the same
 * role `Search` plays for Maze Explorer and `Board` plays for Connect4.
 *
 * It ties together the three lower-level modules: `StrokeSampler` collects
 * a stroke's raw pointer samples and `interpolate`s them into a dense path
 * on `endStroke`; `Rasterizer` stamps that path into the canvas buffer;
 * `HistoryStacks` remembers only *strokes* (not brush changes) so undo/redo
 * has something meaningful to reconstruct the canvas from — undoing a
 * stroke re-derives the buffer by replaying every remaining stroke from
 * scratch, rather than trying to "erase" pixels a later stroke may have
 * painted over too.
 */

import { StrokeSampler, interpolate, STROKE_SPACING } from './StrokeSampler.js';
import { Rasterizer } from './Rasterizer.js';
import { HistoryStacks } from './HistoryStacks.js';

// The gap-free step (see STROKE_SPACING), not the source project's 4, which left a
// default-width stroke dotted on this canvas.
const DEFAULT_SPACING = STROKE_SPACING;
const DEFAULT_BRUSH_WIDTH = 3;
const DEFAULT_COLOR = { r: 0, g: 0, b: 0 };

/** Packs 0-255 integer channels into a single number. Throws on any channel out of range. */
export function packPigment({ r, g, b }) {
  for (const [name, v] of [['r', r], ['g', g], ['b', b]]) {
    if (!Number.isInteger(v) || v < 0 || v > 255) {
      throw new Error(`packPigment: channel ${name} must be an integer 0-255, got ${v}`);
    }
  }
  return (r << 16) | (g << 8) | b;
}

/** Inverse of packPigment — always returns the exact channels that were packed. */
export function unpackPigment(value) {
  return {
    r: (value >> 16) & 0xff,
    g: (value >> 8) & 0xff,
    b: value & 0xff,
  };
}

export class PaintDocument {
  constructor({ width, height, spacing = DEFAULT_SPACING, brushWidth = DEFAULT_BRUSH_WIDTH } = {}) {
    this.width = width;
    this.height = height;
    this._spacing = spacing;
    this._defaultBrushWidth = brushWidth;
    this._sampler = new StrokeSampler();
    this._rasterizer = new Rasterizer({ width, height });
    this._history = new HistoryStacks();
    this.reset();
  }

  reset() {
    this._sampler.reset();
    this._rasterizer.reset();
    this._history.reset();
    this._brush = { width: this._defaultBrushWidth, color: { ...DEFAULT_COLOR } };
    this._events = [];
    return this.state;
  }

  get state() {
    return {
      buffer: this._rasterizer.buffer,
      strokes: this._history.undoStack,
      pendingSamples: this._sampler.samples,
      undoDepth: this._history.undoDepth,
      redoDepth: this._history.redoDepth,
      brush: { width: this._brush.width, color: { ...this._brush.color } },
    };
  }

  /**
   * The step `endStroke` densifies with. Exposed so a presenter previewing a stroke
   * still being sampled interpolates it exactly as committing it will: the preview
   * and the committed stroke used to read the same value from two places.
   */
  get spacing() { return this._spacing; }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** Replays every remaining stroke, in order, into a freshly cleared buffer. */
  _rebuildBuffer() {
    this._rasterizer.reset();
    for (const op of this._history.undoStack) {
      this._rasterizer.stampPath(op.path, op.width);
    }
  }

  _drainHistory() {
    for (const e of this._history.events) this._events.push(e);
  }

  step(command) {
    if (!command || typeof command.type !== 'string') {
      throw new Error('PaintDocument: step() requires a command with a type');
    }

    switch (command.type) {
      case 'sample': {
        this._sampler.addSample({ x: command.x, y: command.y });
        const event = { type: 'sample', x: command.x, y: command.y };
        this._events.push(event);
        return { done: false, events: [event] };
      }

      case 'endStroke': {
        const raw = this._sampler.samples;
        if (raw.length === 0) return { done: false, events: [] };

        const path = interpolate(raw, this._spacing);
        const op = {
          type: 'stroke',
          raw,
          path,
          width: this._brush.width,
          color: { ...this._brush.color },
        };
        this._history.push(op);
        this._drainHistory();
        this._sampler.reset();
        this._rebuildBuffer();

        const event = { type: 'stroke', width: op.width, color: op.color, points: path.length };
        this._events.push(event);
        return { done: false, events: [event] };
      }

      case 'undo': {
        const op = this._history.undo();
        this._drainHistory();
        if (op !== null) this._rebuildBuffer();
        const event = { type: 'undo', applied: op !== null };
        this._events.push(event);
        return { done: false, events: [event] };
      }

      case 'redo': {
        const op = this._history.redo();
        this._drainHistory();
        if (op !== null) this._rebuildBuffer();
        const event = { type: 'redo', applied: op !== null };
        this._events.push(event);
        return { done: false, events: [event] };
      }

      case 'setWidth': {
        if (!Number.isFinite(command.width) || command.width < 1) {
          throw new Error('PaintDocument: setWidth requires width >= 1');
        }
        this._brush.width = command.width;
        const event = { type: 'setWidth', width: command.width };
        this._events.push(event);
        return { done: false, events: [event] };
      }

      case 'setColor': {
        packPigment(command.color); // validates channel ranges
        this._brush.color = { ...command.color };
        const event = { type: 'setColor', color: { ...command.color } };
        this._events.push(event);
        return { done: false, events: [event] };
      }

      default:
        throw new Error(`PaintDocument: unknown command type '${command.type}'`);
    }
  }
}
