/**
 * The pixel buffer this laboratory draws into, plus layer compositing —
 * the connect4 repo's claim that the board is "drawn from scratch...
 * including animated pieces... without relying on built-in tools", made
 * concrete as an ordered stack of plain `Uint8Array` layers. Compositing
 * walks the layers in index order (layer 0 first) so a later-added layer
 * always paints over an earlier one wherever it has a non-zero value —
 * that visible draw order is exactly what the exhibit's "layering with a
 * visible draw order" requirement means.
 *
 * 0 means "nothing painted here"; any other value is a painted pixel
 * (a colour index, a shade — whatever the presenter chooses it to mean).
 */
export class Raster {
  constructor({ width, height }) {
    if (!Number.isInteger(width) || width < 1) throw new Error('Raster: width must be a positive integer');
    if (!Number.isInteger(height) || height < 1) throw new Error('Raster: height must be a positive integer');
    this.width = width;
    this.height = height;
    this.reset();
  }

  reset() {
    this._layers = [];
    return this.layerCount;
  }

  get layerCount() {
    return this._layers.length;
  }

  index(x, y) {
    return y * this.width + x;
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  /** Adds a new, empty layer on top of every existing one. Returns its index. */
  addLayer() {
    this._layers.push(new Uint8Array(this.width * this.height));
    return this._layers.length - 1;
  }

  _layer(layerIndex) {
    const layer = this._layers[layerIndex];
    if (!layer) throw new Error(`Raster: no layer at index ${layerIndex}`);
    return layer;
  }

  setPixel(layerIndex, x, y, value) {
    const layer = this._layer(layerIndex);
    if (!this.inBounds(x, y)) return;
    layer[this.index(x, y)] = value;
  }

  /** Sets an inclusive horizontal run [xStart, xEnd] on row y — what ScanlineFill's spans feed into. */
  fillSpan(layerIndex, y, xStart, xEnd, value) {
    for (let x = xStart; x <= xEnd; x += 1) this.setPixel(layerIndex, x, y, value);
  }

  /** Merges every layer, low index first, so higher-index layers paint over lower ones. */
  composite() {
    const out = new Uint8Array(this.width * this.height);
    for (const layer of this._layers) {
      for (let i = 0; i < out.length; i += 1) {
        if (layer[i] !== 0) out[i] = layer[i];
      }
    }
    return out;
  }
}
