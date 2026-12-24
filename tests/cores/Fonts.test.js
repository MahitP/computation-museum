import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { restoreGlobals, typeset, MONO, SANS } from '../helpers/troikaTypesetter.js';

/** The two shipped faces are cut down and their outlines merged by scripts/fonts.py. */

const read = (url) => readFileSync(url.replace('file://', ''));

/** Just enough TrueType to ask two questions: which characters, and how many outlines. */
function face(url) {
  const bytes = read(url);
  const tables = {};
  for (let i = 0; i < bytes.readUInt16BE(4); i += 1) {
    const at = 12 + i * 16;
    tables[bytes.toString('latin1', at, at + 4)] = bytes.readUInt32BE(at + 8);
  }
  const glyphOf = new Map();
  for (let i = 0; i < bytes.readUInt16BE(tables.cmap + 2); i += 1) {
    const at = tables.cmap + bytes.readUInt32BE(tables.cmap + 4 + i * 8 + 4);
    if (bytes.readUInt16BE(at) !== 4) continue;
    const segments = bytes.readUInt16BE(at + 6);
    for (let s = 0; s < segments; s += 2) {
      const end = bytes.readUInt16BE(at + 14 + s);
      const start = bytes.readUInt16BE(at + 16 + segments + s);
      const delta = bytes.readUInt16BE(at + 16 + 2 * segments + s);
      const offsetAt = at + 16 + 3 * segments + s;
      const offset = bytes.readUInt16BE(offsetAt);
      for (let c = start; c <= end && c !== 0xffff; c += 1) {
        const glyph = offset ? bytes.readUInt16BE(offsetAt + offset + 2 * (c - start)) : c;
        glyphOf.set(c, (glyph + delta) & 0xffff);
      }
    }
  }
  const outlines = (char) => {
    const glyph = glyphOf.get(char.codePointAt(0));
    const long = bytes.readInt16BE(tables.head + 50) === 1;
    const at = long ? bytes.readUInt32BE(tables.loca + glyph * 4) : bytes.readUInt16BE(tables.loca + glyph * 2) * 2;
    return bytes.readInt16BE(tables.glyf + at);
  };
  return { has: (char) => glyphOf.has(char.codePointAt(0)), outlines };
}

describe('the shipped fonts', () => {
  afterAll(restoreGlobals);

  it.each([['sans', SANS], ['mono', MONO]])('%s draws each letter as merged outlines', (_, url) => {
    const { outlines } = face(url);
    expect(Object.fromEntries([...'tfTeu8'].map((c) => [c, outlines(c)]))).toEqual({ t: 1, f: 1, T: 1, e: 2, u: 1, 8: 3 });
  });

  it('between them cover every character the museum spells out', () => {
    const [sans, mono] = [face(SANS), face(MONO)];
    const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
    expect(ascii.filter((c) => !sans.has(c) || !mono.has(c))).toEqual([]);
    // TextMetrics names characters only to say where a line may break.
    const strings = readdirSync('src', { recursive: true })
      .filter((f) => f.endsWith('.js') && !f.startsWith('site') && !f.endsWith('TextMetrics.js'))
      .flatMap((f) => readFileSync(`src/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').match(/[^\x00-\x7f]/g) ?? []);
    expect([...new Set(strings)].filter((c) => !sans.has(c) && !mono.has(c))).toEqual([]);
  });

  it('keeps the spacing between letters', async () => {
    const { blockBounds } = await typeset({ text: 'Computation', font: SANS, fontSize: 1 });
    // hb-shape's advance for the word, in ems.
    expect(blockBounds[2]).toBeCloseTo(12417 / 2048, 3);
  });
});
