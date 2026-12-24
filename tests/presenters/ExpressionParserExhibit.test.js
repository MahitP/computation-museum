import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { cullTexts } from '../../src/core/TextLegibility.js';
import { MaterialLibrary, PALETTE } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { Lexer } from '../../src/exhibits/expressionParser/core/Lexer.js';
import { Parser } from '../../src/exhibits/expressionParser/core/Parser.js';
import { evaluate } from '../../src/exhibits/expressionParser/core/Evaluator.js';
import {
  MAX_INPUT, displayedError, wrapMonoRows,
} from '../../src/exhibits/expressionParser/presenter/ExpressionLayout.js';
import { DEFAULT_FRAME_WIDTH } from '../../src/core/DockFraming.js';

/**
 * The Expression Parser built for real: its presenters, the real cores, the
 * real Exhibit base (footprints, briefing), real Rapier for the colliders.
 * troika's `sync` is stubbed because it would fetch the font in a worker;
 * every position and size here is set by the presenters, not by troika.
 */

let ExpressionParserExhibit;
let allDiegeticTexts;
let emissiveTextColor;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ ExpressionParserExhibit } = await import(
    '../../src/exhibits/expressionParser/presenter/ExpressionParserExhibit.js'));
  ({ allDiegeticTexts, emissiveTextColor } = await import('../../src/ui3d/DiegeticText.js'));
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

const AT = { x: -6, y: 0, z: -14 };

async function built() {
  const exhibit = new ExpressionParserExhibit({ position: { ...AT } });
  await exhibit.build({ materials: new MaterialLibrary(null), physics, motion: { reduced: false } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

const worldBox = (object) => {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
};
const NO_KEYS = { text: [], backspaces: 0, submitPressed: false };

/** Types `source` into the terminal, presses Enter, and ticks docked until the replay is idle. */
function run(exhibit, source) {
  exhibit.terminal.setValue(source);
  exhibit.onIntent({ ...NO_KEYS, submitPressed: true });
  for (let i = 0; i < 4000 && exhibit._phase !== 'idle'; i += 1) exhibit.tick(1 / 60, { docked: true });
  for (let i = 0; i < 60; i += 1) exhibit.tick(1 / 60, { docked: true }); // let the last rise finish
  exhibit.group.updateMatrixWorld(true);
}

describe('ExpressionParserExhibit — footprint and placement', () => {
  it('tags the stand as its apparatus and keeps the operate and dock points clear', async () => {
    const e = await built();
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus.map((f) => f.name)).toEqual(['expression-parser:stand']);
    // Geometry is float32, so compare to 6 places.
    expect(apparatus[0].size.x).toBeCloseTo(0.9, 6);
    expect(apparatus[0].size.y).toBeCloseTo(0.95, 6);
    expect(apparatus[0].size.z).toBeCloseTo(0.42, 6);
    expect(e.footprintClearance()).toEqual([]);
    e.registerColliders();
    expect(e._colliders.length).toBe(e.footprints().length);
  });

  it('is still the candidate where Escape leaves the visitor (its operate position)', async () => {
    const e = await built();
    expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
  });

  it('mounts the terminal on the stand instead of floating it 2 cm above', async () => {
    const e = await built();
    const stand = worldBox(e.group.getObjectByName('stand'));
    const screen = worldBox(e.terminal._screen);
    expect(screen.min.y).toBeLessThan(stand.max.y); // reaches down past the stand top
    expect(screen.min.z).toBeLessThanOrEqual(stand.max.z); // back face touches the stand front
    expect(screen.min.z).toBeGreaterThan(stand.max.z - 0.002); // by no more than 2 mm
    expect(screen.max.y).toBeCloseTo(1.39, 6); // the top edge did not move
  });

  it('stands the result panel clear of the terminal, held by an arm into both', async () => {
    const e = await built();
    const screen = worldBox(e.terminal._screen);
    const panel = worldBox(e.evaluationFlow._panel);
    expect(panel.min.x - screen.max.x).toBeCloseTo(0.05, 6);
    expect(panel.intersectsBox(screen)).toBe(false);
    const arm = worldBox(e.group.getObjectByName('resultArm'));
    expect(arm.intersectsBox(screen)).toBe(true);
    expect(arm.intersectsBox(panel)).toBe(true);
    // From the 21st character on, the typed line used to vanish behind the panel.
    e.terminal.setValue('9'.repeat(MAX_INPUT));
    const lineEnd = AT.x + e.terminal.columnX(2 + MAX_INPUT + 1); // the caret's cell, too
    expect(lineEnd).toBeLessThan(screen.max.x);
  });

  it('seats the engage plate in its brass strip on the walnut front, not proud of the stand', async () => {
    const e = await built();
    const body = worldBox(e.group.getObjectByName('plinthBody'));
    const seat = worldBox(e.group.getObjectByName('engageBezel'));
    const plate = worldBox(e.plate.group.children[0]);
    expect(plate.min.z).toBeLessThan(body.max.z); // its back is in the recess
    expect(plate.max.z).toBeLessThan(seat.max.z); // its face is behind the bezel's
  });
});

describe('ExpressionParserExhibit — prompts', () => {
  it('approaches on E and, docked, names the key that runs it', async () => {
    const e = await built();
    expect(e.prompt).toBe('RUN  [E]');
    expect(e.dockedPrompt).toBe('RUN  [ENTER]');
  });
});

describe('TerminalPanel — the caret and the error caret', () => {
  it('puts the input caret in the cell after the last character, not on it', async () => {
    const { terminal } = await built();
    terminal.setValue('12 + 7 * (3 - 1)');
    const textEnd = terminal._lineText.position.x + 16 * 0.045;
    const caretLeft = terminal._caret.position.x - (0.075 * 0.5) / 2;
    expect(caretLeft).toBeGreaterThan(textEnd);
    expect(terminal._caret.position.x).toBeCloseTo(textEnd + 0.045 / 2, 12);
  });

  it("points '^' at the exact column, even at position 15 (it used to land one early)", async () => {
    const { terminal } = await built();
    terminal.setValue('12 + 7 * (3 - 1');
    terminal.setError(15, "Expected ')' at position 15");
    expect(terminal._errorCaretText.position.x).toBeCloseTo(terminal._lineText.position.x + 15 * 0.045, 12);
    expect(terminal._errorMessageText.text).toBe("Expected ')'");
  });

  it('keeps a hidden caret hidden through the distance culler, and clears stale text', async () => {
    const e = await built();
    const { terminal } = e;
    const camera = new THREE.Vector3(AT.x, 2.27, AT.z + 2.5); // the dock, 2.4 m from the screen
    cullTexts(allDiegeticTexts(), camera);
    expect(terminal._errorCaretText.visible).toBe(false); // the stray '^' under the prompt
    expect(terminal._errorMessageText.visible).toBe(false);

    terminal.setError(3, "Unrecognized character 'x' at position 3");
    cullTexts(allDiegeticTexts(), camera);
    expect(terminal._errorCaretText.visible).toBe(true);
    expect(terminal._errorMessageText.visible).toBe(true);

    terminal.insert('1'); // correcting the input clears the error
    cullTexts(allDiegeticTexts(), camera);
    expect(terminal._errorCaretText.visible).toBe(false);
    expect(terminal._errorMessageText.visible).toBe(false);
    expect(terminal._errorCaretText.text).toBe('');
    expect(terminal._errorMessageText.text).toBe('');
  });

  it('caps the line at MAX_INPUT and drops what the font cannot draw', async () => {
    const { terminal } = await built();
    terminal.clear();
    terminal.insert('1+א2');
    expect(terminal.value).toBe('1+2');
    terminal.insert('3'.repeat(40));
    expect(terminal.value).toHaveLength(MAX_INPUT);
  });

  it('has room for two message rows, and every error the cores can raise fits in them', async () => {
    const { terminal } = await built();
    expect(terminal.messageRows).toBe(2);
    expect(terminal.messageColumns).toBe(22);
    const inputs = [
      '12 @ 3', 'x', '1..2', '1.2.3', '(1 + 2', '1 +', ')', '1 2', '()', '*',
      '1 1234567890123456', '((((((((((((((((', '1 + (2 * 3', '9 9.999999999999',
    ];
    for (const source of inputs) {
      const lexed = new Lexer(source).tokenize();
      const error = lexed.error ?? new Parser(lexed.tokens).parse().error;
      expect(error, source).toBeTruthy();
      const rows = wrapMonoRows(displayedError(error.message), terminal.messageColumns);
      expect(rows, `${source}: ${error.message}`).toBeLessThanOrEqual(terminal.messageRows);
    }
  });
});

describe('the whole machine', () => {
  it('runs the seed to 26 with six edges, drawn as authored', async () => {
    const e = await built();
    run(e, '12 + 7 * (3 - 1)');
    expect(e.evaluationFlow._valueText.text).toBe('26');
    expect(e.astView._edges).toHaveLength(6);
    expect(e.astView.fit.scale).toBe(1);
    expect(e.tokenStrip.layout.scale).toBe(1);
  });

  it('fades each AST edge in over 0.3 s, not 0.3 s divided by the chip count', async () => {
    const e = await built();
    const source = '12 + 7 * (3 - 1)';
    const parsed = new Parser(new Lexer(source).tokenize().tokens).parse();
    e.astView.loadTrace(parsed.trace, parsed.ast, { baseY: 1.96 });
    e.astView.skip(); // 7 chips, 6 edges, all at opacity 0
    e.astView.tick(0.1);
    for (const edge of e.astView._edges) expect(edge.mesh.material.opacity).toBeCloseTo(1 / 3, 9);
  });

  it('flies each value in front of the chips, never inside one', async () => {
    const e = await built();
    const source = '2 + 3 * 4';
    const parsed = new Parser(new Lexer(source).tokenize().tokens).parse();
    e.astView.loadTrace(parsed.trace, parsed.ast, { baseY: 1.96 });
    e.astView.skip();
    e.evaluationFlow.loadTrace(evaluate(parsed.ast).trace, parsed.ast);
    let traveler = null;
    for (let i = 0; i < 400 && !traveler; i += 1) {
      e.evaluationFlow.tick(1 / 60);
      [traveler] = e.evaluationFlow._travelers;
    }
    expect(traveler).toBeTruthy();
    // A chip is a 0.02 m box on the tree's plane (z 0 in the view's frame).
    expect(traveler.from.z).toBeCloseTo(0.03, 12);
    expect(traveler.to.z).toBeCloseTo(0.03, 12);
    expect(traveler.text.position.z).toBeGreaterThan(0.01);
  });

  it('shows division by zero in two rows, amber at its emissive weight', async () => {
    const e = await built();
    run(e, '4 / 0');
    const value = e.evaluationFlow._valueText;
    expect(value.text).toBe('Division by zero');
    expect(wrapMonoRows(value.text, Math.floor(value.maxWidth / 0.045))).toBe(2);
    // setTextColor, not `.color =`: the latter drew it at x1.0.
    expect(value.color.getHex()).toBe(emissiveTextColor(PALETTE.amber, 1.4).getHex());
    run(e, '2 + 3 * 4');
    expect(value.text).toBe('14');
    expect(value.color.getHex()).toBe(emissiveTextColor(PALETTE.coolRamp[2], 1.4).getHex());
  });

  it('keeps a long expression inside the docked frame: rail, tree and result', async () => {
    const e = await built();
    run(e, '1+2+3+4+5+6+7+8+9');
    expect(e.evaluationFlow._valueText.text).toBe('45');
    expect(e.tokenStrip.layout.extent).toBeLessThanOrEqual(DEFAULT_FRAME_WIDTH + 1e-9);
    const { chipSize } = e.astView.fit;
    let top = -Infinity;
    for (const chip of e.astView._chips.values()) top = Math.max(top, chip.finalPosition.y + chipSize / 2);
    expect(top).toBeLessThanOrEqual(3.3695 + 1e-3);

    run(e, '999999999*99999999');
    const result = e.evaluationFlow._valueText;
    expect(result.text.length * 0.6 * result.fontSize).toBeLessThanOrEqual(result.maxWidth + 1e-9);
  });

  it('fits a long numeral to its token tile and its chip', async () => {
    const e = await built();
    run(e, '3.14159 * 2');
    const tile = e.tokenStrip._tiles[0];
    const [lexeme] = tile.texts;
    tile.backing.geometry.computeBoundingBox();
    const tileWidth = tile.backing.geometry.boundingBox.max.x - tile.backing.geometry.boundingBox.min.x;
    expect(7 * 0.6 * lexeme.fontSize).toBeLessThanOrEqual(tileWidth);
    const chip = [...e.astView._chips.values()].find((c) => c.label.text === '3.1416');
    expect(6 * 0.6 * chip.label.fontSize).toBeLessThanOrEqual(0.28 * 0.9 + 1e-9);
  });
});

describe('ExpressionParserExhibit.dispose', () => {
  it('releases every text it made', async () => {
    const before = allDiegeticTexts().size;
    const e = await built();
    run(e, '12 + 7 * (3 - 1)');
    const briefingTexts = [];
    for (const lectern of [e.briefing, e.reflection]) {
      lectern?.group.traverse((n) => { if (allDiegeticTexts().has(n)) briefingTexts.push(n); });
    }
    e.dispose();
    e.disposeBriefing();
    expect(allDiegeticTexts().size).toBe(before);
    expect(briefingTexts.length).toBeGreaterThan(0);
  });
});
