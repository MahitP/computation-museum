import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from './DiegeticText.js';
import { MaterialLibrary } from '../world/build/Materials.js';
import { blockWidth, interAdvance, MONO_ADVANCE } from './TextMetrics.js';
import {
  KIT, roundedBox, keyCap, basePlate, disposePart,
} from '../world/build/Kit.js';
import { SIGN, INK, signBox, hairline } from './SignKit.js';

/**
 * The key caps: a square cap for a one-character key, wider for a word, each with
 * its legend in JetBrains Mono on its face. Metres.
 */
export const CAP = Object.freeze({
  unit: 0.12,
  travel: 0.022,
  /** Large enough to be drawn from the starting view, 11.7 m away (core/TextLegibility.js). */
  legend: 0.1,
  /** Legend to the cap's edge on a word key. */
  pad: 0.035,
  /** Between the caps of one chord, and between two alternatives (`[,]  [.]`). */
  gap: 0.014,
  orGap: 0.07,
});
const LINE_HEIGHT = 1.2;
const PANEL_DEPTH = 0.05;
/** Box edge to content: rim, reveal and a margin generous enough for a 2.6 m board. */
const MARGIN = SIGN.rim + SIGN.reveal + 0.1;
const ROW_GAP = 0.05;
const TITLE = Object.freeze({ size: TYPE_SCALE.label, spacing: 0.16 });
const RULE = Object.freeze({ width: 0.24, height: 0.004, gap: 0.04 });
/** Clear space kept between a row's keys and its action. */
const COLUMN_GAP = 0.14;
const ACTION_SIZE = TYPE_SCALE.label;
/** The two legs: the lectern's flat blade, on its own plates. */
const LEG = Object.freeze({ width: 0.12, depth: 0.04, inset: 0.42 });
const FOOT = Object.freeze({ width: 0.34, depth: 0.3 });

/**
 * Pure: a row's keys as chords of caps. `'[W][A][S][D]'` is one chord of four;
 * `'[,]  [.]'` is two alternatives, the space between the brackets meaning "or".
 */
export function parseKeys(keys) {
  const chords = [];
  let chord = null;
  for (const [, legend, space] of String(keys).matchAll(/\[([^\]]+)\]|(\s+)/g)) {
    if (space !== undefined) { chord = null; continue; }
    if (!chord) { chord = []; chords.push(chord); }
    chord.push(legend);
  }
  return chords;
}

/** Pure: a cap's width for its legend. */
export const capWidth = (legend) => Math.max(CAP.unit, legend.length * MONO_ADVANCE * CAP.legend + CAP.pad * 2);

/** Pure: the caps of a row, each `{ legend, x, width }` from the row's left, and the row's width. */
export function layoutKeys(keys) {
  const caps = [];
  let x = 0;
  parseKeys(keys).forEach((chord, c) => {
    if (c > 0) x += CAP.orGap - CAP.gap;
    for (const legend of chord) {
      const width = capWidth(legend);
      caps.push({ legend, x: x + width / 2, width });
      x += width + CAP.gap;
    }
  });
  return { caps, width: Math.max(0, x - CAP.gap) };
}

/**
 * Pure: the size an action label must render at to sit beside its keys without
 * touching them.
 *
 * Written because the first version simply right-aligned the action and trusted it
 * to fit. It did not: two rows overlapped into an illegible smear. The keys are caps
 * now, measured by `layoutKeys`, and the action is Inter, measured by its own advance
 * widths (which err long, so the fit errs safe); the arithmetic is the same.
 */
export function actionSizeFor({ keys, action, width, actionSize = ACTION_SIZE, margin = MARGIN, keysWidth }) {
  const usable = width - margin * 2;
  const available = usable - (keysWidth ?? layoutKeys(keys).width) - COLUMN_GAP;
  if (available <= 0) return 0;
  const perMetre = blockWidth(action, { size: 1, advanceOf: interAdvance });
  const wanted = perMetre * actionSize;
  return wanted <= available ? actionSize : available / perMetre;
}

/**
 * Pure: the panel's size and every row's place on it, from its rows and the widest
 * it may be. One keys column (as wide as the widest row's caps), one action column
 * after it; the panel is as wide as that table needs, never wider than `width`.
 */
export function layoutControls({ title = '', rows, width }) {
  const keyRows = rows.map((row) => layoutKeys(row.keys));
  const keysWidth = keyRows.reduce((w, r) => Math.max(w, r.width), 0);
  const sized = rows.map((row) => ({
    ...row,
    size: actionSizeFor({ keys: row.keys, action: row.action, width, keysWidth }),
  }));
  const actionsWidth = sized.reduce((w, r) => Math.max(w,
    blockWidth(r.action, { size: r.size, advanceOf: interAdvance })), 0);
  const titleWidth = blockWidth(String(title).toUpperCase(), { size: TITLE.size, letterSpacing: TITLE.spacing, advanceOf: interAdvance });
  const content = Math.max(titleWidth, keysWidth + COLUMN_GAP + actionsWidth);
  const panelWidth = Math.min(width, content + MARGIN * 2);
  const titleHeight = title ? TITLE.size * LINE_HEIGHT + RULE.gap * 2 + RULE.height : 0;
  const height = MARGIN * 2 + titleHeight + rows.length * CAP.unit + Math.max(0, rows.length - 1) * ROW_GAP;
  const left = -panelWidth / 2 + MARGIN;
  const top = height / 2 - MARGIN;
  const firstRow = top - titleHeight;
  return {
    width: panelWidth,
    height,
    left,
    top,
    ruleY: top - TITLE.size * LINE_HEIGHT - RULE.gap - RULE.height / 2,
    actionX: left + keysWidth + COLUMN_GAP,
    rows: sized.map((row, i) => ({
      ...row,
      caps: keyRows[i].caps,
      // The row's centre line: caps and action are both centred on it.
      y: firstRow - i * (CAP.unit + ROW_GAP) - CAP.unit / 2,
    })),
  };
}

/**
 * The panel that teaches the controls, standing where a visitor arrives.
 *
 * The audit's first finding was that the opening frame taught nothing: no title, no
 * author legible from the spawn point, and no statement anywhere that WASD moves or
 * that `E` operates an exhibit. A visitor who did not think to press a key saw a
 * static scene and could reasonably conclude the page was broken.
 *
 * Sized from measurement rather than taste. Cap height in CSS pixels runs at about
 * `673 * size / distance` for this museum's camera, so from the opening view, 11.7 m
 * away, the actions and the cap legends are both about 6 px: small, but drawn. They
 * are comfortable to read from about 5 m.
 *
 * ## How it is built (BRIEF.md, "Lectern ... the controls panel")
 *
 * The signage family's steel box (SignKit.signBox), upright at eye height on two
 * of the lectern's flat blade legs and their weighted plates. The keys are real key
 * caps (Kit.keyCap, dished, radiused), pale against the graphite, their legends in
 * JetBrains Mono; each action is Inter in warm white beside them. A tracked-caps
 * title over a brass rule, the panel's one accent. Diegetic, like everything else
 * here: an object in the room, not an HTML overlay.
 */
export class ControlsMonolith {
  /**
   * @param rows `{ keys, action }` pairs, in the order a visitor needs them
   * @param width the widest the panel may be; it is as wide as its table needs
   */
  constructor({ title = 'CONTROLS', rows, width = 2.0, materials = null }) {
    this.group = new THREE.Group();
    this.group.name = 'controlsMonolith';
    this._texts = [];
    this._ownLibrary = materials ? null : new MaterialLibrary(null);
    const library = materials ?? this._ownLibrary;

    const laid = layoutControls({ title, rows, width });
    this.width = laid.width;
    this.height = laid.height;

    const box = signBox(library, { width: laid.width, height: laid.height, depth: PANEL_DEPTH, name: 'controls' });
    this.group.add(box);
    const faceZ = box.userData.faceZ;
    const insetFront = box.userData.insetFront;

    if (title) {
      const titleText = createText({
        font: FONT.sans,
        text: title.toUpperCase(),
        size: TITLE.size,
        color: INK.title,
        letterSpacing: TITLE.spacing,
        lineHeight: LINE_HEIGHT,
        anchorX: 'left',
        anchorY: 'top',
      });
      titleText.position.set(laid.left, laid.top, faceZ);
      this.group.add(titleText);
      this._texts.push(titleText);
      const rule = hairline(library, { width: RULE.width, height: RULE.height, name: 'controlsRule' });
      rule.position.set(laid.left + RULE.width / 2, laid.ruleY, insetFront + 0.001);
      this.group.add(rule);
    }

    const capMaterial = library.get('porcelain');
    for (const row of laid.rows) {
      for (const cap of row.caps) {
        // The cap's travel axis (its +y) turned to face out of the panel.
        const mesh = new THREE.Mesh(keyCap(cap.width, CAP.unit, CAP.travel), capMaterial);
        mesh.name = 'keyCap';
        mesh.rotation.x = Math.PI / 2;
        mesh.position.set(laid.left + cap.x, row.y, insetFront);
        mesh.receiveShadow = true;
        this.group.add(mesh);
        const legend = createText({
          font: FONT.mono,
          text: cap.legend,
          size: CAP.legend,
          color: INK.darkTitle,
          anchorX: 'center',
          anchorY: 'middle',
          lineHeight: 1,
        });
        legend.position.set(laid.left + cap.x, row.y, insetFront + CAP.travel + SIGN.lift);
        this.group.add(legend);
        this._texts.push(legend);
      }
      const action = createText({
        font: FONT.sans,
        text: row.action,
        size: row.size,
        color: INK.body,
        lineHeight: 1,
        anchorX: 'left',
        anchorY: 'middle',
      });
      action.position.set(laid.actionX, row.y, faceZ);
      this.group.add(action);
      this._texts.push(action);
    }

    // Two blade legs, each on its plate, reaching up behind the box to its middle,
    // where a cross-bracket ties them to it. `_plinth` holds them, as it held the one
    // post the slab used to stand on.
    this._plinth = new THREE.Group();
    this._plinth.name = 'controlsStand';
    this._legs = [];
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(roundedBox(LEG.width, 1, LEG.depth, 0.004), library.get('blackSteel'));
      leg.name = 'controlsLeg';
      leg.castShadow = true;
      leg.position.x = side * (laid.width / 2 - LEG.inset);
      const foot = basePlate(library, { width: FOOT.width, depth: FOOT.depth });
      // Centred under the panel, not the leg: the atrium's collider is 0.35 m deep about it.
      foot.position.set(leg.position.x, 0, PANEL_DEPTH / 2 + LEG.depth / 2);
      this._legs.push({ leg, foot });
      this._plinth.add(leg, foot);
    }
    this._plinth.position.z = -PANEL_DEPTH / 2 - LEG.depth / 2;
    const brace = new THREE.Mesh(roundedBox(laid.width - LEG.inset * 2 + LEG.width, 0.08, 0.02, KIT.radius.small),
      library.get('blackSteel'));
    brace.name = 'controlsBrace';
    brace.position.set(0, -laid.height / 4, -PANEL_DEPTH / 2 - 0.01);
    this.group.add(this._plinth, brace);
  }

  /**
   * Stands it with its panel centre at `height`, facing `yaw`. The legs run from
   * the floor to the panel's centre, behind it; their plates sit on the floor.
   */
  place({ x, y, z, yaw = 0, height = 1.55 }) {
    this.group.position.set(x, y + height, z);
    this.group.rotation.y = yaw;
    const thickness = KIT.base.thickness;
    for (const { leg, foot } of this._legs) {
      leg.scale.y = height - thickness;
      leg.position.y = -height + thickness + (height - thickness) / 2;
      foot.position.y = -height + thickness / 2;
    }
    return this;
  }

  dispose() {
    for (const t of this._texts) disposeText(t);
    this._texts = [];
    disposePart(this.group);
    this._ownLibrary?.dispose();
  }
}
