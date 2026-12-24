import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import {
  Board, X, O, EMPTY,
} from '../../src/exhibits/ticTacToe/core/Board.js';
import { PALETTE } from '../../src/world/build/Materials.js';
import { stubTroika, buildExhibit, keys, statusText } from './consoleHarness.js';

let TicTacToeExhibit;

beforeAll(async () => {
  stubTroika();
  ({ TicTacToeExhibit } = await import('../../src/exhibits/ticTacToe/presenter/TicTacToeExhibit.js'));
});

afterAll(() => { vi.restoreAllMocks(); });

async function engaged({ reduced = false } = {}) {
  const e = await buildExhibit(TicTacToeExhibit, { ctx: { motion: { reduced } } });
  e.onEngage();
  return e;
}

const press = (e, ...chars) => e.onIntent(keys(...chars));
/** Past the THINKING beat. */
const wait = (e) => e.tick(0.4, { docked: true });
const empties = (e) => e.core.cells.filter((c) => c === EMPTY).length;

describe('TicTacToeExhibit — [C] MACHINE FIRST', () => {
  it('lets the machine open on an empty board, as X', async () => {
    const e = await engaged();
    press(e, 'c');
    expect(statusText(e.readout)).toBe('THINKING');
    wait(e);
    expect(empties(e)).toBe(8);
    expect(e.core.turn).toBe(O);
    expect(statusText(e.readout)).toBe('YOUR MOVE — O');
    expect(e._lastSearch).not.toBeNull();
  });

  it('then the visitor plays O and the machine answers as X', async () => {
    const e = await engaged({ reduced: true });
    press(e, 'c');
    const free = e.core.cells.findIndex((c) => c === EMPTY);
    press(e, String(free + 1));
    expect(e.core.at(free)).toBe(O);
    expect(empties(e)).toBe(6);
    expect(e.core.turn).toBe(O);
  });

  it('names the winner by side, now that the machine can be X', async () => {
    const e = await engaged({ reduced: true });
    press(e, 'c');
    // An X line on the board, with the machine playing X: the machine won.
    e.core = new Board({ cells: [X, X, X, O, O, EMPTY, EMPTY, EMPTY, EMPTY], turn: O });
    expect(e._outcomeText()).toBe('MACHINE WINS');
    press(e, 'r');
    // The same line with the visitor on X would be the bug the readout jokes about.
    e.core = new Board({ cells: [X, X, X, O, O, EMPTY, EMPTY, EMPTY, EMPTY], turn: O });
    expect(e._outcomeText()).toBe('YOU WON — THAT IS A BUG');
    const o = new Board({ cells: [O, O, O, X, X, EMPTY, X, EMPTY, EMPTY], turn: X });
    e.core = o;
    expect(e._outcomeText()).toBe('MACHINE WINS');
  });

  it('only opens on an empty board, and [R] hands X back to the visitor', async () => {
    const e = await engaged({ reduced: true });
    press(e, '5');
    const before = e.core.cells;
    press(e, 'c');
    expect(e.core.cells).toEqual(before);
    expect(statusText(e.readout)).toBe('ONLY ON AN EMPTY BOARD — [R]');
    press(e, 'r');
    press(e, 'c');
    press(e, 'r');
    expect(e.core.turn).toBe(X);
    expect(statusText(e.readout)).toBe('YOUR MOVE — X');
    press(e, '1');
    expect(e.core.at(0)).toBe(X);
  });

  it('ignores a square pressed during the THINKING beat', async () => {
    const e = await engaged();
    press(e, 'c');
    press(e, '1');
    expect(empties(e)).toBe(9);
  });
});

describe('TicTacToeExhibit — winning marks stand out from their cells', () => {
  const luminance = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  it('draws the marks on a winning line dark, and the others in the mark colour', async () => {
    const e = await engaged();
    const cells = [X, X, X, O, O, EMPTY, EMPTY, EMPTY, EMPTY];
    e.board.update({ cells, winning: [0, 1, 2], lastMove: 2 });
    const cell = new THREE.Color();
    for (const i of [0, 1, 2]) {
      e.board.mesh.getColorAt(i, cell);
      expect(cell.getHex()).toBe(PALETTE.coolRamp[2]);
      const mark = new THREE.Color(e.board._marks[i].color);
      // Linear luminance: near-black against the lit cell (0.610 sRGB-relative).
      expect(luminance(mark)).toBeLessThan(0.02);
    }
    for (const i of [3, 4]) expect(luminance(new THREE.Color(e.board._marks[i].color))).toBeGreaterThan(0.3);
    // A new round brings the mark colour back.
    e.board.update({ cells: [X, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY], winning: null });
    expect(luminance(new THREE.Color(e.board._marks[0].color))).toBeGreaterThan(0.3);
  });
});
