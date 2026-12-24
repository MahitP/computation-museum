/**
 * Stamps an interpolated stroke path into a small pixel buffer, one flat
 * `Uint8Array` of 0/1 — plain data, never a texture. A stamp at width 1
 * marks exactly the one cell under the sample; wider brushes mark a disc
 * (every cell within the brush radius of the sample). Marking is a set to
 * 1, not an increment, which is what makes stamping the same path twice
 * produce the identical buffer as stamping it once — pigment coverage
 * doesn't "build up" from redundant passes over the same pixel.
 */
export class Rasterizer {
  constructor({ width, height }) {
    if (!Number.isInteger(width) || width < 1) throw new Error('Rasterizer: width must be a positive integer');
    if (!Number.isInteger(height) || height < 1) throw new Error('Rasterizer: height must be a positive integer');
    this.width = width;
    this.height = height;
    this.reset();
  }

  reset() {
    this._buffer = new Uint8Array(this.width * this.height);
    return this.buffer;
  }

  get buffer() {
    return this._buffer;
  }

  index(x, y) {
    return y * this.width + x;
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  _stampPoint(cx, cy, brushWidth) {
    const radius = (brushWidth - 1) / 2;
    const r2 = radius * radius;
    const minX = Math.floor(cx - radius);
    const maxX = Math.ceil(cx + radius);
    const minY = Math.floor(cy - radius);
    const maxY = Math.ceil(cy + radius);

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        if (!this.inBounds(x, y)) continue;
        const dx = x - cx;
        const dy = y - cy;
        // Small epsilon guards the disc boundary against floating-point
        // rounding excluding a cell that is exactly on the radius.
        if (dx * dx + dy * dy <= r2 + 1e-9) this._buffer[this.index(x, y)] = 1;
      }
    }
  }

  /** Stamps every point of `path` (in canvas-space pixel coordinates) at `brushWidth`. */
  stampPath(path, brushWidth) {
    if (!Number.isFinite(brushWidth) || brushWidth < 1) {
      throw new Error('Rasterizer: brushWidth must be >= 1');
    }
    for (const p of path) this._stampPoint(Math.round(p.x), Math.round(p.y), brushWidth);
    return this.buffer;
  }
}
