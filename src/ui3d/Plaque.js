import * as THREE from 'three';
import { createText, disposeText, TYPE_SCALE } from './DiegeticText.js';
import { wrapRowsSans } from './TextMetrics.js';
import {
  KIT, roundedBox, roundedPanel, releaseGeometry,
} from '../world/build/Kit.js';
import { INK } from './SignKit.js';

/** Margin inside the plate's edge, all round. */
const PAD = 0.08;
/** From the title's first line to where the body starts, past the title's own height. */
const TITLE_GAP = 0.09;
/** The hairline rule sits halfway down that gap. */
const RULE_DROP = 0.045;
/** Extra air under the body, on top of the pad. */
const FOOT = 0.12;
/** troika's line height for both texts: `createText`'s default. */
const LINE_HEIGHT = 1.45;
const TITLE_SPACING = 0;
const PLATE_DEPTH = 0.02;

/**
 * Pure: how tall a plaque is, and where its parts sit, from its text's measured size.
 *
 * `titleRows` and `bodyHeight` (troika's block height, metres) are the only inputs
 * that vary. The first title row is counted at its cap size, 0.105, as the plaque was
 * always laid out; each further row adds a full line, so a title long enough to wrap
 * pushes the rule and body down instead of being drawn through.
 *
 * `anchor` says where the group's origin is: `'center'`, the plate's centre (every
 * wall plaque, hung on a centre line), or `'bottom'`, the plate's bottom edge (a
 * plaque standing on something, which must grow upward, not into what it stands on).
 * Returned y values are in the group's frame.
 */
export function layoutPlaque({ titleRows = 1, bodyHeight, anchor = 'center' }) {
  const rows = Math.max(1, titleRows);
  const titleHeight = TYPE_SCALE.label * (1 + (rows - 1) * LINE_HEIGHT);
  const height = PAD * 2 + titleHeight + TITLE_GAP + bodyHeight + FOOT;
  const top = anchor === 'bottom' ? height : height / 2;
  const innerTop = top - PAD;
  return {
    height,
    plateY: top - height / 2,
    titleY: innerTop,
    ruleY: innerTop - titleHeight - RULE_DROP,
    bodyY: innerTop - titleHeight - TITLE_GAP,
  };
}

/**
 * Pure: the plaque's layout before troika has measured anything, from Inter's own
 * advance widths (`wrapRowsSans`). Kerning is left out, which only ever makes a line
 * look longer, so this errs to one row too many rather than too few.
 */
export function estimatePlaque({ title, body, width, anchor = 'center' }) {
  const textWidth = width - PAD * 2;
  const titleRows = wrapRowsSans(String(title), textWidth, TYPE_SCALE.label, TITLE_SPACING);
  const bodyHeight = wrapRowsSans(String(body), textWidth, TYPE_SCALE.body) * TYPE_SCALE.body * LINE_HEIGHT;
  return { titleRows, bodyHeight, ...layoutPlaque({ titleRows, bodyHeight, anchor }) };
}

/**
 * A wall plaque: a pale plate with dark lettering and a brass rule.
 * Museum voice — the prose budget for the entire building is under 900 words,
 * so a plaque carries at most two sentences.
 *
 * ## Sized to its text, twice
 *
 * The plate used to be measured with `bodyText.sync()` followed by a read of the
 * geometry's bounding box. troika lays text out asynchronously, and `createText` had
 * already synced, so the second sync did nothing and the box was troika's initial
 * empty one: every plaque fell back to "about two lines" and was a constant 0.70 m
 * tall. The Gallery's six-line body hung 0.43 m below its plate (audit-7).
 *
 * Now the plate is laid out at once from an estimate that cannot under-count
 * (`estimatePlaque`), so it is the right size on the first frame and its height is
 * known to the wing placing it; then again from troika's own block bounds when each
 * text's layout arrives, which absorbs kerning and anything else the estimate leaves
 * out. The plate is a unit-height box scaled to fit, so the second pass changes a
 * scale and three positions, not geometry.
 */
export class Plaque {
  constructor({ title, body, width = 1.15, materials, anchor = 'center' }) {
    this.group = new THREE.Group();
    this.group.name = `plaque:${title}`;
    this.width = width;
    this.anchor = anchor;

    const textWidth = width - PAD * 2;
    this._titleText = createText({
      text: title,
      size: TYPE_SCALE.label,
      color: INK.darkTitle,
      letterSpacing: TITLE_SPACING,
      lineHeight: LINE_HEIGHT,
      maxWidth: textWidth,
      anchorX: 'left',
      anchorY: 'top',
    });

    this._bodyText = createText({
      text: body,
      size: TYPE_SCALE.body,
      color: INK.darkBody,
      lineHeight: LINE_HEIGHT,
      maxWidth: textWidth,
      anchorX: 'left',
      anchorY: 'top',
    });

    this._plateGeo = roundedPanel(width, 1, PLATE_DEPTH, KIT.radius.sign, 0.002);
    this._plate = new THREE.Mesh(this._plateGeo, materials.get('porcelain'));
    this._plate.castShadow = true;
    this._plate.receiveShadow = true;

    // Hairline rule between title and body.
    this._ruleGeo = roundedBox(textWidth, 0.004, 0.004, 0.0005);
    this._rule = new THREE.Mesh(this._ruleGeo, materials.get('brass'));

    const left = -width / 2 + PAD;
    this._titleText.position.x = left;
    this._bodyText.position.x = left;
    this._titleText.position.z = PLATE_DEPTH / 2 + 0.002;
    this._bodyText.position.z = PLATE_DEPTH / 2 + 0.002;
    this._rule.position.z = PLATE_DEPTH / 2 + 0.003;
    this.group.add(this._plate, this._titleText, this._bodyText, this._rule);

    const estimate = estimatePlaque({ title, body, width, anchor });
    this._titleRows = estimate.titleRows;
    this._bodyHeight = estimate.bodyHeight;
    this._apply();

    this._onTitle = () => this._measured(this._titleText, (height) => {
      this._titleRows = Math.max(1, Math.round(height / (TYPE_SCALE.label * LINE_HEIGHT)));
    });
    this._onBody = () => this._measured(this._bodyText, (height) => { this._bodyHeight = height; });
    this._titleText.addEventListener('synccomplete', this._onTitle);
    this._bodyText.addEventListener('synccomplete', this._onBody);

    // Sector.dispose sweeps its group calling `dispose()` on every node, parents
    // before children, which is the only teardown a wing's plaque ever gets.
    this.group.dispose = () => this.dispose();
  }

  /** troika's measured block height for `text`, handed to `apply`, then a relayout. */
  _measured(text, apply) {
    if (this._disposed) return;
    const bounds = text.textRenderInfo?.blockBounds;
    if (!bounds) return;
    const height = bounds[3] - bounds[1];
    if (!(height > 0)) return;
    apply(height);
    this._apply();
  }

  _apply() {
    const laid = layoutPlaque({ titleRows: this._titleRows, bodyHeight: this._bodyHeight, anchor: this.anchor });
    this._plate.scale.y = laid.height;
    this._plate.position.y = laid.plateY;
    this._titleText.position.y = laid.titleY;
    this._rule.position.y = laid.ruleY;
    this._bodyText.position.y = laid.bodyY;
    this.height = laid.height;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._titleText.removeEventListener('synccomplete', this._onTitle);
    this._bodyText.removeEventListener('synccomplete', this._onBody);
    disposeText(this._titleText);
    disposeText(this._bodyText);
    releaseGeometry(this._plateGeo);
    releaseGeometry(this._ruleGeo);
  }
}
