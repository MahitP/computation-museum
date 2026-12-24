import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Table } from '../core/Table.js';
import { ClassMap } from './ClassMap.js';
import { CardTable } from './CardTable.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard } from '../../../ui3d/ReadoutBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { blockWidth, interAdvance } from '../../../ui3d/TextMetrics.js';
import { PALETTE } from '../../../world/build/Materials.js';
import {
  consolePlinth, seatEngagePlate, titlePlate, posts, disposeParts,
} from '../../graphics2d/presenter/ConsoleCasework.js';

// --- Dock framing -----------------------------------------------------------
// The values Graphics2D arrived at and the Music Box reused. The apparatus spans
// 0.95 m (plinth top) to 2.88 m (title), the span those exhibits frame without
// clipping at this distance.
const DOCK_DISTANCE = 2.45;
const DOCK_CAMERA_Y = 2.25;
const DOCK_LOOKAT_Y = 1.92;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.78;
const CONSOLE_WIDTH = 3.6;

const MAP_WIDTH = 3.4;
const MAP_HEIGHT = 1.00;
const MAP_CENTRE_Y = 2.31;

const LOWER_CENTRE_Y = 1.36;
const LOWER_HEIGHT = 0.72;
const CARDS_WIDTH = 1.90;
const CARDS_X = -0.82;
const READOUT_WIDTH = 1.50;
const READOUT_X = 1.03;

const TITLE_Y = 2.88;
const TITLE = 'Blackjack Architecture';
const TITLE_SPACING = 0;

/**
 * The title's header strip. The title is light cyan (coolRamp[2], relative luminance
 * 0.610) and stood straight on the alcove's concrete (0xe8e4dc, 0.778): 1.25:1, where
 * AA asks for 4.5 (audit-7). On darkTrim it is 8.2:1. Bottom-anchored at the default
 * 1.45 line height, the label's baseline is 0.038 m above TITLE_Y and its caps reach
 * 0.115 m, so a 0.20 m strip centred on the caps leaves 6 cm above and below them.
 * It spans 2.857 to 3.057 m, 4.7 cm over the class map's top (2.81) and 0.15 m under
 * the dock camera's top ray at that depth (3.207 m at 16:9).
 */
const TITLE_STRIP_HEIGHT = 0.20;
const TITLE_STRIP_CENTRE = 0.077;
const TITLE_STRIP_MARGIN = 0.10;

// One message every 90 ms. A single `step()` can emit half a dozen — dealing a
// card asks the deck, tells the hand, and reads the total back — and releasing
// them together would show one flash where there were six messages. Staggering is
// what makes the traffic traceable rather than merely present.
const MESSAGE_INTERVAL = 0.09;
const RUN_STEP_INTERVAL = 0.18;

/** How long "FINISH THE HAND FIRST" holds the status after a refused [D], as at the Blackjack table. */
const NOTICE_SECONDS = 1.5;
const NOTICE = 'FINISH THE HAND FIRST';

const LEGEND_ENTRIES = [
  { keys: '[ENTER]', label: 'STEP' },
  { keys: '[R]', label: 'RUN' },
  { keys: '[D]', label: 'DEAL' },
  { keys: '[C]', label: 'CLEAR TRACE' },
  { keys: '[/]', label: 'RESET' },
];

/**
 * Blackjack Architecture.
 *
 * The source project is "console Blackjack built around a six-class
 * object-oriented architecture." Six classes is a claim about structure, and a
 * claim about structure is only inspectable if you can watch the structure work —
 * so this exhibit plays real hands and draws the messages they actually generate.
 *
 * The map shows all fifteen channels the six classes could talk through, not the
 * seven they do. That is deliberate: the interesting half of a boundary is the
 * half nothing crosses. `Deck` answers `Round` and never reaches past it;
 * `Hand` is asked what it is worth and never asked what to do about it, so it
 * appears only ever as a destination. Both facts are visible as channels that
 * stay dark while the hand plays out.
 *
 * Nothing here is scripted. `Bus` records real invocations through a Proxy, so
 * the light traces calls that happened, and wiring `Deck` to `Player` tomorrow
 * would light that channel without anyone editing this file.
 */
export class BlackjackArchitectureExhibit extends Exhibit {
  constructor({ position, facing = 1, seed = 11 }) {
    super({
      id: 'blackjack-architecture',
      wing: 'architecture',
      title: 'Blackjack Architecture',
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
      radius: 2.8,
      depth: 'light',
    });

    this.facing = facing;
    this.core = new Table({ seed, chips: 200, stake: 10 });
    this._pending = [];
    this._messageTimer = 0;
    this._running = false;
    this._stepTimer = 0;
    this._lastMessage = null;
    this._noticeTimer = 0;
  }

  get prompt() { return 'OPERATE  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js), the apparatus's footprint: the
    // body and the camera collide with it (Exhibit.footprints, registerColliders).
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    this.map = new ClassMap({ width: MAP_WIDTH, height: MAP_HEIGHT, materials });
    this.map.group.position.set(0, MAP_CENTRE_Y, 0.06);
    this.group.add(this.map.group);

    this.cards = new CardTable({ width: CARDS_WIDTH, height: LOWER_HEIGHT, materials });
    this.cards.group.position.set(CARDS_X, LOWER_CENTRE_Y, 0.06);
    this.group.add(this.cards.group);

    this.readout = new ReadoutBoard({
      title: 'Trace',
      width: READOUT_WIDTH,
      height: LOWER_HEIGHT,
      materials,
      rows: [
        { key: 'phase', label: 'PHASE' },
        { key: 'chips', label: 'CHIPS' },
        { key: 'last', label: 'LAST' },
      ],
    });
    this.readout.group.position.set(READOUT_X, LOWER_CENTRE_Y, 0.06);
    this.group.add(this.readout.group);
    // The map and the boards under it stand on posts from the deck, behind them.
    const legs = posts(materials, {
      xs: [-1.45, -0.2, 0.45, 1.5], y0: PLINTH_HEIGHT, y1: MAP_CENTRE_Y, z: 0.06 - 0.035,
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

    // The one line that tells a visitor to read the absences.
    this._hintText = createText({
      font: FONT.mono,
      text: 'DARK CHANNELS CARRY NO MESSAGES',
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      letterSpacing: 0.015,
      anchorX: 'center',
      anchorY: 'middle',
    });
    // Inside the map's own lower margin, not in the 0.06 m gap between panels —
    // there it collided with the map's bottom edge and read as a caption for
    // nothing. The lowest blocks sit at local y = -0.34, so this band is free.
    this._hintText.position.set(0, MAP_CENTRE_Y - MAP_HEIGHT / 2 + 0.055, 0.10);
    this.group.add(this._hintText);

    this.legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: CONSOLE_WIDTH - 0.1 });
    this.legend.group.position.set(0, PLINTH_HEIGHT + 0.004, PLINTH_DEPTH / 2 - 0.06);
    this.legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this.legend.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.62 });
    // Set into a machined brass strip on the walnut front, as on Hello World.
    const seat = seatEngagePlate(materials, this.plate, { width: 0.62, y: PLINTH_HEIGHT * 0.45, front: plinth.userData.front });
    this.group.add(seat, this.plate.group);
    this._parts.push(seat);

    const spot = new THREE.SpotLight(0xe4ecf2, 7.5, 6.5, 0.36, 0.75, 1.5);
    spot.position.set(0, MAP_CENTRE_Y + 1.4, 1.2);
    spot.target.position.set(0, MAP_CENTRE_Y - 0.4, 0);
    this.group.add(spot, spot.target);

    this._refresh();
  }

  onEngage() {
    super.onEngage();
    this._running = false;
    this._noticeTimer = 0;
    this._refresh();
  }

  onRelease() {
    super.onRelease();
    this._running = false;
  }

  onIntent(intent) {
    const repeats = intent.textRepeats;
    for (let i = 0; i < intent.text.length; i += 1) {
      const ch = intent.text[i].toLowerCase();
      // [R] is a toggle, so a held key's auto-repeats (Input's textRepeats) are not
      // presses: they started and paused the run at the OS key-repeat rate, as [P]
      // did at the Music Box. The other keys are one-shot actions and keep them.
      if (ch === 'r' && repeats?.[i] === true) continue;
      this._handleKey(ch);
    }
    if (intent.submitPressed) this._step();
  }

  _handleKey(ch) {
    if (ch === 'r') this._running = !this._running;
    else if (ch === 'd') this._deal();
    else if (ch === 'c') { this.map.clear(); this._lastMessage = null; }
    else if (ch === '/') this._reset();
    else return;
    this._refresh();
  }

  _reset() {
    this.core.reset();
    this.map.clear();
    this._pending.length = 0;
    this._lastMessage = null;
    this._running = false;
    this._noticeTimer = 0;
  }

  /**
   * The table refuses a deal mid-hand (it used to throw the hand and its stake
   * away), and a refusal emits no messages, so nothing on the apparatus changed: a
   * refused [D] says why rather than doing nothing visible, as the Blackjack table does.
   */
  _deal() {
    const { events } = this.core.deal();
    if (events.length === 0) this._noticeTimer = NOTICE_SECONDS;
    this._enqueue(events);
    this._refresh();
  }

  _step() {
    const { events } = this.core.step();
    this._enqueue(events);
    if (this.core.phase === 'done') this._running = false;
    this._refresh();
  }

  _enqueue(events) {
    for (const e of events) if (e.type === 'message') this._pending.push(e);
  }

  _refresh() {
    const s = this.core.state;
    this.cards.update(s);

    this.readout.setValue('phase', s.phase.toUpperCase());
    this.readout.setValue('chips', `${s.chips}`);
    this.readout.setValue('last', this._lastMessage
      ? `${this._lastMessage.from}>${this._lastMessage.to} ${this._lastMessage.message}`
      : '—');

    // The channel count stays on screen at settlement rather than being replaced
    // by the outcome. The moment the hand finishes is exactly when that number is
    // most complete, and it is the one the exhibit is actually about.
    const used = this.map.usedCount;
    const settled = s.outcomes.length > 0;
    const tail = settled
      ? s.outcomes.map((o) => o.result.toUpperCase()).join(' / ')
      : `${s.messageCount} MSG`;
    const overflow = this.cards.overflow;
    this.readout.setStatus(this._noticeTimer > 0
      ? NOTICE
      : `${used}/15 CHANNELS — ${overflow > 0 ? `+${overflow} SPLIT` : tail}`);
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);
    this.map.tick(dt);

    if (!docked) return;

    if (this._noticeTimer > 0) {
      this._noticeTimer -= dt;
      if (this._noticeTimer <= 0) { this._noticeTimer = 0; this._refresh(); }
    }

    if (this._pending.length > 0) {
      // Reduced motion drains the burst in one tick. The travelling light is the
      // casualty; the accumulated channel glow and the counts still carry the
      // architecture, which is what the exhibit is actually about.
      if (this.motion?.reduced) {
        for (const m of this._pending) { this.map.send(m.from, m.to); this._lastMessage = m; }
        this._pending.length = 0;
        this._refresh();
        return;
      }
      this._messageTimer += dt;
      let sent = false;
      while (this._pending.length > 0 && this._messageTimer >= MESSAGE_INTERVAL) {
        this._messageTimer -= MESSAGE_INTERVAL;
        const m = this._pending.shift();
        this.map.send(m.from, m.to);
        this._lastMessage = m;
        sent = true;
      }
      // Only when a message went: one does every 0.09 s, about one step in five, and
      // a refresh reads the whole table state and re-sets every readout line.
      if (sent) this._refresh();
      return;
    }

    // Only advance once the previous step's traffic has finished travelling, so
    // running never outruns the light it is meant to show.
    if (!this._running) return;
    this._stepTimer += dt;
    if (this._stepTimer >= RUN_STEP_INTERVAL) {
      this._stepTimer = 0;
      if (this.core.phase === 'done') this._running = false;
      else this._step();
    }
  }

  setProximate(value) { this._proximate = value; }

  dispose() {
    if (this._titleText) disposeText(this._titleText);
    if (this._hintText) disposeText(this._hintText);
    this.map?.dispose();
    this.cards?.dispose();
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
    for (const part of this._parts ?? []) disposeParts(part);
  }
}
