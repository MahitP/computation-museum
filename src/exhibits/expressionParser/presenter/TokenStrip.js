import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { roundedBox, tube, releaseGeometry } from '../../../world/build/Kit.js';
import { TOKEN_TILE, layoutTokenStrip } from './ExpressionLayout.js';

const TOKEN_INTERVAL = 0.22; // seconds between tokens materialising
const RISE_DURATION = 0.26;
const RISE_DROP = 0.12; // how far below its slot a tile starts its rise, m at scale 1

const lexemeOf = (token) => token.lexeme || token.type;

/**
 * Tokens materialising along the lexer rail as the lexer's trace replays.
 * Purely algorithm state — cool ramp only, never amber. Positions are known
 * up front (the token count is fixed once the lexer has run), so tiles
 * appear directly at their final slot rather than shuffling as siblings
 * arrive.
 */
export class TokenStrip {
  constructor({ materials } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'tokenStrip';

    this._tiles = [];
    this._tokens = [];
    this._cursor = 0;
    this._timer = 0;
    this._layout = layoutTokenStrip([], { labelSize: TYPE_SCALE.label });

    // The rail: a round brushed-steel bar the tiles ride along, laid along x.
    this._rail = new THREE.Mesh(tube(0.006, 0.01, 16), materials.get('brushedSteel'));
    this._rail.rotation.z = -Math.PI / 2;
    this._rail.visible = false;
    this.group.add(this._rail);
  }

  reset() {
    for (const tile of this._tiles) this._disposeTile(tile);
    this._tiles = [];
    this._tokens = [];
    this._cursor = 0;
    this._timer = 0;
    this._rail.visible = false;
  }

  /**
   * Loads a lexer trace. Token count is fixed, so final slots are known
   * immediately, and so is the fit: every slot comes from layoutTokenStrip,
   * which widens a tile for a long numeral and scales the whole rail down
   * when it would leave the docked frame (see ExpressionLayout.js).
   */
  loadTrace(trace) {
    this.reset();
    this._tokens = trace.filter((e) => e.type === 'token').map((e) => e.token);
    this._layout = layoutTokenStrip(this._tokens.map(lexemeOf), { labelSize: TYPE_SCALE.label });
    if (this._tokens.length === 0) return;

    releaseGeometry(this._rail.geometry);
    this._rail.geometry = tube(0.006, this._layout.extent, 16);
    this._rail.position.x = -this._layout.extent / 2;
    this._rail.visible = true;
  }

  /** The fitted rail: `{ scale, extent, tiles: [{x, width}] }`. */
  get layout() { return this._layout; }

  get done() { return this._tokens.length === 0 || this._cursor >= this._tokens.length; }

  /** Instantly reveal every remaining token — the presenter's fast-forward. */
  skip() {
    while (this._cursor < this._tokens.length) this._revealNext();
  }

  tick(dt) {
    if (!this.done) {
      this._timer += dt;
      while (this._timer >= TOKEN_INTERVAL && this._cursor < this._tokens.length) {
        this._timer -= TOKEN_INTERVAL;
        this._revealNext();
      }
    }
    for (const tile of this._tiles) {
      if (tile.riseElapsed >= RISE_DURATION) continue;
      tile.riseElapsed = Math.min(RISE_DURATION, tile.riseElapsed + dt);
      const t = tile.riseElapsed / RISE_DURATION;
      const eased = 1 - (1 - t) * (1 - t);
      tile.group.position.y = (1 - eased) * -RISE_DROP * this._layout.scale;
      tile.backing.material.opacity = eased;
    }
  }

  _revealNext() {
    const index = this._cursor;
    const token = this._tokens[index];
    const tile = this._buildTile(token, index);
    this._tiles.push(tile);
    this.group.add(tile.group);
    this._cursor += 1;
  }

  _buildTile(token, index) {
    const { scale, tiles } = this._layout;
    const slot = tiles[index];
    const group = new THREE.Group();
    group.name = `token:${token.type}`;
    group.position.x = slot.x;
    group.position.y = -RISE_DROP * scale;

    const backingMaterial = new THREE.MeshStandardMaterial({
      color: PALETTE.darkTrim, roughness: 0.55, metalness: 0.3, transparent: true, opacity: 0,
    });
    // A tile with eased 4 mm edges (kit geometry, shared by every tile of a width).
    const backing = new THREE.Mesh(
      roundedBox(slot.width, TOKEN_TILE.height * scale, 0.02, 0.004),
      backingMaterial,
    );
    backing.castShadow = true;
    group.add(backing);

    // Label size scales with the rail, and the tile was widened to hold the
    // lexeme at label size, so it always fits: '3.14159' is 0.44 m of glyphs,
    // which used to run 8 cm past a 0.36 m tile into its neighbour.
    const lexeme = createText({
      text: lexemeOf(token),
      font: FONT.mono,
      size: TYPE_SCALE.label * scale,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.3,
      anchorX: 'center',
      anchorY: 'middle',
    });
    lexeme.position.set(0, 0.065 * scale, 0.014);
    group.add(lexeme);

    // Body, not caption: this exhibit's dock distance (see
    // ExpressionParserExhibit.js) puts even the token rail's height a touch
    // below caption's readable floor. Body clears it — see the presenter
    // report for the measured cap heights.
    const typeLabel = createText({
      text: token.type,
      font: FONT.mono,
      size: TYPE_SCALE.body * scale,
      color: PALETTE.coolRamp[0],
      emissive: true,
      emissiveIntensity: 1.0,
      letterSpacing: 0.02,
      anchorX: 'center',
      anchorY: 'middle',
    });
    typeLabel.position.set(0, -0.105 * scale, 0.014);
    group.add(typeLabel);

    return {
      group, backing, texts: [lexeme, typeLabel], riseElapsed: 0,
    };
  }

  _disposeTile(tile) {
    for (const t of tile.texts) disposeText(t);
    releaseGeometry(tile.backing.geometry);
    tile.backing.material.dispose();
    // disposeText already detaches each text mesh from its parent, but the
    // backing box is a plain Mesh — disposing its geometry/material frees
    // GPU resources without detaching the object itself, leaving an empty,
    // un-renderable box parented under `this.group` forever.
    tile.group.parent?.remove(tile.group);
  }

  dispose() {
    this.reset();
    releaseGeometry(this._rail.geometry);
  }
}
