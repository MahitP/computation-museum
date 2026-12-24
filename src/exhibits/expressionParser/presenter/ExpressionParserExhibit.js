import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Lexer } from '../core/Lexer.js';
import { Parser } from '../core/Parser.js';
import { evaluate } from '../core/Evaluator.js';
import { TerminalPanel } from './TerminalPanel.js';
import { TokenStrip } from './TokenStrip.js';
import { AstView } from './AstView.js';
import { EvaluationFlow, PANEL_WIDTH as RESULT_WIDTH } from './EvaluationFlow.js';
import { frameTopAt } from './ExpressionLayout.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { roundedBox } from '../../../world/build/Kit.js';
import { caseworkPlinth, seatEngagePlate, disposeCasework } from '../../helloWorld/presenter/casework.js';

/** Seeds the terminal so pressing Enter immediately shows the whole machine work. */
const SEED_EXPRESSION = '12 + 7 * (3 - 1)';

// --- Physical layout, all in the exhibit's own local frame (floor = y 0) ---
//
// Every readable surface sits in one frontal plane (SCREEN_Z) so nothing is
// angled off-axis from the docked camera — this exhibit stacks vertically
// rather than tilting, since the plan's legibility gate is unforgiving of
// off-axis text. Reading material close to the terminal (the input line,
// the error message, the result readout) uses TYPE_SCALE.body/caption and
// stays near dock-camera height; the token/AST glyphs riding higher use the
// larger TYPE_SCALE.label, which tolerates the extra few tens of centimetres
// of distance the tall composition demands. See the presenter report for the
// measured cap heights this was tuned against.
const STAND_WIDTH = 0.9;
const STAND_HEIGHT = 0.95;
const STAND_DEPTH = 0.42;
const SCREEN_Z = STAND_DEPTH / 2 + 0.02;

// The terminal: 0.46 m tall, its top edge where it always was (1.39 m, 3 cm
// under the token tiles). It was 0.42 tall at y 1.18, which left its bottom
// edge (0.97) floating 2 cm above the 0.95 m stand top with nothing holding
// it, and room for only one row of error message (audit-6). Now its bottom
// edge is at 0.93, 2 cm down the stand's front face, and its back face (z
// 0.209) sits 1 mm into that face (0.21): mounted on the stand, with two
// message rows (see TerminalPanel.messageRows).
const TERMINAL_WIDTH = 1.15;
const TERMINAL_HEIGHT = 0.46;
const SCREEN_Y = 1.39 - TERMINAL_HEIGHT / 2;
// The terminal's screen box is centred 6 mm behind its group (TerminalPanel).
const SCREEN_BOX_Z = SCREEN_Z - 0.006;

// The result panel stands clear of the terminal, 5 cm from its edge. At
// x 0.8 the two interpenetrated by 5.5 cm with coplanar top and bottom faces,
// and the panel's front sat 3 mm in front of the typed text, so from the 21st
// character on the input disappeared behind it. 0.575 + 0.05 + 0.28 = 0.905.
const RESULT_GAP = 0.05;
const RESULT_X = TERMINAL_WIDTH / 2 + RESULT_GAP + RESULT_WIDTH / 2;

const TOKEN_RAIL_Y = 1.62;
// Gap above the token rail before the AST's own lowest leaf.
const AST_BASE_Y = TOKEN_RAIL_Y + 0.34;

// Dock framing: head-on, centred between the terminal and the AST above it
// rather than on the terminal alone, so the whole machine — screen, rail,
// and tree — sits inside one authored shot. Measured against the seeded
// expression's tree (screen bottom ~0.97 m to the root chip's top ~3.34 m):
// centring the look-at on that span's midpoint and pulling back to 2.5 m is
// what a real vertical-FOV measurement (58 deg, see DiegeticText.js) showed
// was needed to keep the root inside frame — see the presenter report.
const DOCK_DISTANCE = 2.5;
const DOCK_LOOKAT_Y = 2.15;
const DOCK_CAMERA_Y = DOCK_LOOKAT_Y + 0.12;
const OPERATE_Z = DOCK_DISTANCE + 1.0;

/**
 * The highest the AST's root chip may reach: the docked frame's top edge on
 * the tree's plane (3.39 m, frameTopAt) less 2 cm. The seed's root top is
 * 3.36 m, so the seed draws as authored and a deeper tree is scaled to fit
 * (AstView.loadTrace, fitTree).
 */
const AST_MAX_TOP = frameTopAt({
  cameraY: DOCK_CAMERA_Y,
  lookAtY: DOCK_LOOKAT_Y,
  dockDistance: DOCK_DISTANCE,
  planeDistance: DOCK_DISTANCE - SCREEN_Z,
}) - 0.02;

/**
 * The museum's flagship exhibit: a terminal wired to the real Lexer, Parser,
 * and Evaluator cores. Typing an expression and pressing Enter runs all
 * three eagerly, then replays their traces through TokenStrip, AstView, and
 * EvaluationFlow in sequence — lexing, then parsing, then evaluating — so a
 * visitor can follow each phase completing before the next begins.
 *
 * A second Enter while a phase is still animating fast-forwards it to
 * completion instead of restarting the whole run — the plan's suggested
 * "single-stepping" without a second control scheme: pacing to teach on the
 * first watch, a skip for a second visit.
 */
export class ExpressionParserExhibit extends Exhibit {
  constructor({ position }) {
    super({
      id: 'expression-parser',
      wing: 'foundations',
      title: 'The Expression Parser',
      position,
      // The nine tokens of the sum it opens with, wider than its console.
      frameWidth: 4.3,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      operatePosition: { x: position.x, y: position.y, z: position.z + OPERATE_Z },
      radius: 2.8,
      depth: 'deep',
    });

    this._phase = 'idle';
    this._lexError = null;
    this._parseError = null;
    this._pendingParse = null;
    this._pendingEval = null;
    this._proximate = false;
    /** The last line run that had an answer; the hanging tree in the room picks it up. */
    this.answered = null;
  }

  get prompt() { return 'RUN  [E]'; }

  /** What the touch controls' text field asks for. */
  get typed() { return 'Type a sum'; }

  /** In-exhibit hint: once docked, E does nothing and Enter runs the machine. */
  get dockedPrompt() { return 'RUN  [ENTER]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    // The stand is the casework family's walnut plinth (casework.js): toe-kick,
    // radiused body with its reveal, graphite deck on a shadow gap.
    const stand = caseworkPlinth(materials, { width: STAND_WIDTH, depth: STAND_DEPTH, height: STAND_HEIGHT });
    stand.name = 'stand';
    // The apparatus's footprint: the body and the camera collide with it
    // (Exhibit.footprints, registerColliders).
    stand.userData.footprint = true;
    this.group.add(stand);
    this._parts = [stand];

    // What holds the terminal up: a black-steel blade standing on the deck
    // behind it, on a foot plate, the way a monitor stands on its neck.
    const bladeHeight = 0.36;
    const blade = new THREE.Mesh(roundedBox(0.32, bladeHeight, 0.012, 0.003), materials.get('blackSteel'));
    blade.name = 'terminalBlade';
    blade.position.set(0, STAND_HEIGHT + bladeHeight / 2, SCREEN_BOX_Z - 0.015 - 0.006);
    const foot = new THREE.Mesh(roundedBox(0.4, 0.01, 0.16, 0.003), materials.get('blackSteel'));
    foot.position.set(0, STAND_HEIGHT + 0.005, blade.position.z - 0.07);
    for (const m of [blade, foot]) { m.castShadow = true; m.receiveShadow = true; }
    this.group.add(blade, foot);
    this._parts.push(blade, foot);

    this.terminal = new TerminalPanel({ width: TERMINAL_WIDTH, height: TERMINAL_HEIGHT, materials });
    this.terminal.group.position.set(0, SCREEN_Y, SCREEN_Z);
    this.group.add(this.terminal.group);

    // The result panel hangs beside the stand, past its 0.45 m half-width, so
    // a short arm holds it to the terminal: the 5 cm gap plus 1 cm into each
    // panel, inside both of their 3 cm depths.
    const arm = new THREE.Mesh(roundedBox(RESULT_GAP + 0.02, 0.06, 0.02, 0.003), materials.get('blackSteel'));
    arm.name = 'resultArm';
    arm.position.set(TERMINAL_WIDTH / 2 + RESULT_GAP / 2, SCREEN_Y, SCREEN_BOX_Z);
    this.group.add(arm);
    this._parts.push(arm);

    this.tokenStrip = new TokenStrip({ materials });
    this.tokenStrip.group.position.set(0, TOKEN_RAIL_Y, SCREEN_Z);
    this.group.add(this.tokenStrip.group);

    this.astView = new AstView();
    this.astView.group.position.set(0, 0, SCREEN_Z);
    this.group.add(this.astView.group);

    this.evaluationFlow = new EvaluationFlow({ astView: this.astView, height: TERMINAL_HEIGHT, materials });
    this.evaluationFlow.group.position.set(RESULT_X, SCREEN_Y, SCREEN_Z);
    this.group.add(this.evaluationFlow.group);

    // Seated in a brass engage strip on the walnut front, the way Hello
    // World's is. (At +0.012 on the old box it stood 6 mm proud on nothing.)
    this.plate = new EngagePlate({ label: this.prompt, width: 0.55 });
    const strip = seatEngagePlate(materials, this.plate, { width: 0.55, y: 0.62, front: stand.userData.front });
    this.group.add(strip, this.plate.group);
    this._parts.push(strip);

    // The alcove's own spot (see Foundations.js) lights the room; this one
    // is the exhibit's own apparatus, covering the full terminal-to-AST
    // height so the stand and the tree's edges (unlit basic materials aside)
    // read as physical objects rather than silhouettes. Mounted well above
    // the tallest chip and angled down at the composition's centre — sitting
    // any closer to the AST (an earlier revision placed it at y=3.2, almost
    // level with the root) blew the nearest chips out to near-white.
    const spot = new THREE.SpotLight(0xdfeaf2, 13, 8.5, 0.6, 0.55, 1.35);
    spot.position.set(0, 5.0, 1.1);
    spot.target.position.set(0, 2.0, 0);
    this.group.add(spot, spot.target);

    this.terminal.setValue(SEED_EXPRESSION);
  }

  /** Everything this exhibit built. The briefing is the base class's (Sector disposes it). */
  dispose() {
    this.terminal?.dispose();
    this.tokenStrip?.dispose();
    this.evaluationFlow?.dispose();
    this.astView?.dispose();
    this.plate?.dispose();
    for (const part of this._parts ?? []) disposeCasework(part);
    this._parts = [];
    super.dispose?.();
  }

  onEngage() {
    super.onEngage();
  }

  onRelease() {
    super.onRelease();
  }

  onIntent(intent) {
    if (intent.text.length > 0) this.terminal.insert(intent.text.join(''));
    if (intent.backspaces > 0) this.terminal.backspace(intent.backspaces);
    if (intent.submitPressed) {
      if (this._phase === 'idle') this._run();
      else this._skipPhase();
    }
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.terminal.tick(dt);
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);

    if (!docked) return;

    // All three tick every frame regardless of which phase is currently
    // revealing new events — each presenter's own rise/pulse/travel
    // animations need to keep advancing after their reveal loop finishes,
    // not just up to the instant `done` flips. Gating a presenter's tick
    // entirely behind "its phase is active" starved the very last chip or
    // tile revealed: it got exactly one animation frame (the same tick that
    // set `done`) before ticking that presenter stopped for good, freezing
    // it mid-fade forever.
    this.tokenStrip.tick(dt);
    this.astView.tick(dt);
    this.evaluationFlow.tick(dt);

    if (this._phase === 'lexing' && this.tokenStrip.done) {
      this._advanceFromLexing();
    } else if (this._phase === 'parsing' && this.astView.done) {
      this._advanceFromParsing();
    } else if (this._phase === 'evaluating' && this.evaluationFlow.done) {
      this._phase = 'idle';
    }
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }

  // -- pipeline ---------------------------------------------------------

  _run() {
    const source = this.terminal.value;

    this.tokenStrip.reset();
    this.astView.reset();
    this.evaluationFlow.reset();
    this.terminal.clearError();

    // Clear both error slots up front. A lex error returns early below without
    // ever reaching the parser, so a stale `_parseError` from a previous run
    // would survive into this one. It is not currently displayed, because
    // `_advanceFromLexing` checks `_lexError` first — but leaving corrupt state
    // reachable is how a later change starts reporting the wrong position.
    this._lexError = null;
    this._parseError = null;

    const lexResult = new Lexer(source).tokenize();
    this._lexError = lexResult.error;
    this._pendingParse = null;
    this._pendingEval = null;

    this.tokenStrip.loadTrace(lexResult.trace);
    this._phase = 'lexing';

    if (lexResult.error) return;

    const parseResult = new Parser(lexResult.tokens).parse();
    this._parseError = parseResult.error;
    this._pendingParse = parseResult;

    if (parseResult.error) return;

    this._pendingEval = evaluate(parseResult.ast);
    if (!this._pendingEval.error) this.answered = source;
  }

  _advanceFromLexing() {
    if (this._lexError) {
      this.terminal.setError(this._lexError.position, this._lexError.message);
      this._phase = 'idle';
      return;
    }
    if (this._parseError) {
      this.terminal.setError(this._parseError.position, this._parseError.message);
      this._phase = 'idle';
      return;
    }
    this._phase = 'parsing';
    this.astView.loadTrace(this._pendingParse.trace, this._pendingParse.ast, {
      baseY: AST_BASE_Y, maxTop: AST_MAX_TOP,
    });
  }

  _advanceFromParsing() {
    this._phase = 'evaluating';
    this.evaluationFlow.loadTrace(this._pendingEval.trace, this._pendingParse.ast);
  }

  _skipPhase() {
    if (this._phase === 'lexing') this.tokenStrip.skip();
    else if (this._phase === 'parsing') this.astView.skip();
    else if (this._phase === 'evaluating') this.evaluationFlow.skip();
  }
}
