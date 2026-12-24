import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Seat } from '../core/Seat.js';
// Reused, not reimplemented — the same panel the architecture exhibit draws its
// hands on. Importing across exhibits is deliberate here: this exhibit's whole
// claim is that nothing is duplicated, and that has to include the presenter
// where it reasonably can.
import { CardTable } from '../../blackjackArchitecture/presenter/CardTable.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard } from '../../../ui3d/ReadoutBoard.js';
import {
  consolePlinth, posts, seatEngagePlate, titlePlate, disposeParts,
} from '../../graphics2d/presenter/ConsoleCasework.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { blockWidth, interAdvance } from '../../../ui3d/TextMetrics.js';

const DOCK_DISTANCE = 2.45;
const DOCK_CAMERA_Y = 2.05;
const DOCK_LOOKAT_Y = 1.80;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.78;
const CONSOLE_WIDTH = 3.4;

const LOWER_Y = 1.62;
const LOWER_HEIGHT = 0.72;
const CARDS_WIDTH = 1.55;
const CARDS_X = -0.86;
const READOUT_WIDTH = 1.45;
const READOUT_X = 0.95;
const TITLE_Y = 2.20;
const TITLE = 'Blackjack';
const TITLE_SPACING = 0;

/**
 * The title's header strip. The title is light cyan (coolRamp[2], relative luminance
 * 0.610) and stood straight on the alcove's concrete (0xe8e4dc, 0.778): 1.25:1, where
 * AA asks for 4.5 (audit-7). On darkTrim it is 8.2:1. Bottom-anchored at the default
 * 1.45 line height, the label's baseline is 0.038 m above TITLE_Y and its caps reach
 * 0.115 m, so a 0.20 m strip centred on the caps leaves 6 cm above and below them.
 * It spans 2.177 to 2.377 m, 0.20 m over the panels' tops (1.98) and 0.72 m under the
 * dock camera's top ray at that depth (3.099 m at 16:9).
 */
const TITLE_STRIP_HEIGHT = 0.20;
const TITLE_STRIP_CENTRE = 0.077;
const TITLE_STRIP_MARGIN = 0.10;

/** How long "FINISH THE HAND FIRST" holds the status after a refused [D]. */
const NOTICE_SECONDS = 1.5;

const AUTO_STEP_INTERVAL = 0.30;

const LEGEND_ENTRIES = [
  { keys: '[H]', label: 'HIT' },
  { keys: '[S]', label: 'STAND' },
  { keys: '[D]', label: 'DEAL' },
  { keys: '[R]', label: 'RESET' },
];

/**
 * A blackjack seat, played on the museum's own cards.
 *
 * Every card, every total and every dealer decision here comes from the same
 * `Deck`, `Hand` and `Dealer` that the Software Architecture wing draws its
 * message traffic across. Only the decider changes: upstairs `Player` applies
 * basic strategy, here a visitor presses `[H]` or `[S]`.
 *
 * The dealer's hole card stays face down until the visitor stands, because a
 * visitor who can see it is not playing blackjack. The `Seat` core decides when it
 * is concealed; this presenter only draws a `?` where the concealed card sits.
 */
export class BlackjackTableExhibit extends Exhibit {
  constructor({ position, facing = 1, seed = 19 }) {
    super({
      id: 'blackjack-table',
      wing: 'gallery',
      title: 'Blackjack',
      position,
      // The console plus 0.1 m either side, rather than the museum's widest (3.9 m),
      // so a narrow viewport pulls the dock camera back only as far as this one needs.
      frameWidth: CONSOLE_WIDTH + 0.2,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      operatePosition: {
        x: position.x,
        y: position.y,
        z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.6,
      depth: 'light',
    });

    this.facing = facing;
    this.core = new Seat({ seed, chips: 200, stake: 10 });
    this._timer = 0;
    this._message = '';
    this._notice = null;
    this._noticeTimer = 0;
  }

  get prompt() { return 'PLAY  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js), the apparatus's footprint: the
    // body and the camera collide with it (Exhibit.footprints, registerColliders).
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    this.cards = new CardTable({
      width: CARDS_WIDTH, height: LOWER_HEIGHT, materials, playerRows: 1,
    });
    this.cards.group.position.set(CARDS_X, LOWER_Y, 0.06);
    this.group.add(this.cards.group);

    this.readout = new ReadoutBoard({
      title: 'Seat',
      width: READOUT_WIDTH,
      height: LOWER_HEIGHT,
      materials,
      rows: [
        { key: 'chips', label: 'CHIPS' },
        { key: 'bet', label: 'BET' },
        { key: 'shoe', label: 'SHOE' },
      ],
    });
    this.readout.group.position.set(READOUT_X, LOWER_Y, 0.06);
    this.group.add(this.readout.group);

    // Both boards stand on the deck rather than hang over it.
    const legs = posts(materials, {
      xs: [CARDS_X - 0.5, CARDS_X + 0.5, READOUT_X - 0.45, READOUT_X + 0.45],
      y0: PLINTH_HEIGHT, y1: LOWER_Y, z: 0.06 - 0.035,
    });
    this.group.add(legs);
    this._parts.push(legs);

    this._titleText = createText({
      text: TITLE,
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      letterSpacing: TITLE_SPACING,
      anchorX: 'center',
      anchorY: 'bottom',
    });
    this._titleText.position.set(0, TITLE_Y, 0.02);
    this.group.add(this._titleText);

    const titleWidth = blockWidth(TITLE, { size: TYPE_SCALE.label, letterSpacing: TITLE_SPACING, advanceOf: interAdvance });
    this.titleStrip = titlePlate(materials, { width: titleWidth + 2 * TITLE_STRIP_MARGIN, height: TITLE_STRIP_HEIGHT });
    // Its face at z 0.005, 1.5 cm behind the glyphs.
    this.titleStrip.position.set(0, TITLE_Y + TITLE_STRIP_CENTRE, -0.01);
    this.group.add(this.titleStrip);
    this._parts.push(this.titleStrip);

    this.legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: CONSOLE_WIDTH - 0.6 });
    this.legend.group.position.set(0, PLINTH_HEIGHT + 0.004, PLINTH_DEPTH / 2 - 0.06);
    this.legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this.legend.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.62 });
    // Set into a machined brass strip on the walnut front, as on Hello World.
    const seat = seatEngagePlate(materials, this.plate, { width: 0.62, y: PLINTH_HEIGHT * 0.45, front: plinth.userData.front });
    this.group.add(seat, this.plate.group);
    this._parts.push(seat);

    const spot = new THREE.SpotLight(0xe4ecf2, 7.0, 6.0, 0.36, 0.75, 1.5);
    spot.position.set(0, LOWER_Y + 1.5, 1.2);
    spot.target.position.set(0, LOWER_Y, 0);
    this.group.add(spot, spot.target);

    this._refresh();
  }

  onEngage() {
    super.onEngage();
    this.core.reset();
    this._timer = 0;
    this._noticeTimer = 0;
    this._refresh();
  }

  onIntent(intent) {
    for (const ch of intent.text) this._handleKey(ch.toLowerCase());
  }

  _handleKey(ch) {
    if (ch === 'h') this.core.hit();
    else if (ch === 's') this.core.stand();
    else if (ch === 'd') this._deal();
    else if (ch === 'r') { this.core.reset(); this._noticeTimer = 0; }
    else return;
    this._refresh();
  }

  /**
   * The seat refuses a deal mid-hand (it used to throw the hand and its stake away),
   * so a refused [D] says why rather than doing nothing visible.
   */
  _deal() {
    if (this.core.deal().events.length > 0) return;
    this._notice = 'FINISH THE HAND FIRST';
    this._noticeTimer = NOTICE_SECONDS;
  }

  _refresh() {
    const s = this.core.state;

    // A concealed hole card is drawn as '?', never omitted: a dealer showing one
    // card would read as a dealing bug rather than as a face-down card.
    const dealerCards = s.dealer.concealed && s.dealer.cards.length > 1
      ? [s.dealer.cards[0], { rank: '?', suit: 'hidden' }]
      : s.dealer.cards;

    this.cards.update({
      hands: s.hand.cards.length > 0 ? [{ ...s.hand, index: 0, done: false, fromSplit: false }] : [],
      dealer: {
        ...s.dealer,
        cards: dealerCards,
        // While concealed the dealer's total is not the visitor's to know either.
        total: s.dealer.concealed ? null : s.dealer.total,
        bust: s.dealer.concealed ? false : s.dealer.bust,
        blackjack: s.dealer.concealed ? false : s.dealer.blackjack,
      },
    });

    this.readout.setValue('chips', `${s.chips}`);
    this.readout.setValue('bet', `${s.hand.bet}`);
    this.readout.setValue('shoe', `${s.remaining} left`);
    this.readout.setStatus(this._statusFor(s));
  }

  _statusFor(s) {
    if (this._noticeTimer > 0) return this._notice;
    if (s.phase === 'done') {
      const label = s.outcome === 'blackjack' ? 'BLACKJACK' : (s.outcome || '').toUpperCase();
      return `${label} — [D] DEAL AGAIN`;
    }
    if (s.canAct) return `YOUR MOVE — ${s.hand.total}${s.hand.soft ? ' SOFT' : ''}`;
    if (s.phase === 'dealer') return 'DEALER DRAWS';
    return 'DEALING';
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);
    if (!docked) return;

    if (this._noticeTimer > 0) {
      this._noticeTimer -= dt;
      if (this._noticeTimer <= 0) { this._noticeTimer = 0; this._refresh(); }
    }

    // The automatic phases advance on a beat so a visitor sees cards arrive one at
    // a time. `step()` is a no-op during their turn, so this never plays for them.
    // Scalar reads: this runs every docked step, mostly while the visitor thinks, and
    // `state` copies both hands into a fresh object.
    const core = this.core;
    if (core.canAct || core.phase === 'done') { this._timer = 0; return; }
    // Reduced motion deals the whole opening in one tick rather than a card at a
    // time. The visitor still decides every hit and stand — what goes is the
    // pacing, not the interaction.
    if (this.motion?.reduced) {
      let guard = 0;
      while (!core.canAct && core.phase !== 'done' && guard < 40) {
        this.core.step();
        guard += 1;
      }
      this._refresh();
      return;
    }
    this._timer += dt;
    if (this._timer >= AUTO_STEP_INTERVAL) {
      this._timer = 0;
      this.core.step();
      this._refresh();
    }
  }

  setProximate(value) { this._proximate = value; }

  dispose() {
    if (this._titleText) disposeText(this._titleText);
    this.cards?.dispose();
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
    for (const part of this._parts ?? []) disposeParts(part);
  }
}
