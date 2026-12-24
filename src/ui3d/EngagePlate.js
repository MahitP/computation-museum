import * as THREE from 'three';
import { createText, disposeText, TYPE_SCALE } from './DiegeticText.js';
import { PALETTE } from '../world/build/Materials.js';
import { onTouch } from '../core/ShellGate.js';

/** A touch screen has no E to press: its button is on the glass (ui/TouchControls.js). */
const worded = (label) => (onTouch() ? label.replace(/\s*\[[^\]]*\]$/, '') : label);

/**
 * The plate's emissive intensity when fully lit, before the breathe (which only
 * ever lowers it, to 0.7 of this at the bottom of the cycle).
 *
 * Deliberately under the bloom threshold, unlike the reveal strips. The plate
 * carries a label, and bloom spreading over the dark lettering would take its
 * contrast to about 2:1. Amber's linear luminance is 0.483, so the plate's own
 * glow peaks at 0.48, leaving over half the 1.05 threshold for the light it
 * catches from a bright gallery and the exhibit's own spot.
 */
export const ENGAGE_PEAK_EMISSIVE = 1;

/** The plate's depth: how far its box stands out from the face it is mounted on. */
export const PLATE_DEPTH = 0.012;

/**
 * The amber affordance on an exhibit pedestal. Dark and inert until the visitor
 * is in range, then it illuminates. Amber is reserved for exactly this kind of
 * signal, so its appearance always means "this responds to you".
 */
export class EngagePlate {
  // Square brackets, not the mathematical angle-bracket glyph (⟨ ⟩): neither
  // Inter nor JetBrains Mono's local subset contains U+27E8/U+27E9, so using
  // it made troika fall back to `unicode-font-resolver`, fetching glyph data
  // from cdn.jsdelivr.net — caught by the e2e self-containment test, not by
  // the DiegeticText source-scan guard, which only checks *how* Text is
  // constructed, not which codepoints it's asked to render.
  /**
   * @param motion the museum's reduced-motion setting (`{ reduced }`), read on every
   *   tick so a change in the OS setting takes effect without a rebuild. Optional: the
   *   exhibit base class hands its own over when a presenter assigns `this.plate`
   *   (see Exhibit.js), so no presenter has to remember to pass it.
   */
  constructor({ label = 'ENGAGE  [E]', width = 0.5, motion = null } = {}) {
    this._motion = motion;
    this.group = new THREE.Group();
    this.group.name = 'engagePlate';

    this._material = new THREE.MeshStandardMaterial({
      color: PALETTE.amber,
      emissive: PALETTE.amber,
      emissiveIntensity: 0,
      roughness: 0.45,
      metalness: 0.25,
    });

    this._geometry = new THREE.BoxGeometry(width, 0.1, PLATE_DEPTH);
    const plate = new THREE.Mesh(this._geometry, this._material);
    this.group.add(plate);

    this._label = worded(label);
    this._text = createText({
      text: this._label,
      size: TYPE_SCALE.caption,
      color: 0x14161a,
      letterSpacing: 0.14,
      anchorX: 'center',
      anchorY: 'middle',
    });
    // Only Inter Regular ships; an outline in the ink's own colour gives the label
    // the weight a printed button needs without a second font file.
    this._text.outlineWidth = '4%';
    this._text.outlineColor = 0x14161a;
    this._text.position.set(0, 0, 0.009);
    this.group.add(this._text);

    this._active = false;
    this._intensity = 0;
  }

  setActive(active) { this._active = active; }

  /** The reduced-motion setting the breathe obeys when `tick` is not told. */
  setMotion(motion) { this._motion = motion ?? null; }

  get active() { return this._active; }

  /** The words on the plate right now. */
  get label() { return this._label; }

  /**
   * Changes the words on the plate: the approach prompt (`'PLAY  [E]'`) while the
   * visitor walks up, the docked hint (`'PLAY  [WASD]'`) once they are operating it.
   * Six plates used to show the docked key on approach, so `[E]`, the one key that
   * works from the floor, never appeared on them.
   *
   * Re-typesetting is a worker round-trip in troika, so an unchanged or empty label is
   * ignored rather than re-synced. Same rule as every other label: square brackets
   * and ASCII only (see the constructor's comment).
   */
  setLabel(words) {
    const text = words && worded(words);
    if (!text || text === this._label) return;
    this._label = text;
    this._text.text = text;
    this._text.sync();
  }

  /**
   * Eased glow, plus a slow breathe once active, so it reads as live.
   *
   * @param reduced when true the plate still brightens on approach but stops
   *   breathing. The pulse is decoration that runs forever without being asked
   *   for, which is exactly what a reduced-motion visitor is asking to be rid of;
   *   the brightness change is information and stays.
   *
   *   Left out, it is the plate's own motion setting. It used to default to false,
   *   and six presenters (Maze, 2048, Connect 4, Spell Checker, Structure Race, Paint
   *   Studio) called `tick(dt, elapsed)` without it, so their plates breathed for
   *   visitors who had asked for no motion (audit-6). An argument a call site can
   *   forget is now one it does not need.
   */
  tick(dt, elapsed = 0, reduced = this._motion?.reduced === true) {
    const target = this._active ? 1 : 0;
    this._intensity += (target - this._intensity) * Math.min(1, dt * 8);
    const breathe = this._active && !reduced ? 0.85 + Math.sin(elapsed * 2.2) * 0.15 : 1;
    this._material.emissiveIntensity = this._intensity * ENGAGE_PEAK_EMISSIVE * breathe;
  }

  /**
   * Everything the plate made, on its own account. `disposeText` rather than the bare
   * `dispose()` this used to call, so the text also leaves the distance culler's live
   * set instead of being held there and measured after it is gone; and the box
   * geometry, which only a sector's teardown sweep used to reach, so a plate disposed
   * any other way leaked it. Disposing twice (the plate, then the sweep) is harmless.
   */
  dispose() {
    this._material.dispose();
    this._geometry.dispose();
    disposeText(this._text);
  }
}
