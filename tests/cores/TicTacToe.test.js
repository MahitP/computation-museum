import { describe, it, expect } from 'vitest';
import { Board, X, O, EMPTY, LINES } from '../../src/exhibits/ticTacToe/core/Board.js';
import { search, bestMove, playPerfectGame, WIN_SCORE } from '../../src/exhibits/ticTacToe/core/Minimax.js';

const board = (cells, turn = X) => new Board({ cells, turn });
const _ = EMPTY;

describe('Board — state, and no opinions', () => {
  it('starts empty with X to play', () => {
    const b = new Board();
    expect(b.cells.every((c) => c === EMPTY)).toBe(true);
    expect(b.turn).toBe(X);
    expect(b.legalMoves()).toHaveLength(9);
  });

  it('alternates turns on a legal move', () => {
    const b = new Board();
    expect(b.play(4)).toBe(true);
    expect(b.at(4)).toBe(X);
    expect(b.turn).toBe(O);
  });

  it('rejects a move into an occupied square', () => {
    const b = new Board();
    b.play(0);
    expect(b.play(0)).toBe(false);
    expect(b.turn).toBe(O); // the rejected move did not consume a turn
  });

  it('rejects an out-of-range square rather than throwing', () => {
    const b = new Board();
    for (const bad of [-1, 9, 1.5, NaN, 'a']) expect(b.play(bad)).toBe(false);
  });

  it('rejects a move once the game is decided', () => {
    const b = board([X, X, X, O, O, _, _, _, _], O);
    expect(b.winner()).toBe(X);
    expect(b.play(5)).toBe(false);
  });

  it('detects a winner on all eight lines', () => {
    for (const line of LINES) {
      const cells = new Array(9).fill(EMPTY);
      for (const i of line) cells[i] = X;
      expect(board(cells).winner(), `line ${line}`).toBe(X);
      expect(board(cells).winningLine()).toEqual(line);
    }
    expect(LINES).toHaveLength(8);
  });

  it('calls a full board with no line a draw', () => {
    const b = board([X, O, X, X, O, O, O, X, X]);
    expect(b.winner()).toBe(EMPTY);
    expect(b.isFull()).toBe(true);
    expect(b.outcome()).toBe('draw');
  });

  it('reports no outcome while the game is running', () => {
    expect(new Board().outcome()).toBeNull();
  });

  it('clones without sharing state', () => {
    const b = new Board();
    const c = b.clone();
    c.play(0);
    expect(b.at(0)).toBe(EMPTY);
    expect(b.turn).toBe(X);
  });

  it('unplay restores the square and the turn', () => {
    const b = new Board();
    b.play(3);
    expect(b.unplay(3)).toBe(true);
    expect(b.at(3)).toBe(EMPTY);
    expect(b.turn).toBe(X);
  });

  it('hands out copies of its cells', () => {
    const b = new Board();
    b.cells[0] = X;
    expect(b.at(0)).toBe(EMPTY);
  });
});

describe('Board — the machine can open', () => {
  it('after one machine move on an empty board, 8 squares are empty and O is to move', () => {
    const b = new Board();
    const { move } = search(b, { prune: true });
    expect(b.play(move)).toBe(true);
    expect(b.legalMoves()).toHaveLength(8);
    expect(b.at(move)).toBe(X);
    expect(b.turn).toBe(O);
    // And search answers for O just as readily: it plays for whoever is to move.
    const reply = search(b, { prune: true }).move;
    expect(b.play(reply)).toBe(true);
    expect(b.at(reply)).toBe(O);
  });
});

describe('Minimax — adversarial search, and what it cost', () => {
  it('takes an immediate win when one exists', () => {
    // X at 0,1 — 2 completes the top row.
    expect(bestMove(board([X, X, _, O, O, _, _, _, _], X))).toBe(2);
  });

  it('blocks an immediate threat', () => {
    // O at 0,1 would win at 2.
    expect(bestMove(board([O, O, _, X, _, _, _, _, _], X))).toBe(2);
  });

  it('prefers the faster win', () => {
    // Depth folded into the score is what makes this hold: without it a win in
    // three scores the same as a win in one and the machine dawdles.
    const b = board([X, X, _, _, O, _, _, O, _], X);
    expect(bestMove(b)).toBe(2);
    expect(search(b).score).toBeGreaterThan(0);
  });

  it('scores a won position by how soon the win lands', () => {
    const immediate = search(board([X, X, _, O, O, _, _, _, _], X)).score;
    expect(immediate).toBe(WIN_SCORE - 1);
  });

  it('finds every opening move equally optimal — the game is a draw', () => {
    const result = search(new Board());
    expect(result.score).toBe(0);
    expect(result.scores).toHaveLength(9);
    for (const { move, score } of result.scores) expect(score, `move ${move}`).toBe(0);
  });

  it('draws under perfect play, played out to the end', () => {
    const { outcome, moves } = playPerfectGame({});
    expect(outcome).toBe('draw');
    expect(moves).toHaveLength(9);
  });

  it('draws under perfect play with pruning off too', () => {
    expect(playPerfectGame({ prune: false }).outcome).toBe('draw');
  });

  it('gives pruning and plain minimax the same score, over many positions', () => {
    // Pruning changes cost, never the answer. Asserted across a spread of
    // positions rather than one, because a sign error in the window can agree on
    // some positions and not others.
    const positions = [
      board([_, _, _, _, X, _, _, _, _], O),
      board([X, _, _, _, O, _, _, _, _], X),
      board([X, O, _, _, X, _, _, _, O], X),
      board([X, O, X, _, O, _, _, _, _], X),
      board([O, _, _, X, X, _, _, O, _], X),
      board([X, X, O, O, O, X, X, _, _], O),
      board([_, X, _, O, _, _, _, _, _], X),
    ];
    for (const p of positions) {
      const a = search(p, { prune: true });
      const b = search(p, { prune: false });
      expect(a.score, `scores differ for ${p.cells}`).toBe(b.score);
      // The chosen move may differ between equally-valued options; the *value*
      // of whatever each picked must match.
      expect(b.scores.find((s) => s.move === a.move).score).toBe(b.score);
    }
  });

  it('visits strictly fewer positions with pruning', () => {
    const plain = search(new Board(), { prune: false });
    const pruned = search(new Board(), { prune: true });
    expect(pruned.nodes).toBeLessThan(plain.nodes);
    // Not a marginal saving — this is the measurement the exhibit displays.
    expect(plain.nodes / pruned.nodes).toBeGreaterThan(5);
  });

  it('counts the whole tree when pruning is off — an exact property of the game', () => {
    expect(search(new Board(), { prune: false }).nodes).toBe(549946);
  });

  it('counts positions by a convention that is checkable by hand', () => {
    // One empty square: the root, plus its single child. Nothing else exists.
    const one = board([X, O, X, X, O, O, O, X, _], X);
    expect(search(one, { prune: false }).nodes).toBe(2);
    // Two empty squares: root, two children, and one grandchild under each.
    const two = board([X, O, X, X, O, O, O, _, _], X);
    expect(search(two, { prune: false }).nodes).toBe(5);
  });

  it('takes no cutoffs when pruning is off', () => {
    expect(search(new Board(), { prune: false }).cutoffs).toBe(0);
    expect(search(new Board(), { prune: true }).cutoffs).toBeGreaterThan(0);
  });

  it('reports a score of 0, not -0, for a draw', () => {
    // "-0" on a panel reads as a defect even though the value is right.
    const result = search(new Board());
    expect(Object.is(result.score, -0)).toBe(false);
    for (const { score } of result.scores) expect(Object.is(score, -0)).toBe(false);
  });

  it('does not mutate the board it is given', () => {
    const b = new Board();
    const before = b.cells;
    search(b);
    expect(b.cells).toEqual(before);
    expect(b.turn).toBe(X);
  });

  it('is deterministic', () => {
    const b = board([X, O, _, _, X, _, _, _, O], X);
    expect(search(b).move).toBe(search(b).move);
    expect(search(b).nodes).toBe(search(b).nodes);
  });

  it('returns no move for a finished position', () => {
    const done = board([X, X, X, O, O, _, _, _, _], O);
    expect(search(done).move).toBeNull();
  });

  it('cannot be beaten from any opening reply', () => {
    // The strongest statement the exhibit makes to a visitor. For every first
    // move X could make, and every reply O could make, optimal play from there
    // never loses for the side to move being searched.
    for (let first = 0; first < 9; first += 1) {
      const b = new Board();
      b.play(first);
      // O now plays optimally; its score must be >= 0 (draw or better).
      expect(search(b).score, `after X at ${first}`).toBeGreaterThanOrEqual(0);
    }
  });
});
