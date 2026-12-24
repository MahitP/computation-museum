/**
 * How troika will wrap a string, worked out synchronously, before troika has.
 *
 * Pure: no three.js, no troika, no DOM. troika lays text out in a worker and reports
 * the result in a callback, which is no use to a panel that has to be sized, or a
 * second block placed under the first, while the scene is being built. Every panel
 * that guessed instead shipped broken:
 *
 *  - The briefing lecterns and reflection cards counted rows as
 *    `ceil(chars / charsPerLine)`. That is a lower bound, not the count: troika wraps
 *    at spaces and hyphens, so each ragged line end costs about half a word, and the
 *    0.005 em letter spacing was left out of the advance. Eleven of the sixteen
 *    lecterns had a section one row longer than reserved, overlapping the next
 *    section's first line by 3.5 cm, and seven of the eleven cards hung their last
 *    row off the bottom of the board (audit-6, audit-7).
 *  - The wall plaques asked troika for its measurement before troika had made it, got
 *    an empty box, and fell back to "about two lines" for bodies of five and six.
 *
 * So this is troika's own greedy wrap, replayed: the same break characters
 * (`BREAK_AFTER_CHARS`, troika-three-text esm.js:833), the same overflow test
 * (`glyphX + glyphWidth > maxWidth`, for a non-space glyph that is not the first on its
 * line, esm.js:1007), the same back-up to the last break point, and the default
 * `overflowWrap: 'normal'`, which lets a single unbreakable word overrun rather than
 * splitting it. tests/presenters/TroikaWrap.test.js runs troika's real typesetter on
 * the real fonts in node and checks the mono count is troika's, exactly, for every
 * briefing section, reflection, wing-sign question and Archive core and timeline
 * text, and that the Inter count is never short on any plaque.
 *
 * Exact for the mono face, whose every glyph in this museum's text advances 0.6 em
 * (checked over the font's hmtx for every character in briefings.js and
 * reflections.js). For Inter it is an estimate: the advances below are exact, but
 * troika also applies the font's GPOS kerning, which this does not. Kerning in running
 * text is almost all negative, so the estimate errs towards one row too many, never
 * too few; the Plaque re-measures from troika's own result when it arrives.
 */

/** JetBrains Mono's advance, in em, for every glyph this museum draws. */
export const MONO_ADVANCE = 0.6;

/** Whitespace that may break a line: every space except the no-break space. */
const BREAKING_SPACE = /[^\S ]/;
/** troika's `BREAK_AFTER_CHARS`: a line may end after any of these. */
const BREAK_AFTER = /[^\S ]|[\-|­‐‒-—‧⁖⸗⹀]/;

/**
 * Inter Regular's advance widths in font units (2048 to the em), for U+0020..U+007E,
 * read from public/fonts/Inter-Regular.ttf's hmtx table.
 */
const INTER_UNITS = 2048;
const INTER_ASCII = [
  576, 589, 954, 1297, 1314, 2011, 1319, 614, 747, 747, 1026, 1355, 590, 942, 590, 738,
  1292, 833, 1249, 1265, 1323, 1215, 1270, 1159, 1267, 1270, 590, 618, 1355, 1355, 1355, 1047,
  1978, 1413, 1340, 1496, 1478, 1231, 1209, 1528, 1522, 550, 1169, 1376, 1158, 1850, 1543, 1566,
  1308, 1566, 1318, 1314, 1322, 1524, 1413, 2018, 1397, 1390, 1288, 747, 738, 747, 965, 934,
  661, 1150, 1254, 1170, 1254, 1194, 758, 1256, 1211, 496, 496, 1124, 496, 1794, 1210, 1228,
  1254, 1254, 771, 1081, 670, 1211, 1151, 1676, 1118, 1151, 1131, 873, 681, 873, 1355,
];
/** The non-ASCII punctuation the museum's prose uses, from the same table. */
const INTER_EXTRA = new Map([
  ['—', 2048], ['–', 1024], ['’', 534], ['‘', 534], ['“', 902],
  ['”', 902], ['·', 590], ['×', 1355], ['é', 1194], ['…', 1770],
]);
/** Wider than any lowercase letter, so an unlisted glyph over-estimates rather than under. */
const INTER_FALLBACK = 0.75;

/** Inter Regular's advance for one character, in em. */
export function interAdvance(ch) {
  const code = ch.codePointAt(0);
  if (code >= 0x20 && code <= 0x7e) return INTER_ASCII[code - 0x20] / INTER_UNITS;
  const extra = INTER_EXTRA.get(ch);
  return extra === undefined ? INTER_FALLBACK : extra / INTER_UNITS;
}

const monoAdvance = () => MONO_ADVANCE;

/**
 * The lines troika will produce, each with its trailing spaces (and any `\n`) still
 * on it. `size` and `maxWidth` in metres, `letterSpacing` in em as troika takes it,
 * `advanceOf(ch)` in em.
 */
export function wrapLines(text, {
  maxWidth = Infinity, size, letterSpacing = 0, advanceOf = monoAdvance,
} = {}) {
  const spacing = letterSpacing * size;
  const lines = [];
  let line = [];
  // Where the next glyph's left edge goes, measured from the current line's start.
  let penX = 0;

  for (const ch of Array.from(String(text ?? ''))) {
    const width = advanceOf(ch) * size;

    if (line.length && !BREAKING_SPACE.test(ch) && penX + width > maxWidth) {
      // Break after the last glyph that allows it: immediately before this one if it
      // can, else back up through the line. No break point means no break.
      let split = -1;
      for (let i = line.length - 1; i >= 0; i--) {
        if (BREAK_AFTER.test(line[i].ch)) { split = i + 1; break; }
      }
      if (split >= 0) {
        lines.push(line.slice(0, split));
        const rest = line.slice(split);
        const shift = rest.length ? rest[0].x : penX;
        line = rest.map((glyph) => ({ ch: glyph.ch, x: glyph.x - shift }));
        penX -= shift;
      }
    }

    line.push({ ch, x: penX });
    penX += width + spacing;

    if (ch === '\n') {
      lines.push(line);
      line = [];
      penX = 0;
    }
  }
  lines.push(line);
  return lines.map((glyphs) => glyphs.map((glyph) => glyph.ch).join(''));
}

/** Rows a mono (JetBrains Mono) string takes at `size` in `maxWidth`. Exact. */
export function wrapRowsMono(text, maxWidth, size, letterSpacing = 0) {
  return wrapLines(text, { maxWidth, size, letterSpacing }).length;
}

/** Rows an Inter string takes. An estimate that never undercounts by kerning. */
export function wrapRowsSans(text, maxWidth, size, letterSpacing = 0) {
  return wrapLines(text, { maxWidth, size, letterSpacing, advanceOf: interAdvance }).length;
}

/**
 * The widest line, in metres, without its trailing spaces: what troika reports as the
 * block's width for left-aligned text. For a centred single line, half of it either
 * side of the anchor.
 */
export function blockWidth(text, {
  maxWidth = Infinity, size, letterSpacing = 0, advanceOf = monoAdvance,
} = {}) {
  let widest = 0;
  for (const raw of wrapLines(text, { maxWidth, size, letterSpacing, advanceOf })) {
    const chars = Array.from(raw.replace(/\s+$/u, ''));
    if (!chars.length) continue;
    // Letter spacing follows every glyph but the last.
    const width = chars.reduce((sum, ch) => sum + advanceOf(ch) * size, 0)
      + (chars.length - 1) * letterSpacing * size;
    widest = Math.max(widest, width);
  }
  return widest;
}
