import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { framedPanel, disposeParts } from '../../graphics2d/presenter/ConsoleCasework.js';

const LANE_HEIGHT = 0.045;
const LABEL_GUTTER = 0.42;
// The backing is a 0.05-deep box, so its front face is at z = 0.025. Everything
// drawn on it has to sit in front of that plane: at z = 0 the lane tracks and
// their labels were geometrically inside the panel and simply did not appear.
const FACE_Z = 0.032;

/**
 * Two lanes of time, which is the exhibit's actual argument.
 *
 * The source project uses "a dedicated background thread for multithreaded audio
 * playback." The reason is not speed — a sequencer does almost no work per note.
 * It is that timing must not depend on rendering. So the audio lane runs ahead,
 * committing notes before they are due, and the UI lane runs at wall-clock and
 * is allowed to be late.
 *
 * The bright span on the audio lane is what has already been scheduled. The gap
 * between the UI marker and the leading edge of that span is the lookahead
 * window, and a visitor who stalls the renderer watches the gap grow while the
 * span keeps advancing at the same rate. That is the whole lesson, drawn.
 */
export class ThreadLanes {
  constructor({ width = 2.3, height = 0.7, materials = null, title = 'Threads' } = {}) {
    this.width = width;
    this.height = height;
    this.laneWidth = width - LABEL_GUTTER;
    this.group = new THREE.Group();
    this.group.name = 'threadLanes';

    // A backing, so the lanes read as an instrument rather than as marks
    // floating on the wall — and so they pair visually with the readout board
    // sitting alongside them at the same size.
    // With the library, a black-steel framed graphite board, the consoles'
    // display construction (ConsoleCasework.framedPanel); its face is under FACE_Z.
    this._ownMaterial = materials ? null : new THREE.MeshStandardMaterial({
      color: PALETTE.darkTrim, roughness: 0.5, metalness: 0.4,
    });
    this._backingGeo = materials ? null : new THREE.BoxGeometry(width, height, 0.05);
    const backing = materials
      ? framedPanel(materials, { width, height, depth: 0.05 })
      : new THREE.Mesh(this._backingGeo, this._ownMaterial);
    backing.castShadow = true;
    backing.receiveShadow = true;
    this.group.add(backing);
    this._backing = backing;

    this._titleText = createText({
      text: title,
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      lineHeight: 1.15,
      anchorX: 'center',
      anchorY: 'top',
    });
    this._titleText.position.set(0, height / 2 - 0.06, FACE_Z);
    this.group.add(this._titleText);

    this._trackGeo = new THREE.BoxGeometry(this.laneWidth, LANE_HEIGHT, 0.02);
    // Darker than the darkTrim backing rather than lighter, so each lane reads as
    // a channel cut into the panel. At 0x23272d it was within a few values of the
    // backing and vanished into it.
    this._trackMat = new THREE.MeshStandardMaterial({ color: 0x0d1013, roughness: 0.7 });
    this._markerGeo = new THREE.BoxGeometry(0.016, LANE_HEIGHT + 0.03, 0.03);
    this._spanGeo = new THREE.BoxGeometry(1, LANE_HEIGHT * 0.7, 0.026);

    this._laneX = LABEL_GUTTER / 2;
    this._texts = [];
    this._lanes = {};

    // Lanes sit below the title, in the lower half of the panel.
    this._lanes.audio = this._buildLane({
      y: -0.06, label: 'AUDIO', markerColor: PALETTE.coolRamp[2], withSpan: true,
    });
    this._lanes.ui = this._buildLane({
      y: -0.19, label: 'UI', markerColor: PALETTE.aluminum, withSpan: false,
    });

    // One line of standing explanation, because the gap between the two lanes is
    // the exhibit's point and a visitor should not have to infer what it means.
    this._captionText = createText({
      font: FONT.mono,
      text: 'AUDIO COMMITS AHEAD OF NOW',
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      letterSpacing: 0.01,
      lineHeight: 1.15,
      anchorX: 'center',
      anchorY: 'middle',
      maxWidth: width - 0.12,
    });
    this._captionText.position.set(0, 0.10, FACE_Z);
    this.group.add(this._captionText);
    this._texts.push(this._captionText);
  }

  _buildLane({ y, label, markerColor, withSpan }) {
    const lane = new THREE.Group();
    lane.position.set(this._laneX, y, FACE_Z);

    const track = new THREE.Mesh(this._trackGeo, this._trackMat);
    lane.add(track);

    let span = null;
    if (withSpan) {
      const spanMat = new THREE.MeshStandardMaterial({
        color: PALETTE.coolRamp[0], roughness: 0.4,
        emissive: new THREE.Color(PALETTE.coolRamp[0]), emissiveIntensity: 0.9,
      });
      span = new THREE.Mesh(this._spanGeo, spanMat);
      span.position.z = 0.012;
      lane.add(span);
      this._spanMat = spanMat;
    }

    const markerMat = new THREE.MeshStandardMaterial({
      color: markerColor, roughness: 0.3, metalness: 0.5,
      emissive: new THREE.Color(markerColor), emissiveIntensity: 1.1,
    });
    const marker = new THREE.Mesh(this._markerGeo, markerMat);
    marker.position.z = 0.022;
    lane.add(marker);

    const text = createText({
      font: FONT.mono,
      text: label,
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      letterSpacing: 0.02,
      anchorX: 'right',
      anchorY: 'middle',
    });
    text.position.set(-this.laneWidth / 2 - 0.03, 0, 0.02);
    lane.add(text);
    this._texts.push(text);

    this.group.add(lane);
    return { group: lane, marker, span, markerMat };
  }

  _xAt(fraction) {
    return (Math.min(1, Math.max(0, fraction)) - 0.5) * this.laneWidth;
  }

  /**
   * Positions as fractions of one pass of the grid, from the Transport's step
   * position (`uiPhase`, `audioPhase`, `committedSpan`), not from seconds. The lanes
   * used to wrap seconds by the loop length, `(t % loop) / loop`, which a tempo change
   * alters: every marker jumped when the tempo did, though nothing had moved.
   *
   * @param uiPhase    where the UI lane is, in [0, 1)
   * @param audioPhase where the audio lane is, in [0, 1)
   * @param span       how far past the audio lane it has committed, as a fraction
   */
  update({ uiPhase, audioPhase, span }) {
    this._lanes.ui.marker.position.x = this._xAt(uiPhase);
    this._lanes.audio.marker.position.x = this._xAt(audioPhase);

    // The committed span runs from now to the commit horizon. It is drawn
    // unwrapped, clamped at the right edge, rather than split across the loop seam:
    // a two-piece bar would read as two windows when there is only ever one.
    const from = audioPhase;
    const to = Math.min(1, from + span);
    const bar = this._lanes.audio.span;
    const w = Math.max(0.002, (to - from) * this.laneWidth);
    bar.scale.x = w;
    bar.position.x = this._xAt(from) + w / 2;
  }

  /** Dims the UI marker while the renderer is deliberately stalled. */
  setUiStalled(stalled) {
    this._lanes.ui.markerMat.emissiveIntensity = stalled ? 0.15 : 1.1;
    this._lanes.ui.markerMat.color.setHex(stalled ? 0x6a4a20 : PALETTE.aluminum);
  }

  dispose() {
    for (const t of this._texts) disposeText(t);
    disposeText(this._titleText);
    this._backingGeo?.dispose();
    if (!this._backingGeo) disposeParts(this._backing);
    this._ownMaterial?.dispose();
    this._trackGeo.dispose();
    this._trackMat.dispose();
    this._markerGeo.dispose();
    this._spanGeo.dispose();
    this._spanMat?.dispose();
    for (const lane of Object.values(this._lanes)) lane.markerMat.dispose();
  }
}
