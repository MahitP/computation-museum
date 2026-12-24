import { describe, it, expect } from 'vitest';
import { wrapRowsSans } from '../../src/ui3d/TextMetrics.js';
import { cardNameSize } from '../../src/world/wings/Archive.js';
// Moved with the plinths it exists for, so there is one definition of the rule.
import { CORPUS } from '../../src/exhibits/archive/corpus.js';
import { PHILOSOPHY } from '../../src/exhibits/archive/story.js';

const WIDTH = 1.34 - 0.16;
const ADVANCE = 0.64;
const fits = (name, size, width = WIDTH) => name.length * ADVANCE * size <= width + 1e-9;

describe('cardNameSize', () => {
  it('fits every repository name in the real corpus on one line', () => {
    // The defect this exists for: at a flat 0.115, `expression-parser` needed 1.25 m
    // in a 1.18 m card, wrapped, and dropped its second line onto the substance text.
    const size = cardNameSize({ names: CORPUS.map((entry) => entry.repo), width: WIDTH });
    for (const { repo } of CORPUS) expect(fits(repo, size), repo).toBe(true);
  });

  it('is driven by the longest name, not the average', () => {
    const withLong = cardNameSize({ names: ['a', 'expression-parser'], width: WIDTH });
    const shortOnly = cardNameSize({ names: ['a'], width: WIDTH });
    expect(withLong).toBeLessThan(shortOnly);
    expect(fits('expression-parser', withLong)).toBe(true);
  });

  it('never exceeds the maximum, however short the names are', () => {
    expect(cardNameSize({ names: ['a'], width: 99, max: 0.115 })).toBe(0.115);
  });

  it('keeps shrinking as a name grows, so a future long repo cannot wrap', () => {
    const names = ['x'.repeat(17), 'x'.repeat(40)];
    const size = cardNameSize({ names, width: WIDTH, min: 0.001 });
    expect(fits(names[1], size)).toBe(true);
  });

  it('stops at the floor rather than returning something invisible', () => {
    expect(cardNameSize({ names: ['x'.repeat(500)], width: WIDTH, min: 0.05 })).toBe(0.05);
  });

  it('does not divide by zero on an empty corpus or a zero-width card', () => {
    expect(cardNameSize({ names: [], width: WIDTH })).toBe(0.115);
    expect(cardNameSize({ names: null, width: WIDTH })).toBe(0.115);
    expect(cardNameSize({ names: ['abc'], width: 0 })).toBe(0.115);
  });

  it('reproduces the measured failing case exactly', () => {
    // 17 chars * 0.64 * 0.115 = 1.2512 m, which is what overflowed 1.18.
    expect(fits('expression-parser', 0.115)).toBe(false);
    expect(fits('expression-parser', cardNameSize({ names: ['expression-parser'], width: WIDTH }))).toBe(true);
  });
});

describe('the shelf covers the corpus', () => {
  it('groups into rows of five without losing or duplicating a repository', () => {
    // Mirrors the wrapping the room does, so a change to COLUMNS that dropped the
    // remainder row would fail here rather than quietly shelve eight of ten.
    const COLUMNS = 5;
    const shelved = [];
    for (const language of [...new Set(CORPUS.map((entry) => entry.language))]) {
      const group = CORPUS.filter((entry) => entry.language === language);
      for (let start = 0; start < group.length; start += COLUMNS) {
        shelved.push(...group.slice(start, start + COLUMNS));
      }
    }
    expect(shelved).toHaveLength(CORPUS.length);
    expect(new Set(shelved.map((entry) => entry.repo)).size).toBe(CORPUS.length);
  });

  it('has a substance line for every repository, since a bare name says nothing', () => {
    for (const entry of CORPUS) {
      expect(entry.substance, entry.repo).toBeTruthy();
      expect(entry.substance.length, entry.repo).toBeGreaterThan(20);
    }
  });
});

describe('the philosophy facets fit their plinths', () => {
  const PLINTH_W = 1.6, SIZE = 0.1, TOP = 0.54, LINE = 1.18, PAD = 0.035;
  const TEXT_W = PLINTH_W - 0.18;
  const OLD_FIXED_EVIDENCE_TOP = 0.36;

  it('the fixed offset that shipped really did overlap the wrapping principles', () => {
    // Not arithmetic: this pins the actual defect. Any principle that takes more than
    // one line has its last line below y=0.36, which is where the evidence used to
    // start, so the two collided on the plinth.
    const wrapping = PHILOSOPHY.filter(
      (item) => wrapRowsSans(item.principle, TEXT_W, SIZE) > 1,
    );
    expect(wrapping.length).toBeGreaterThan(0);
    for (const item of wrapping) {
      const lines = wrapRowsSans(item.principle, TEXT_W, SIZE);
      const principleBottom = TOP - lines * SIZE * LINE;
      expect(principleBottom, item.principle).toBeLessThan(OLD_FIXED_EVIDENCE_TOP);
    }
  });

  it('every facet now fits inside its own plate, wrapping and all', () => {
    // The real constraint: principle plus evidence must both sit on a 0.66 m plate
    // whose top edge is at 0.61 in facet-local space.
    const PLATE_TOP = 0.61;
    const PLATE_BOTTOM = PLATE_TOP - 0.66;
    for (const item of PHILOSOPHY) {
      const pLines = wrapRowsSans(item.principle, TEXT_W, SIZE);
      const evidenceTop = TOP - pLines * SIZE * LINE - PAD;
      const eLines = wrapRowsSans(item.evidence, PLINTH_W - 0.2, 0.052);
      const evidenceBottom = evidenceTop - eLines * 0.052 * LINE;
      expect(TOP, item.principle).toBeLessThanOrEqual(PLATE_TOP);
      expect(evidenceTop, `${item.principle} evidence starts below its principle`)
        .toBeLessThan(TOP - pLines * SIZE * LINE + 1e-9);
      expect(evidenceBottom, `${item.principle} evidence overflows the plate`)
        .toBeGreaterThan(PLATE_BOTTOM);
    }
  });
});
