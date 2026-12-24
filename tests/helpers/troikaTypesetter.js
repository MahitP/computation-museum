import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * troika's real typesetter, run on the main thread in node against the museum's own
 * font files, for checking synchronous layout estimates against the real thing.
 *
 * troika normally typesets in a worker against a fetched font. Its worker modules all
 * have a main-thread form (`onMainThread`), and the typesetter needs only two browser
 * globals to run there: `self` (for `self.performance`) and `XMLHttpRequest` (to load
 * the font). Both are supplied only if missing, and `restoreGlobals` takes back the
 * ones this added, for a test file's `afterAll`. `metricsOnly` skips the SDF atlas,
 * which needs a canvas. Nothing is fetched: the stand-in XHR reads the file from disk.
 */
const FONT_DIR = resolve('public/fonts');
export const MONO = `file://${FONT_DIR}/JetBrainsMono-Regular.ttf`;
export const SANS = `file://${FONT_DIR}/Inter-Regular.ttf`;

let typesetter = null;
const added = [];

/** Removes the globals `typeset` installed. */
export function restoreGlobals() {
  for (const name of added.splice(0)) delete globalThis[name];
}

async function load() {
  if (typesetter) return typesetter;
  if (!('self' in globalThis)) { globalThis.self = globalThis; added.push('self'); }
  if (!('XMLHttpRequest' in globalThis)) added.push('XMLHttpRequest');
  globalThis.XMLHttpRequest ??= class LocalFontRequest {
    open(method, url) { this.url = url; }

    send() {
      queueMicrotask(() => {
        const bytes = readFileSync(this.url.replace(/^file:\/\//, ''));
        this.response = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        this.status = 200;
        this.onload();
      });
    }
  };
  const { typesetterWorkerModule } = await import('troika-three-text');
  typesetter = await typesetterWorkerModule.onMainThread._getInitResult();
  return typesetter;
}

/** troika's block for `text`, as `Text` would lay it out (left-aligned, normal wrap). */
export async function typeset({
  text, font, fontSize, maxWidth = Infinity, letterSpacing = 0, lineHeight = 1.45,
}) {
  const ts = await load();
  return new Promise((done) => ts.typeset({
    text, font, fontSize, maxWidth, letterSpacing, lineHeight,
    sdfGlyphSize: 64, anchorX: 0, anchorY: 0, textAlign: 'left',
    whiteSpace: 'normal', overflowWrap: 'normal', unicodeFontsURL: null, metricsOnly: true,
  }, done));
}

/** How many rows troika set `text` in. */
export async function troikaRows(options) {
  const { lineHeight = 1.45, fontSize } = options;
  const [, y0, , y1] = (await typeset(options)).blockBounds;
  return Math.round((y1 - y0) / (lineHeight * fontSize));
}
