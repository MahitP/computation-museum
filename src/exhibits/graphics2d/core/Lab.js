import { Bresenham } from './Bresenham.js';
import { computeSpans } from './ScanlineFill.js';
import { Raster } from './Raster.js';
import {
  identity, translation, scaling, rotation, compose, apply,
} from './Transform2D.js';

/**
 * The Graphics2D Laboratory's stepping core.
 *
 * `Transform2D`, `Bresenham`, `ScanlineFill` and `Raster` are each usable and
 * tested on their own; this ties them together behind the museum's exhibit
 * contract (`reset()` / `step()` / `state` / `events`) so a presenter can drive
 * one object instead of orchestrating four.
 *
 * The connect4 repository this exhibit draws on says its board was "drawn from
 * scratch… without relying on built-in tools." That claim is only inspectable
 * if the primitives step: one `step()` plots exactly one pixel for a line, or
 * fills exactly one scanline span for a polygon. Nothing here batches.
 *
 * The transform is applied to the shape's *control points* before rasterizing,
 * which is the honest ordering — a raster has no notion of a matrix, so a
 * visitor sees the matrix act on geometry and the rasterizer act on integers.
 */

export const PRIMITIVES = ['line', 'polygon'];

const DEFAULT_LINE = { x0: 2, y0: 3, x1: 25, y1: 14 };

/** A unit-ish triangle in shape space, scaled up by the transform below. */
const DEFAULT_POLYGON = [
  { x: 0, y: -5 },
  { x: 6, y: 5 },
  { x: -6, y: 5 },
];

export class Graphics2DLab {
  constructor({ width = 28, height = 20 } = {}) {
    this.raster = new Raster({ width, height });
    this.width = width;
    this.height = height;
    this._primitive = 'line';
    this._transform = { tx: 0, ty: 0, scale: 1, theta: 0 };
    this.reset();
  }

  /**
   * Rebuilds the layer stack and the pending work for the current primitive
   * and transform. Two layers, low index first, so the presenter can show
   * that draw order decides what paints over what: layer 0 holds a faint
   * reference grid mark at the shape's origin, layer 1 holds the primitive.
   */
  reset() {
    this.raster.reset();
    this._gridLayer = this.raster.addLayer();
    this._shapeLayer = this.raster.addLayer();
    this._events = [];
    this._plotted = 0;
    this._done = false;

    const m = this.matrix;
    const centre = apply(m, { x: 0, y: 0 });
    this.raster.setPixel(
      this._gridLayer,
      Math.round(centre.x + this.width / 2),
      Math.round(centre.y + this.height / 2),
      1,
    );

    if (this._primitive === 'line') {
      const a = this._toRaster(apply(m, { x: DEFAULT_LINE.x0 - 14, y: DEFAULT_LINE.y0 - 10 }));
      const b = this._toRaster(apply(m, { x: DEFAULT_LINE.x1 - 14, y: DEFAULT_LINE.y1 - 10 }));
      this._line = new Bresenham({ x0: a.x, y0: a.y, x1: b.x, y1: b.y });
      this._spans = null;
    } else {
      const pts = DEFAULT_POLYGON.map((p) => this._toRaster(apply(m, p)));
      this._line = null;
      this._spans = computeSpans(pts);
      this._spanIndex = 0;
    }

    return this.state;
  }

  /** Shape space is centred on the raster; rasters are integer-indexed from a corner. */
  _toRaster(p) {
    return {
      x: Math.round(p.x + this.width / 2),
      y: Math.round(p.y + this.height / 2),
    };
  }

  /** The composed transform, in the order a visitor reads it: scale, then rotate, then translate. */
  get matrix() {
    const { tx, ty, scale, theta } = this._transform;
    return compose(translation(tx, ty), compose(rotation(theta), scaling(scale, scale)));
  }

  get primitive() { return this._primitive; }

  get transform() { return { ...this._transform }; }

  setPrimitive(name) {
    if (!PRIMITIVES.includes(name)) throw new Error(`Graphics2DLab: unknown primitive "${name}"`);
    this._primitive = name;
    return this.reset();
  }

  /** Any subset of { tx, ty, scale, theta }; the rest keep their current value. */
  setTransform(next) {
    this._transform = { ...this._transform, ...next };
    return this.reset();
  }

  get state() {
    const lineState = this._line ? this._line.state : null;
    return {
      primitive: this._primitive,
      transform: { ...this._transform },
      matrix: this.matrix,
      width: this.width,
      height: this.height,
      plotted: this._plotted,
      done: this._done,
      // The error term is the algorithm — the presenter puts this on the
      // readout so a visitor watches the decision variable that chooses
      // between stepping the minor axis and holding it.
      error: lineState ? lineState.error : null,
      spanCount: this._spans ? this._spans.length : null,
      spanIndex: this._spans ? this._spanIndex : null,
      layerCount: this.raster.layerCount,
      buffer: this.raster.composite(),
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** One pixel for a line, one scanline span for a polygon. Never both, never a batch. */
  step() {
    if (this._done) return { done: true, events: [] };

    const events = [];

    if (this._primitive === 'line') {
      const before = this._line.state;
      const result = this._line.step();
      const after = this._line.state;
      this.raster.setPixel(this._shapeLayer, after.x, after.y, 2);
      this._plotted += 1;
      events.push({
        type: 'pixel', x: after.x, y: after.y, error: after.error, previousError: before.error,
      });
      if (result.done) {
        this._done = true;
        events.push({ type: 'complete', plotted: this._plotted });
      }
    } else {
      const span = this._spans[this._spanIndex];
      this.raster.fillSpan(this._shapeLayer, span.y, span.xStart, span.xEnd, 2);
      this._plotted += span.xEnd - span.xStart + 1;
      events.push({
        type: 'span', y: span.y, xStart: span.xStart, xEnd: span.xEnd, index: this._spanIndex,
      });
      this._spanIndex += 1;
      if (this._spanIndex >= this._spans.length) {
        this._done = true;
        events.push({ type: 'complete', plotted: this._plotted });
      }
    }

    this._events.push(...events);
    return { done: this._done, events };
  }

  /** Runs to completion, capped so a malformed shape fails fast rather than hanging. */
  run(maxSteps = 4096) {
    let guard = 0;
    while (!this._done && guard < maxSteps) { this.step(); guard += 1; }
    return this.state;
  }
}

export { identity, apply };
