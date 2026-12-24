/**
 * What each exhibit says for itself.
 *
 * One file so the museum's whole explanatory voice can be read, judged and edited in
 * one place, rather than sixteen presenters each holding a paragraph.
 *
 * Four fields, in the order a stranger needs them. `seeing` and `matters` are
 * deliberately one sentence each: a visitor is standing up, and a wall of text is
 * the same as no text.
 *
 * ## The rule for `from`
 *
 * This is a portfolio, so provenance has to be exact. Three honest cases, and they
 * are not interchangeable:
 *
 *  - **A port.** The exhibit runs logic taken from one of Mahit's repositories. Names
 *    the repository and quotes the repository's own description.
 *  - **An instrument.** The museum built the apparatus to show a concept one of his
 *    projects relies on, but he did not write this algorithm. Says so plainly.
 *  - **A hybrid.** Part came from a project, part is the museum's. States which is
 *    which.
 *
 * Claiming an instrument as a port would be the exact inflation this project's
 * standing rule forbids — do not invent technologies, achievements or project
 * capabilities. Where a line below says "this museum", that is not modesty, it is
 * accuracy.
 *
 * ## What is deliberately missing
 *
 * There is no `learned` field yet. The plan calls for one — the author's own voice on
 * what a project taught him and what he would change — and it cannot be written by
 * anyone else without inventing it. Every entry has a `learned: null`, and the
 * briefing lectern simply omits the section when it is null. Filling these in is a
 * job for Mahit, not for a plausible guess.
 */
export const BRIEFINGS = {
  'hello-world': {
    seeing: 'The first program Mahit ever committed, read out one line at a time.',
    matters: 'Every program you have ever used began as somebody typing something this small and running it.',
    concept: 'Even one line of output needs somewhere to live and an agreed place to begin — a class, a constructor, an entry point.',
    from: 'A port of MahitP/hello-world — first commit, 2026-04-13, byte for byte.',
    learned: null,
  },

  'expression-parser': {
    seeing: 'A line of arithmetic becoming tokens, then a tree, then a single number.',
    matters: 'A spreadsheet cell, a calculator and a search box all have to do this before they can answer you.',
    concept: 'The symbols mean nothing until their order is worked out, and the shape of the tree is what makes × bind tighter than +. Working that order out is called parsing.',
    from: 'A port of MahitP/expression-parser — "tokenized by a handwritten lexer... recursive descent parsing to enforce operator precedence."',
    learned: null,
  },

  'maze-explorer': {
    seeing: 'Three different search strategies exploring the same maze, a step at a time.',
    matters: 'This is the choice a route planner makes: check everywhere and be certain, or follow a hunch and be quick.',
    concept: 'Search evenly and you find the shortest way but look at far more; follow a guess and you arrive sooner but can be wrong. Those are breadth-first, depth-first, and A*.',
    from: 'Hybrid. The maze and its line-of-sight come from MahitP/maze-explorer; the three searches compared here are this museum’s, not that project’s.',
    learned: null,
  },

  'game-2048': {
    seeing: 'Tiles sliding and merging, with the lock that stops one tile merging twice in a move.',
    matters: 'The rule sounds obvious until you write it down. Without the lock a tile merges twice and the score is quietly wrong.',
    concept: 'Sweep the grid one direction at a time and remember what has already combined this move, so nothing is counted twice.',
    from: 'A port of MahitP/game-2048 — "a secondary lock matrix to ensure tiles merge only once per move."',
    learned: null,
  },

  'connect-4': {
    seeing: 'Discs falling down columns, and the scan that decides whether four line up.',
    matters: 'Flagging a duplicate row in a spreadsheet is the same shape of problem: whatever does the checking has to be separate from what is being checked, or nobody can test it.',
    concept: 'The board only records where discs landed. A separate pass asks the question, looking along rows, columns and both diagonals.',
    from: 'A port of MahitP/connect4 — a board "drawn from scratch... without relying on built-in tools."',
    learned: null,
  },

  'spell-checker': {
    seeing: 'A word being hashed to a bucket, and what happens when two words want the same one.',
    matters: 'It is why a dictionary of 143,091 words answers you instantly instead of reading through all of them.',
    concept: 'Turn the word itself into the address where it is kept, and you can go straight there. When two words want one address it keeps a short list — the longest here was five words, not 143,091.',
    from: 'A port of MahitP/spell-checker — "a hash table from scratch using a polynomial rolling hash and separate chaining."',
    learned: null,
  },

  'structure-race': {
    seeing: 'The same lookup run against an array, a linked list and a hash table at once.',
    matters: 'It is the difference between flicking through a phone book page by page and knowing which page to open before you start.',
    concept: 'Some arrangements have to be read from one end to find anything; others compute where the answer lives. Scanning gets slower as the pile grows, hashing mostly does not.',
    from: 'An instrument of this museum, putting the structures behind MahitP/spell-checker side by side. Not that project’s code.',
    learned: null,
  },

  'paint-studio': {
    seeing: 'Strokes being drawn, and the two stacks that let every one of them be undone.',
    matters: 'Undo is in almost everything you use, and it is never added at the end — it decides how the whole program stores its work.',
    concept: 'Keep each action on a pile as you go. Undo lifts the top one onto a second pile; redo moves it back.',
    from: 'A port of MahitP/paint-program — "a dual-stack architecture for lossless operations."',
    learned: null,
  },

  'graphics2d-lab': {
    seeing: 'A line and a filled shape being drawn one pixel and one scanline at a time.',
    matters: 'Every line on every screen you have looked at today was decided this way, only faster.',
    concept: 'A screen has no diagonals, only a grid of squares. Drawing a slanted line means choosing, square by square, which one sits closest to where the line really is.',
    from: 'An instrument. MahitP/connect4 draws its board "without relying on built-in tools"; this exposes the primitives that claim needs, so it can be checked.',
    learned: null,
  },

  'layout-solver': {
    seeing: 'Constraints pulling a layout into place, settling a little more each step.',
    matters: 'It is how a page rearranges itself when you resize a window, without anyone having written the final positions down.',
    concept: 'State what must be true — this beside that, this no narrower than so — then nudge everything repeatedly until it stops moving.',
    from: 'An instrument. MahitP/tictactoe "dynamically resiz[es] the interface"; this shows what that has to solve.',
    learned: null,
  },

  'gesture-machine': {
    seeing: 'The stages of a hand-gesture recogniser, reconstructed from real tested code.',
    matters: 'When a phone unlocks by looking at you, most of the work is lighting, framing and cleanup. The model itself is the last and smallest step.',
    concept: 'A camera frame is cleaned up, reduced to a handful of measurements, then compared against what the model was trained on. Three separate stages, and only one of them is the model.',
    from: 'Hybrid. MahitP/rps-machine uses "OpenCV video processing, TensorFlow ML inference." This reconstructs its stages with no camera, no network and no neural network running.',
    learned: null,
  },

  'music-box': {
    seeing: 'A pinned drum turning against a comb, and two clocks that deliberately disagree.',
    matters: 'Sound cannot wait for a slow frame. If audio ran at the speed of drawing, every stutter would be audible.',
    concept: 'Decide notes slightly before they are due and hand them to something whose only job is keeping time, so the picture and the sound stop depending on each other.',
    from: 'A port of MahitP/music-box — "a dedicated background thread for multithreaded audio playback."',
    learned: null,
  },

  'blackjack-architecture': {
    seeing: 'Six classes playing a real hand, with every message between them traced as light.',
    matters: 'It is why an app can be slower to change in its third year than its first: everything has come to depend on everything else.',
    concept: 'Give each part one job, then decide who is allowed to speak to whom. The useful half of a boundary is the half nothing crosses.',
    from: 'A port of MahitP/blackjack-cli — "a six-class object-oriented architecture... dynamic Ace valuation."',
    learned: null,
  },

  'tic-tac-toe': {
    seeing: 'A machine searching every possible continuation before it answers, and reporting the cost.',
    matters: 'You cannot beat it, and that is a proof rather than a difficulty setting.',
    concept: 'Look at every possible continuation, assuming the opponent plays as well as you do. Ignoring branches that cannot change the answer cut 549,946 positions to 20,866 — twenty-six times less work for an identical move.',
    from: 'Hybrid. The board is MahitP/tictactoe, "board state using a 2D array"; the exhaustive search is this museum’s addition.',
    learned: null,
  },

  'blackjack-table': {
    seeing: 'A hand you play yourself, dealt from the same deck the exhibit upstairs takes apart.',
    matters: 'When one feature behaves identically in two places in an app, it is because a single piece of code runs both. Reusing tested logic unchanged is the cheapest evidence it was worth testing.',
    concept: 'The rules and the thing that makes decisions are separate. Upstairs a strategy decides; here you do. Nothing else changes.',
    from: 'A port. The same MahitP/blackjack-cli files as the wing upstairs — not copies of them.',
    learned: null,
  },

  'engine-telemetry': {
    seeing: 'This museum measuring itself: frame time, physics cost, draw calls, sectors drawn.',
    matters: 'Everyone has used an app that felt slow while insisting it was fine. A claim about speed is worth exactly what its measurement is worth.',
    concept: 'An average hides the worst moments. Sorting every sample and asking how bad the slowest one in twenty was is what tells you whether something stutters.',
    from: 'An instrument, about this building rather than a project. Every number is read from the running engine.',
    learned: null,
  },
};

/** The briefing for an exhibit id, or null when none is written. */
export const briefingFor = (id) => BRIEFINGS[id] ?? null;
