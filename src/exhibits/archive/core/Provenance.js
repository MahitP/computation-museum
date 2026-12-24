/**
 * The ledger relating this museum to the repositories behind it.
 *
 * Pure: no three.js, no Rapier, no troika, no DOM, no clock. It takes the briefing
 * text that is already the museum's single explanatory source and derives the
 * accounting from it.
 *
 * ## Why this is derived from prose rather than a field
 *
 * The obvious design is an explicit `origin: 'port'` on every briefing. It was
 * rejected: two sources of truth for the same fact drift, and the one that drifts
 * silently is the one nobody reads. A visitor reads the prose, so the prose is
 * authoritative and the count is computed from it. If somebody later writes a
 * `from` line too vague to classify, `classifyOrigin` returns null and the guard
 * test fails by name — which makes the rule in `briefings.js` executable instead of
 * merely stated.
 *
 * The three cases are that file's own vocabulary, and the distinction is the whole
 * point: claiming an instrument as a port is exactly the inflation this project
 * forbids.
 */

/** The vocabulary `briefings.js` documents, longest-first so `port` cannot shadow it. */
const MARKERS = Object.freeze([
  { origin: 'instrument', test: /^an instrument\b/i },
  { origin: 'hybrid', test: /^hybrid\b/i },
  { origin: 'port', test: /^a port\b/i },
]);

const REPO_PATTERN = /MahitP\/([a-z0-9][a-z0-9-]*)/gi;

/**
 * Classifies one `from` line as 'port', 'hybrid' or 'instrument'.
 *
 * Returns null for anything that does not open with one of the three documented
 * words. Null is deliberate rather than a throw: the caller is a museum fixture,
 * and a room that fails to build is worse than a row that reports itself missing.
 * The test suite is where null is fatal.
 */
export function classifyOrigin(from) {
  if (typeof from !== 'string') return null;
  const text = from.trim();
  for (const { origin, test } of MARKERS) {
    if (test.test(text)) return origin;
  }
  return null;
}

/** Every distinct `MahitP/<repo>` named in a line, in the order first mentioned. */
export function repositoriesIn(from) {
  if (typeof from !== 'string') return [];
  const seen = [];
  for (const match of from.matchAll(REPO_PATTERN)) {
    const repo = match[1].toLowerCase();
    if (!seen.includes(repo)) seen.push(repo);
  }
  return seen;
}

/**
 * The whole ledger, from the briefings map straight off `briefings.js`.
 *
 * `unclassified` exists so the caller can see a problem rather than have it
 * silently absorbed into a smaller total. Counting is over entries, not repos: one
 * repository can back more than one exhibit (blackjack-cli backs two), and the two
 * numbers answer different questions.
 */
export function summarise(briefings) {
  const entries = Object.entries(briefings ?? {});
  const groups = { port: [], hybrid: [], instrument: [] };
  const unclassified = [];
  const repos = [];

  for (const [id, briefing] of entries) {
    const from = briefing?.from;
    const origin = classifyOrigin(from);
    const named = repositoriesIn(from);
    for (const repo of named) if (!repos.includes(repo)) repos.push(repo);
    const row = { id, origin, repos: named };
    if (origin) groups[origin].push(row);
    else unclassified.push(row);
  }

  return {
    ...groups,
    unclassified,
    repos: [...repos].sort(),
    counts: {
      port: groups.port.length,
      hybrid: groups.hybrid.length,
      instrument: groups.instrument.length,
      unclassified: unclassified.length,
      exhibits: entries.length,
      repositories: repos.length,
    },
  };
}

/**
 * Language tallies for the shelf, counted from the corpus rather than asserted.
 *
 * Returns rows sorted by count descending, then name, so "Java, ten repositories"
 * leads and the ordering is stable rather than dependent on object key order.
 * `examples` carries the repository names so a panel can say what a language was
 * used *for*, which the plan asked for and which is the only version of a language
 * list worth reading.
 */
export function tallyLanguages(corpus) {
  const byLanguage = new Map();
  for (const entry of corpus ?? []) {
    const language = entry?.language;
    if (!language) continue;
    if (!byLanguage.has(language)) byLanguage.set(language, []);
    byLanguage.get(language).push(entry.repo);
  }
  return [...byLanguage.entries()]
    .map(([language, examples]) => ({ language, count: examples.length, examples }))
    .sort((a, b) => b.count - a.count || a.language.localeCompare(b.language));
}
