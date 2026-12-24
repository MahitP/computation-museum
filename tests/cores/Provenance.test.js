import { describe, it, expect } from 'vitest';
import { classifyOrigin, repositoriesIn, summarise, tallyLanguages } from '../../src/exhibits/archive/core/Provenance.js';
import { BRIEFINGS } from '../../src/exhibits/briefings.js';
import { CORPUS } from '../../src/exhibits/archive/corpus.js';

describe('classifyOrigin', () => {
  it('recognises the three documented cases', () => {
    expect(classifyOrigin('A port of MahitP/game-2048 — "a secondary lock matrix."')).toBe('port');
    expect(classifyOrigin('A port. The same MahitP/blackjack-cli files as upstairs.')).toBe('port');
    expect(classifyOrigin('Hybrid. The maze comes from MahitP/maze-explorer; the searches are this museum’s.')).toBe('hybrid');
    expect(classifyOrigin('An instrument of this museum, putting the structures side by side.')).toBe('instrument');
  });

  it('returns null rather than guessing at a line it cannot classify', () => {
    // The whole reason this returns null: a vague line must be visible as a
    // problem, not quietly counted as the most flattering of the three.
    for (const vague of ['Based on Mahit’s work.', 'Inspired by a project.', '', '   ', null, undefined, 42]) {
      expect(classifyOrigin(vague), JSON.stringify(vague)).toBeNull();
    }
  });

  it('does not let "port" shadow a line that is really an instrument or a hybrid', () => {
    // Ordering matters: an instrument line may well mention porting elsewhere in
    // the sentence, and the opening word is what the rule keys on.
    expect(classifyOrigin('An instrument. A port of nothing — this museum built it.')).toBe('instrument');
    expect(classifyOrigin('Hybrid. A port of MahitP/tictactoe plus this museum’s search.')).toBe('hybrid');
  });

  it('classifies on the opening word, not a mention buried mid-sentence', () => {
    expect(classifyOrigin('This museum wrote it; compare a port of something else.')).toBeNull();
  });
});

describe('repositoriesIn', () => {
  it('pulls every distinct repository named, in order of first mention', () => {
    expect(repositoriesIn('Hybrid. MahitP/tictactoe and MahitP/connect4, then MahitP/tictactoe again.'))
      .toEqual(['tictactoe', 'connect4']);
  });

  it('finds nothing in a line that names nothing', () => {
    expect(repositoriesIn('An instrument of this museum.')).toEqual([]);
    expect(repositoriesIn(null)).toEqual([]);
  });

  it('stops at the repository name and does not swallow following prose', () => {
    expect(repositoriesIn('A port of MahitP/hello-world — first commit, byte for byte.'))
      .toEqual(['hello-world']);
  });
});

describe('summarise over the real briefings', () => {
  const ledger = summarise(BRIEFINGS);

  it('classifies every single exhibit — this is the guard, not a statistic', () => {
    // `briefings.js` states the port/instrument/hybrid rule in prose. This makes it
    // executable: any new or reworded `from` line too vague to classify fails here,
    // by exhibit id, instead of silently becoming a flattering count in a room.
    expect(ledger.unclassified.map((row) => row.id)).toEqual([]);
    expect(ledger.counts.unclassified).toBe(0);
  });

  it('accounts for all sixteen exhibits with nothing double-counted', () => {
    const { port, hybrid, instrument, exhibits } = ledger.counts;
    expect(exhibits).toBe(16);
    expect(port + hybrid + instrument).toBe(exhibits);
  });

  it('does not claim everything is a port', () => {
    // The number that matters for honesty: six of the sixteen are not ports, and a
    // regression that quietly relabelled instruments as ports would be exactly the
    // inflation the project forbids.
    expect(ledger.counts.instrument).toBeGreaterThan(0);
    expect(ledger.counts.hybrid).toBeGreaterThan(0);
    expect(ledger.counts.port).toBeLessThan(ledger.counts.exhibits);
  });

  it('names only repositories that exist in the corpus', () => {
    // Catches a typo'd or invented repository in a briefing, which would put a
    // fabricated project name on a wall.
    const known = new Set(CORPUS.map((entry) => entry.repo));
    for (const repo of ledger.repos) expect(known.has(repo), repo).toBe(true);
  });

  it('counts entries, not repositories, because one repository can back two exhibits', () => {
    expect(ledger.counts.repositories).toBeLessThan(ledger.counts.exhibits);
  });

  it('reports an unclassifiable entry instead of dropping it', () => {
    const ruined = summarise({ ...BRIEFINGS, 'made-up': { from: 'Something vague.' } });
    expect(ruined.counts.unclassified).toBe(1);
    expect(ruined.unclassified[0].id).toBe('made-up');
    expect(ruined.counts.exhibits).toBe(17);
  });

  it('survives an empty or missing map without throwing', () => {
    for (const empty of [{}, null, undefined]) {
      expect(summarise(empty).counts.exhibits).toBe(0);
    }
  });
});

describe('tallyLanguages', () => {
  it('counts the real corpus and puts the most-used language first', () => {
    const rows = tallyLanguages(CORPUS);
    expect(rows[0].language).toBe('Java');
    expect(rows[0].count).toBe(10);
    expect(rows[1]).toMatchObject({ language: 'Python', count: 2 });
    expect(rows).toHaveLength(2);
  });

  it('totals to the corpus size, so no repository is lost or counted twice', () => {
    const rows = tallyLanguages(CORPUS);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(CORPUS.length);
  });

  it('carries the repository names so a panel can say what the language was used for', () => {
    const java = tallyLanguages(CORPUS).find((row) => row.language === 'Java');
    expect(java.examples).toContain('blackjack-cli');
    expect(java.examples).toHaveLength(java.count);
  });

  it('breaks a count tie by name so the shelf order is stable', () => {
    const rows = tallyLanguages([
      { repo: 'a', language: 'Rust' }, { repo: 'b', language: 'Go' },
    ]);
    expect(rows.map((row) => row.language)).toEqual(['Go', 'Rust']);
  });

  it('ignores an entry with no language rather than inventing one', () => {
    expect(tallyLanguages([{ repo: 'x' }, { repo: 'y', language: 'Java' }]))
      .toEqual([{ language: 'Java', count: 1, examples: ['y'] }]);
  });
});
