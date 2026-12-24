/**
 * Real, tested implementations of three classic image-processing stages,
 * operating on a plain RGB pixel buffer — never a texture, never a
 * replay. This is the half of the exhibit's honesty split that IS
 * genuine: only the input (`Frames.js`) is recorded; these transforms run
 * for real on whatever frame is handed to them.
 *
 * Every stage takes and returns the same plain shape: `{ width, height,
 * data }`, with `data` a flat, row-major typed array — 3 channels per
 * pixel coming in (greyscale), 1 channel per pixel from then on.
 */

/** Standard luma weights (ITU-R BT.601), rounded to the nearest integer per pixel. */
export function greyscale(frame) {
  const { width, height, data } = frame;
  const out = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return { width, height, data: out };
}

/**
 * Binarizes a greyscale frame: 1 (foreground) strictly below `level`, 0
 * (background) at and above it. The recorded frames paint their subject
 * darker than the background, so "foreground" here means "darker than
 * the threshold" — the exact opposite convention would just as validly
 * threshold the other way, but this exhibit is consistent about which one
 * it uses throughout.
 */
export function threshold(frame, level) {
  const { width, height, data } = frame;
  const out = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i += 1) {
    out[i] = data[i] < level ? 1 : 0;
  }
  return { width, height, data: out };
}

/**
 * Marks every foreground pixel that has at least one background neighbour
 * (4-connected), treating anything past the frame edge as background —
 * this is what makes a shape touching the border still show a contour on
 * that border, rather than needing to be fully enclosed.
 */
export function contour(frame) {
  const { width, height, data } = frame;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!data[i]) continue;
      const hasBackgroundNeighbour = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) return true;
        return data[ny * width + nx] === 0;
      });
      if (hasBackgroundNeighbour) out[i] = 1;
    }
  }
  return { width, height, data: out };
}
