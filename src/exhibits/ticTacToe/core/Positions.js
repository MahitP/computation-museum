import { Board, EMPTY } from './Board.js';

/**
 * Every position a game of tic-tac-toe can reach, and which can follow which.
 *
 * Walked with the real `Board`, so the rules are its rules: a finished game has no
 * next positions. Ordered by how many moves have been played, so `positions[0]` is the
 * empty board. Each is `{ cells, played, outcome, next }`, `next` being indices.
 */
export function allPositions() {
  const start = new Board();
  const index = new Map([[start.cells.join(), 0]]);
  const positions = [{ cells: start.cells, played: 0, outcome: null, next: [] }];
  const boards = [start];
  for (let i = 0; i < boards.length; i += 1) {
    if (boards[i].isOver()) continue;
    for (const move of boards[i].legalMoves()) {
      const board = boards[i].clone();
      board.play(move);
      const key = board.cells.join();
      let at = index.get(key);
      if (at === undefined) {
        at = positions.length;
        index.set(key, at);
        boards.push(board);
        positions.push({ cells: board.cells, played: positions[i].played + 1, outcome: board.outcome(), next: [] });
      }
      positions[i].next.push(at);
    }
  }
  return positions;
}

/** 1 for every position still possible from `from` (an index), itself included; else 0. */
export function reachable(positions, from) {
  const seen = new Uint8Array(positions.length);
  const stack = [from];
  seen[from] = 1;
  while (stack.length > 0) {
    for (const next of positions[stack.pop()].next) {
      if (!seen[next]) { seen[next] = 1; stack.push(next); }
    }
  }
  return seen;
}

/** The index of the position holding `cells`, or -1. */
export function positionOf(positions, cells) {
  const played = cells.filter((c) => c !== EMPTY).length;
  return positions.findIndex((p) => p.played === played && p.cells.every((c, i) => c === cells[i]));
}
