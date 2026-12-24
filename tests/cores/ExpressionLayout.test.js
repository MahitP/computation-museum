import { describe, it, expect } from 'vitest';
import { Lexer } from '../../src/exhibits/expressionParser/core/Lexer.js';
import { Parser } from '../../src/exhibits/expressionParser/core/Parser.js';
import { layoutTree } from '../../src/exhibits/expressionParser/core/TreeLayout.js';
import {
  MAX_INPUT, TOKEN_TILE, monoWidth, fitMonoSize, acceptInput, displayedError, wrapMonoRows,
  layoutTokenStrip, frameTopAt, fitTree,
} from '../../src/exhibits/expressionParser/presenter/ExpressionLayout.js';
import { DEFAULT_FRAME_WIDTH } from '../../src/core/DockFraming.js';

/**
 * The Expression Parser's fit-to-bounds arithmetic, against the real Lexer and
 * Parser. Every number here was a defect in audit-6: a rail wider than the
 * frame, a root above it, numerals wider than their tiles, an input with no
 * end.
 */

const LABEL = 0.105; // TYPE_SCALE.label
const SEED = '12 + 7 * (3 - 1)';

const lexemes = (source) => new Lexer(source).tokenize().tokens
  .filter((t) => t.type !== 'EOF')
  .map((t) => t.lexeme);
const treeOf = (source) => new Parser(new Lexer(source).tokenize().tokens).parse().ast;

/** The AST's fit exactly as ExpressionParserExhibit asks for it. */
const BASE_Y = 1.62 + 0.34;
const MAX_TOP = frameTopAt({ cameraY: 2.27, lookAtY: 2.15, dockDistance: 2.5, planeDistance: 2.5 - 0.23 }) - 0.02;
const fitFor = (source) => {
  const unit = layoutTree(treeOf(source), { xGap: 1, yGap: 1 });
  return fitTree({
    leaves: unit.width + 1, depth: unit.depth, xGap: 0.4, yGap: 0.42, chipSize: 0.28, baseY: BASE_Y, maxTop: MAX_TOP,
  });
};
const rootTop = (source) => {
  const fit = fitFor(source);
  const { depth } = layoutTree(treeOf(source), { xGap: 1, yGap: 1 });
  return BASE_Y + depth * fit.yGap + fit.chipSize / 2;
};

/** Inputs at or near the length cap that stress each axis of the layout. */
const STRESS = [
  SEED,
  '1+2+3+4+5+6+7+8+9', // 17 one-character tokens, depth 8
  '((((((((1))))))))', // 17 tokens, depth 0
  '-----------------1', // 18 characters, depth 17
  '123456789012345678', // one 18-digit numeral
  '3.14159 * 2.71828', // two long numerals
  '1*2*3*4*5*6*7*8*9',
  '(1+2)*(3+4)*(5+6)',
];

describe('the input line', () => {
  it('holds MAX_INPUT characters and ignores the rest', () => {
    expect(MAX_INPUT).toBe(18);
    expect(acceptInput('1234567890', 4)).toBe('1234');
    expect(acceptInput('12', 0)).toBe('');
    expect(acceptInput('x', -3)).toBe('');
  });

  it('keeps printable ASCII, so a lex error still teaches, and drops what the font lacks', () => {
    // Each of these, rendered, made troika fetch a fallback glyph from a CDN.
    expect(acceptInput('1+א+ا++\u{1F600}2', 99)).toBe('1++++2');
    expect(acceptInput('12 @ x', 99)).toBe('12 @ x');
    expect(acceptInput('\t\n', 99)).toBe('');
  });

  it('every stress input is within the cap', () => {
    for (const s of STRESS) expect(s.length, s).toBeLessThanOrEqual(MAX_INPUT);
  });
});

describe('error messages as the exhibit shows them', () => {
  it("drop the trailing ' at position N', and nothing else", () => {
    expect(displayedError("Unrecognized character 'x' at position 12")).toBe("Unrecognized character 'x'");
    expect(displayedError('Division by zero at position 4')).toBe('Division by zero');
    expect(displayedError("Expected ')'")).toBe("Expected ')'");
    expect(displayedError("Unexpected token 'at position'")).toBe("Unexpected token 'at position'");
    expect(displayedError(null)).toBe('');
  });

  it('wrap greedily at spaces, never inside a word', () => {
    expect(wrapMonoRows('', 10)).toBe(1);
    expect(wrapMonoRows('Division by zero', 10)).toBe(2); // 'Division' / 'by zero'
    expect(wrapMonoRows('Division by zero at position 4', 10)).toBe(3); // what touched RESULT
    expect(wrapMonoRows('abcdefghijklmnop', 4)).toBe(1); // one word overflows rather than splits
  });
});

describe('layoutTokenStrip', () => {
  it('draws the seed exactly as authored: 9 tiles on a 0.42 m pitch, 3.72 m end to end', () => {
    const { scale, extent, tiles } = layoutTokenStrip(lexemes(SEED), { labelSize: LABEL });
    expect(tiles).toHaveLength(9);
    expect(scale).toBe(1);
    expect(extent).toBeCloseTo(8 * 0.42 + 0.36, 9);
    for (let i = 1; i < tiles.length; i += 1) expect(tiles[i].x - tiles[i - 1].x).toBeCloseTo(0.42, 9);
    expect(tiles[0].x + tiles[8].x).toBeCloseTo(0, 9); // centred
  });

  it('keeps ten or more tokens inside the frame (10 used to make a 4.14 m rail)', () => {
    const ten = layoutTokenStrip(lexemes('1+2+3+4+5+'), { labelSize: LABEL });
    expect(ten.tiles).toHaveLength(10);
    expect(ten.extent).toBeLessThanOrEqual(DEFAULT_FRAME_WIDTH + 1e-9);
  });

  it('for every stress input: inside the frame, no tile touching the next, every lexeme inside its tile', () => {
    for (const source of STRESS) {
      const words = lexemes(source);
      const { scale, extent, tiles } = layoutTokenStrip(words, { labelSize: LABEL });
      expect(extent, source).toBeLessThanOrEqual(DEFAULT_FRAME_WIDTH + 1e-9);
      expect(tiles[0].x - tiles[0].width / 2, source).toBeGreaterThanOrEqual(-DEFAULT_FRAME_WIDTH / 2 - 1e-9);
      for (let i = 1; i < tiles.length; i += 1) {
        const gap = (tiles[i].x - tiles[i].width / 2) - (tiles[i - 1].x + tiles[i - 1].width / 2);
        expect(gap, source).toBeCloseTo(TOKEN_TILE.gap * scale, 9);
      }
      words.forEach((w, i) => {
        expect(monoWidth(w.length, LABEL * scale), `${source} '${w}'`).toBeLessThanOrEqual(tiles[i].width + 1e-9);
      });
    }
  });

  it("widens the tile for a long numeral: '3.14159' (0.44 m of glyphs) no longer runs into its neighbour", () => {
    const { tiles } = layoutTokenStrip(['3.14159', '*', '2'], { labelSize: LABEL });
    expect(monoWidth(7, LABEL)).toBeCloseTo(0.441, 3);
    expect(tiles[0].width).toBeGreaterThanOrEqual(0.441 + 2 * TOKEN_TILE.pad - 1e-9);
    expect(tiles[1].width).toBe(TOKEN_TILE.width);
  });

  it('is empty for no tokens', () => {
    expect(layoutTokenStrip([], { labelSize: LABEL })).toEqual({ scale: 1, extent: 0, tiles: [] });
  });
});

describe('the AST fit', () => {
  it("puts the frame's top edge at 3.39 m on the tree's plane, as the audit measured", () => {
    expect(MAX_TOP + 0.02).toBeCloseTo(3.3895, 3);
  });

  it('draws the seed tree as authored (depth 3, root top 3.36 m)', () => {
    expect(fitFor(SEED).scale).toBe(1);
    expect(rootTop(SEED)).toBeCloseTo(3.36, 9);
  });

  it("scales '1+2+3+4+5' (root once at 3.64 m) to fit, and every stress tree too", () => {
    expect(fitFor('1+2+3+4+5').scale).toBeCloseTo(0.774, 3);
    expect(fitFor('1+2+3+4+5+6+7+8+9').scale).toBeCloseTo(0.403, 3);
    expect(fitFor('-----------------1').scale).toBeCloseTo(0.194, 3);
    for (const source of STRESS) {
      const fit = fitFor(source);
      expect(rootTop(source), source).toBeLessThanOrEqual(MAX_TOP + 1e-9);
      const { width } = layoutTree(treeOf(source), { xGap: fit.xGap, yGap: fit.yGap });
      expect(width + fit.chipSize, source).toBeLessThanOrEqual(DEFAULT_FRAME_WIDTH + 1e-9);
    }
  });

  it('scales chips with the gaps, so a squeezed tree never stacks chips into each other', () => {
    for (const source of STRESS) {
      const fit = fitFor(source);
      expect(fit.chipSize, source).toBeLessThan(fit.yGap);
      expect(fit.chipSize, source).toBeLessThan(fit.xGap);
    }
  });

  it('fitMonoSize shrinks a long label to its width and leaves a short one alone', () => {
    expect(fitMonoSize('7', 0.252, LABEL)).toBe(LABEL);
    // '3.14159' at label size is 0.441 m; on a 0.28 m chip's 0.252 m face it must shrink.
    const size = fitMonoSize('3.14159', 0.252, LABEL);
    expect(monoWidth(7, size)).toBeCloseTo(0.252, 9);
  });
});
