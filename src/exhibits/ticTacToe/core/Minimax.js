import { Board, EMPTY } from './Board.js';

/**
 * Exhaustive adversarial search, and an honest account of what it cost.
 *
 * Tic-Tac-Toe is the right game for this exhibit precisely because it is small
 * enough to search completely. Nothing is approximated, no depth limit is
 * imposed, and no evaluation function is guessed at — the score of a position is
 * its true value under perfect play by both sides. That is what makes the node
 * counts meaningful: running the same search with pruning on and off produces two
 * exact numbers whose ratio is a measurement rather than a claim.
 *
 * Depth is folded into the score so that a win sooner beats a win later and a
 * loss later beats a loss sooner. Without it the machine will happily dawdle,
 * declining an immediate win because a slower one scores the same — which looks
 * exactly like a bug to a visitor and is one of the classic ways a correct
 * minimax produces stupid-looking play.
 *
 * There is no move-by-move trace. An earlier version returned one, and the plan
 * for this exhibit asked for it, but the unpruned search of an empty board visits
 * 549,946 positions — half a million objects allocated per search, for a list no
 * panel can display. What is reported instead is counted directly: positions
 * evaluated, and alpha-beta cutoffs taken. Both are numbers a visitor can read
 * and a test can pin exactly.
 */
export const WIN_SCORE = 10;

/**
 * @param board  a `Board`; not mutated (a clone is searched)
 * @param prune  alpha-beta when true, plain minimax when false
 * @returns `{ move, score, nodes, cutoffs, scores }`
 *   - `nodes` counts positions evaluated, including the root
 *   - `cutoffs` counts alpha-beta beta-cutoffs taken (always 0 when `prune` is
 *     false, which is itself worth asserting)
 *   - `scores` is the value of each legal root move, so the presenter can show
 *     that several moves may be equally optimal
 */
export function search(board, { prune = true } = {}) {
  const work = board.clone();
  const player = work.turn;
  const state = { nodes: 0, cutoffs: 0 };

  // A decided position has no move to find. `legalMoves()` still lists the empty
  // squares — the game being over is not the same as the board being full — and
  // an earlier version walked them anyway. `Board.play` correctly refused each
  // one, but the refusal was ignored, so the search scored the unchanged position
  // nine times over and returned whichever square it happened to look at last.
  if (work.isOver()) {
    return { move: null, score: 0, nodes: 1, cutoffs: 0, scores: [] };
  }

  const rootMoves = work.legalMoves();
  const scores = new Map();
  let best = null;
  let bestScore = -Infinity;
  let alpha = -Infinity;
  const beta = Infinity;

  // The root is counted as a visited node: the search did look at this position.
  state.nodes += 1;

  for (const move of rootMoves) {
    // Guarded rather than assumed: a rejected move must not be scored.
    if (!work.play(move)) continue;
    const score = -negamax(work, state, 1, prune ? -beta : -Infinity, prune ? -alpha : Infinity, prune);
    work.unplay(move);
    scores.set(move, score);
    if (score > bestScore) { bestScore = score; best = move; }
    if (prune && score > alpha) alpha = score;
  }

  return {
    move: best,
    // `|| 0` normalises the -0 that falls out of negating a drawn score. A panel
    // reading "-0" looks like a defect even though the value is right.
    score: bestScore || 0,
    nodes: state.nodes,
    cutoffs: state.cutoffs,
    scores: [...scores.entries()].map(([move, score]) => ({ move, score: score || 0 })),
  };
}

/**
 * Negamax: one function instead of separate maximising and minimising branches,
 * because the value of a position to the side about to move is the negation of
 * its value to the opponent. Fewer branches, fewer places for a sign error.
 */
function negamax(board, state, depth, alpha, beta, prune) {
  state.nodes += 1;

  if (board.winner() !== EMPTY) {
    // The side that just moved is the winner, so from the perspective of the
    // side now to move this is a loss.
    return -(WIN_SCORE - depth);
  }
  if (board.isFull()) return 0;

  let bestScore = -Infinity;
  let a = alpha;
  for (const move of board.legalMoves()) {
    if (!board.play(move)) continue;
    const score = -negamax(board, state, depth + 1, -beta, -a, prune);
    board.unplay(move);
    if (score > bestScore) bestScore = score;
    if (score > a) a = score;
    if (prune && a >= beta) { state.cutoffs += 1; break; }
  }
  return bestScore;
}

/** Convenience: the optimal move for whoever is to play. */
export function bestMove(board, options) { return search(board, options).move; }

/**
 * Plays a whole game with both sides searching optimally. Used by the test that
 * asserts perfect play draws, and by the exhibit's demonstration mode.
 */
export function playPerfectGame({ prune = true } = {}) {
  const board = new Board();
  const moves = [];
  while (!board.isOver()) {
    const move = bestMove(board, { prune });
    moves.push(move);
    board.play(move);
  }
  return { outcome: board.outcome(), moves, board };
}
