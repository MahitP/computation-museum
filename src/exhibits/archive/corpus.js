/**
 * The repositories this museum was built from.
 *
 * Recorded from https://github.com/MahitP when the project started. Every `substance` line describes what is actually in the
 * repository. Nothing here is inferred from the exhibits — the exhibits were built
 * from this, not the other way round.
 *
 * `p4c` is deliberately absent: it is a fork, and listing a fork alongside original
 * work would inflate the count. The exclusion is itself worth stating in the room.
 *
 * Two of the twelve have no exhibit. That is not an oversight to be hidden — a
 * corpus is larger than what a building has space to run, and showing the whole
 * corpus is more honest than implying the museum is exhaustive.
 */
export const CORPUS = Object.freeze([
  { repo: 'hello-world', language: 'Java', substance: 'Deliberately preserved as the origin point of the journey' },
  { repo: 'expression-parser', language: 'Java', substance: 'Handwritten lexer, recursive-descent parser, AST, operator precedence' },
  { repo: 'maze-explorer', language: 'Java', substance: 'Tile maze, sprite animation, collision, proximity line-of-sight enemy AI' },
  { repo: 'spell-checker', language: 'Java', substance: 'Hash table from scratch: polynomial rolling hash, separate chaining' },
  { repo: 'paint-program', language: 'Java', substance: 'Graphics2D, freehand stroke interpolation, PNG I/O, dual-stack undo/redo' },
  { repo: 'music-box', language: 'Java', substance: 'Swing sequencer, dedicated audio thread, dynamically resizable beat grid' },
  { repo: 'blackjack-cli', language: 'Java', substance: 'Six-class OO architecture, betting, split hands, dynamic Ace valuation' },
  { repo: 'game-2048', language: 'Java', substance: 'Directional matrix traversal, secondary lock matrix enforcing merge-once' },
  { repo: 'connect4', language: 'Java', substance: 'Board rendered from scratch in Graphics2D — no built-in components' },
  { repo: 'tictactoe', language: 'Java', substance: '2D array board state, dynamically resizing interface' },
  { repo: 'connect4-python', language: 'Python', substance: 'cmu_graphics, event-driven non-blocking animation, matrix win detection' },
  { repo: 'rps-machine', language: 'Python', substance: 'OpenCV video processing, TensorFlow inference, gesture classification' },
]);

/**
 * Languages named on the profile that the corpus does not yet demonstrate.
 *
 * Corrected from "C++ and SQL". That came from the GitHub profile read at the start of
 * the project; Mahit's own portfolio document of 2026-07-29 says "ongoing development
 * in Python, C, C++, and HTML/CSS" and mentions no SQL at all. The newer, self-authored
 * source wins, and the change is recorded here rather than made silently.
 *
 * Kept separate from `CORPUS` on
 * purpose: a shelf that mixed ten shipped Java repositories in with a language
 * that has no repository behind it would be making the same claim for both. The
 * room labels this group as what it is.
 */
export const IN_PROGRESS = Object.freeze(['C', 'C++', 'HTML/CSS']);
