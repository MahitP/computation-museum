import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import {
  capHeightPx, nextVisibility, cullDistance, installLegibilityChannel, cullTexts,
  PX_PER_SIZE_AT_1M, HIDE_BELOW_PX, SHOW_ABOVE_PX,
} from '../../src/core/TextLegibility.js';
import { TYPE_SCALE } from '../../src/ui3d/DiegeticText.js';

describe('capHeightPx', () => {
  it('reproduces the museum s measured authoring numbers', () => {
    // The same constant that sized the masthead: 0.5 at 15.1 m measured 22.3 px.
    expect(capHeightPx({ size: 0.5, distance: 15.11 })).toBeCloseTo(22.3, 1);
    // And the atrium lintel: 0.3 at 14.84 m measured 13.6 px.
    expect(capHeightPx({ size: 0.3, distance: 14.84 })).toBeCloseTo(13.6, 1);
  });

  it('halves when the distance doubles', () => {
    expect(capHeightPx({ size: 0.1, distance: 10 }))
      .toBeCloseTo(capHeightPx({ size: 0.1, distance: 5 }) / 2, 9);
  });

  it('returns zero rather than Infinity or NaN for degenerate input', () => {
    for (const args of [
      { size: 0.1, distance: 0 }, { size: 0.1, distance: -3 },
      { size: NaN, distance: 5 }, { size: 0.1, distance: NaN },
      { size: undefined, distance: 5 },
    ]) {
      expect(capHeightPx(args), JSON.stringify(args)).toBe(0);
    }
  });
});

describe('nextVisibility hysteresis', () => {
  const at = (size, distance, visible) => nextVisibility({ visible, size, distance });

  it('hides text once it falls under the smudge threshold', () => {
    const d = cullDistance(TYPE_SCALE.caption) + 1;
    expect(at(TYPE_SCALE.caption, d, true)).toBe(false);
  });

  it('keeps large text visible right across the museum', () => {
    // The masthead and the wing lintels must never be culled — they are the things a
    // visitor reads from across a room.
    expect(at(0.5, 30, true)).toBe(true);
    expect(at(0.34, 25, true)).toBe(true);
    expect(at(0.3, 20, false)).toBe(true);
  });

  it('does not flicker in the band, which is the whole reason state goes in', () => {
    // A single threshold makes text blink on and off while a visitor stands still and
    // the walk cycle breathes. Inside the band the answer is "whatever it already
    // was", so crossing back requires real movement.
    const size = TYPE_SCALE.caption;
    const bandDistance = (PX_PER_SIZE_AT_1M * size) / ((HIDE_BELOW_PX + SHOW_ABOVE_PX) / 2);
    expect(at(size, bandDistance, true)).toBe(true);
    expect(at(size, bandDistance, false)).toBe(false);
  });

  it('needs a real approach to come back once hidden', () => {
    const size = TYPE_SCALE.caption;
    const hideAt = cullDistance(size, HIDE_BELOW_PX);
    const showAt = cullDistance(size, SHOW_ABOVE_PX);
    expect(showAt).toBeLessThan(hideAt);
    // Hidden at the hide distance, and still hidden until it gets to the show distance.
    expect(at(size, hideAt + 0.01, true)).toBe(false);
    expect(at(size, (hideAt + showAt) / 2, false)).toBe(false);
    expect(at(size, showAt - 0.01, false)).toBe(true);
  });

  it('shows everything at arm s length', () => {
    for (const size of Object.values(TYPE_SCALE)) {
      expect(nextVisibility({ visible: false, size, distance: 1 }), String(size)).toBe(true);
    }
  });

  it('hides everything at absurd distance, whatever its size', () => {
    for (const size of [...Object.values(TYPE_SCALE), 0.3, 0.5]) {
      expect(nextVisibility({ visible: true, size, distance: 500 }), String(size)).toBe(false);
    }
  });
});

describe('cullDistance', () => {
  it('is the distance at which a size reaches the threshold', () => {
    const d = cullDistance(0.055, HIDE_BELOW_PX);
    expect(capHeightPx({ size: 0.055, distance: d })).toBeCloseTo(HIDE_BELOW_PX, 9);
  });

  it('gives caption text roughly nine metres and a heading far more', () => {
    // Sanity on the actual scales in use, so a bad constant shows up as a silly number.
    expect(cullDistance(TYPE_SCALE.caption)).toBeGreaterThan(7);
    expect(cullDistance(TYPE_SCALE.caption)).toBeLessThan(12);
    expect(cullDistance(0.5)).toBeGreaterThan(60);
  });

  it('returns zero for nonsense instead of Infinity', () => {
    expect(cullDistance(0)).toBe(0);
    expect(cullDistance(-1)).toBe(0);
    expect(cullDistance(0.1, 0)).toBe(0);
  });
});

/**
 * The culler's own channel. Plain objects stand in for troika texts here (createText
 * itself needs troika's worker, which Node does not have), carrying exactly what the
 * culler and three's renderer look at: `visible`, `layers.mask`, `fontSize` and the
 * world position in `matrixWorld`. The camera sits at the origin and texts along +z.
 *
 * Distances for body text (0.075): hidden beyond 12.6 m (4 px), shown again inside
 * 9.2 m (5.5 px). 2.4 m is a docked visitor; 30 m is across the building.
 */
describe('legibility channel', () => {
  const CAM = { x: 0, y: 0, z: 0 };
  const textAt = (z, { size = TYPE_SCALE.body, visible = true, mask = 1 } = {}) => {
    const elements = new Array(16).fill(0);
    elements[14] = z;
    return installLegibilityChannel({
      visible, fontSize: size, layers: { mask }, userData: {}, matrixWorld: { elements },
    });
  };
  const moveTo = (t, z) => { t.matrixWorld.elements[14] = z; };
  /** What three's renderer requires before it draws an object for a layer-0 camera. */
  const drawn = (t) => t.visible !== false && (t.layers.mask & 1) !== 0;
  const cullTimes = (texts, n = 3) => { for (let i = 0; i < n; i += 1) cullTexts(texts, CAM); };

  it('never re-shows a text its presenter hid, however close the camera is', () => {
    // The parser terminal's error caret, hidden while there is no error. The old culler
    // re-showed it within three steps anywhere inside 9.2 m.
    const caret = textAt(2.4, { visible: false });
    cullTimes([caret], 10);
    expect(caret.visible).toBe(false);
    expect(drawn(caret)).toBe(false);
  });

  it('draws it as soon as the presenter shows it, close up', () => {
    const caret = textAt(2.4, { visible: false });
    cullTimes([caret]);
    caret.visible = true;
    expect(drawn(caret)).toBe(true);
  });

  it('stops drawing a text that is too small to read, without touching its visible', () => {
    const label = textAt(30);
    cullTexts([label], CAM);
    expect(label.visible).toBe(true);
    expect(label.userData.legibility.shown).toBe(true);
    expect(label.userData.legibility.legible).toBe(false);
    expect(label.layers.mask).toBe(0);
    expect(drawn(label)).toBe(false);
  });

  it('draws it again once the camera comes back', () => {
    const label = textAt(30);
    cullTexts([label], CAM);
    moveTo(label, 2.4);
    cullTexts([label], CAM);
    expect(label.layers.mask).toBe(1);
    expect(drawn(label)).toBe(true);
  });

  it('runs the 4 / 5.5 px band on the legibility channel, not on visible', () => {
    const band = 11; // between 9.2 m and 12.6 m for body text
    expect(capHeightPx({ size: TYPE_SCALE.body, distance: band })).toBeGreaterThan(HIDE_BELOW_PX);
    expect(capHeightPx({ size: TYPE_SCALE.body, distance: band })).toBeLessThan(SHOW_ABOVE_PX);

    // Hidden by its presenter but legible: inside the band it stays legible. Read off
    // `visible`, this would have counted as culled and stayed so.
    const hidden = textAt(band, { visible: false });
    cullTexts([hidden], CAM);
    expect(hidden.userData.legibility.legible).toBe(true);

    // Culled, then walked back into the band: still culled until 9.2 m, whatever the
    // presenter does with `visible` meanwhile.
    const culled = textAt(30);
    cullTexts([culled], CAM);
    moveTo(culled, band);
    culled.visible = false;
    culled.visible = true;
    cullTexts([culled], CAM);
    expect(culled.userData.legibility.legible).toBe(false);
    moveTo(culled, 9);
    cullTexts([culled], CAM);
    expect(culled.userData.legibility.legible).toBe(true);
  });

  it('lets a presenter that reads before it writes hide a text that is currently culled', () => {
    // BoardPanel and CardTable do `if (t.visible !== show) t.visible = show`. Had the
    // culler's state been folded into `visible`, a hide issued while the text was culled
    // would read false, skip the write, and the number would reappear on approach.
    const squareNumber = textAt(30, { size: TYPE_SCALE.caption * 0.8 });
    cullTexts([squareNumber], CAM);
    const show = false;
    if (squareNumber.visible !== show) squareNumber.visible = show;
    moveTo(squareNumber, 2.4);
    cullTimes([squareNumber]);
    expect(squareNumber.visible).toBe(false);
    expect(drawn(squareNumber)).toBe(false);
  });

  it('puts back whatever layer mask the text had, rather than assuming layer 0', () => {
    const t = textAt(30, { mask: 0b101 });
    cullTexts([t], CAM);
    expect(t.layers.mask).toBe(0);
    moveTo(t, 2.4);
    cullTexts([t], CAM);
    expect(t.layers.mask).toBe(0b101);
  });

  it('leaves alone a text that has no channel', () => {
    const elements = new Array(16).fill(0);
    elements[14] = 30;
    const bare = { visible: true, fontSize: TYPE_SCALE.body, layers: { mask: 1 }, userData: {}, matrixWorld: { elements } };
    cullTexts([bare], CAM);
    expect(bare).toMatchObject({ visible: true, layers: { mask: 1 } });
  });

  it('installs once, and keeps the channel out of anything that copies userData through JSON', () => {
    const t = textAt(2.4);
    const channel = t.userData.legibility;
    installLegibilityChannel(t);
    expect(t.userData.legibility).toBe(channel);
    expect(JSON.parse(JSON.stringify(t.userData))).toEqual({});
  });

  it('reads the camera position as given and measures in 3D', () => {
    const t = textAt(0);
    t.matrixWorld.elements[12] = 18;
    t.matrixWorld.elements[13] = 24; // 30 m away along a 3-4-5 diagonal
    cullTexts([t], CAM);
    expect(t.userData.legibility.legible).toBe(false);
    cullTexts([t], { x: 18, y: 22, z: 0 }); // 2 m away now
    expect(t.userData.legibility.legible).toBe(true);
  });
});

describe('legibility channel on a real troika Text', () => {
  // Constructed but never synced: sync needs troika's worker, the class itself does not.
  // This is what three's renderer actually asks of an object before drawing it.
  const camera = new THREE.PerspectiveCamera();
  const realText = (z) => {
    const t = installLegibilityChannel(new Text());
    t.fontSize = TYPE_SCALE.body;
    t.position.set(0, 0, z);
    t.updateMatrixWorld(true);
    return t;
  };
  const renderedBy = (obj, cam) => obj.visible && obj.layers.test(cam.layers);

  it('is culled from the camera by layers, while visible stays as the presenter set it', () => {
    const t = realText(30);
    cullTexts([t], camera.position);
    expect(t.visible).toBe(true);
    expect(t.layers.test(camera.layers)).toBe(false);
    expect(renderedBy(t, camera)).toBe(false);

    t.position.set(0, 0, 2.4);
    t.updateMatrixWorld(true);
    cullTexts([t], camera.position);
    expect(renderedBy(t, camera)).toBe(true);
  });

  it('leaves visible a plain data property, as three and troika expect it', () => {
    const t = realText(2.4);
    expect(Object.getOwnPropertyDescriptor(t, 'visible')).toMatchObject({ value: true, writable: true });
  });

  it('gives a clone no copy of the channel', () => {
    const clone = realText(2.4).clone();
    expect(clone.userData.legibility).toBeUndefined();
  });
});
