import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { V_FOV_DEG } from '../../src/core/DockFraming.js';
import { BLOOM_SAFE_LUMINANCE, luminance } from '../../src/core/DisplayTransform.js';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { readoutHeightFor, layoutReadout } from '../../src/ui3d/ReadoutBoard.js';
import { TYPE_SCALE } from '../../src/ui3d/DiegeticText.js';

/**
 * Paint Studio, the Graphics2D Laboratory, the Layout Solver and the Gesture Machine,
 * built for real (presenters, cores, the Exhibit base with its briefing and
 * reflection, real Rapier), and measured against audit-6 and audit-7. troika's `sync`
 * is stubbed because it would fetch the font in a worker, so text extents come from
 * JetBrains Mono's metrics (see capTop below), the same arithmetic the presenters use.
 */

let PaintStudioExhibit;
let Graphics2DExhibit;
let LayoutSolverExhibit;
let GestureMachineExhibit;
let allDiegeticTexts;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ PaintStudioExhibit } = await import('../../src/exhibits/paintStudio/presenter/PaintStudioExhibit.js'));
  ({ Graphics2DExhibit } = await import('../../src/exhibits/graphics2d/presenter/Graphics2DExhibit.js'));
  ({ LayoutSolverExhibit } = await import('../../src/exhibits/layoutSolver/presenter/LayoutSolverExhibit.js'));
  ({ GestureMachineExhibit } = await import('../../src/exhibits/gestureMachine/presenter/GestureMachineExhibit.js'));
  ({ allDiegeticTexts } = await import('../../src/ui3d/DiegeticText.js'));
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

/** Where Graphics.js and ArtificialIntelligence.js stand them, near enough: two face north (facing -1). */
const MAKERS = {
  paint: () => new PaintStudioExhibit({ position: { x: 41, y: 0, z: -24.15 } }),
  lab: () => new Graphics2DExhibit({ position: { x: 38, y: 0, z: -6.9 }, facing: -1 }),
  solver: () => new LayoutSolverExhibit({ position: { x: 44, y: 0, z: -6.9 }, facing: -1 }),
  gesture: () => new GestureMachineExhibit({ position: { x: 58, y: 0, z: -24.65 } }),
};

async function built(name, { reduced = false } = {}) {
  const exhibit = MAKERS[name]();
  await exhibit.build({ materials: new MaterialLibrary(null), physics, motion: { reduced } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

const worldBox = (object) => {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
};
const keys = (...text) => ({ text, backspaces: 0, submitPressed: false });

/**
 * A text's capitals' top above its anchor, for one line in JetBrains Mono (ascender
 * 1.02 em, descender 0.30, cap height 0.73): the line box is lineHeight x size, its
 * half-leading plus the descender puts the baseline up from the box's bottom.
 */
function capTop(text) {
  const size = text.fontSize;
  const lineHeight = typeof text.lineHeight === 'number' ? text.lineHeight : 1.45;
  const baselineFromBottom = ((lineHeight - 1.32) / 2 + 0.30) * size;
  if (text.anchorY === 'bottom') return baselineFromBottom + 0.73 * size;
  throw new Error(`capTop: anchorY ${text.anchorY} not modelled`);
}

/** The docked camera, the way CameraRig frames a dock: at dockPosition, looking at dockLookAt. */
function dockFrustum(exhibit, aspect) {
  const camera = new THREE.PerspectiveCamera(V_FOV_DEG, aspect, 0.1, 400);
  const d = exhibit.dockPosition;
  const l = exhibit.dockLookAt;
  camera.position.set(d.x, d.y, d.z);
  camera.lookAt(l.x, l.y, l.z);
  camera.updateMatrixWorld(true);
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
}

/** The world point at (x, y) in `object`'s parent frame, at the object's own z. */
function worldPoint(object, x, y) {
  const p = new THREE.Vector3(x, y, object.position.z);
  return p.applyMatrix4(object.parent.matrixWorld);
}

/** The title text each presenter keeps, and its approximate half-width (mono advance 0.6 em plus letter spacing). */
function titleOf(exhibit) {
  const t = exhibit._titleText ?? exhibit.canvas?._titleText;
  const halfWidth = (t.text.length * (0.6 + (t.letterSpacing ?? 0)) * t.fontSize) / 2;
  return { t, halfWidth };
}

describe('Graphics wing and Gesture Machine — footprints (spec A10)', () => {
  for (const name of Object.keys(MAKERS)) {
    it(`${name}: tags its plinth as the apparatus and keeps the operate and dock points clear`, async () => {
      const e = await built(name);
      const apparatus = e.footprints().filter((f) => !f.prop);
      expect(apparatus.map((f) => f.name)).toEqual([`${e.id}:plinth`]);
      expect(apparatus[0].size.y).toBeCloseTo(0.95, 6);
      expect(apparatus[0].position.y).toBeCloseTo(0.475, 6);
      expect(e.footprintClearance()).toEqual([]);
      e.registerColliders();
      expect(e._colliders.length).toBe(e.footprints().length);
    });

    it(`${name}: is still the candidate where Escape leaves the visitor`, async () => {
      const e = await built(name);
      expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
    });

    it(`${name}: seats its engage plate in the plinth front, not on nothing`, async () => {
      const e = await built(name);
      const plinth = e.group.getObjectByName('plinth');
      // A kit plinth's front is its body's (the deck overhangs it); a plain one is the box.
      const body = worldBox(plinth.getObjectByName('plinthBody') ?? plinth);
      const plate = worldBox(e.plate.group.children[0]);
      const seat = e.group.getObjectByName('engageStrip');
      // The front face is max z facing +z, min z facing -z.
      const sign = e.facing === -1 ? -1 : 1;
      const front = (box) => (sign > 0 ? box.max.z : -box.min.z);
      const back = (box) => (sign > 0 ? box.min.z : -box.max.z);
      if (seat) {
        // In its brass strip: the face 1 mm behind the bezel's, the back into the body.
        expect(front(plate)).toBeCloseTo(front(worldBox(seat)) - 0.001, 6);
        expect(back(plate)).toBeLessThan(front(body));
      } else {
        expect(back(plate)).toBeCloseTo(front(body) - 0.001, 6);
      }
    });

    it(`${name}: frames its own console, not the 3.9 m default`, async () => {
      const e = await built(name);
      const plinth = e.group.getObjectByName('plinth');
      const box = new THREE.Box3().setFromObject(plinth);
      const size = box.getSize(new THREE.Vector3());
      // Turned or not, the console's width is its longer plan side.
      expect(e.frameWidth).toBeCloseTo(Math.max(size.x, size.z) + 0.2, 5); // float32 bounds
    });
  }
});

describe('Paint Studio — audit-6 and the engage prompt (spec C4)', () => {
  it('approaches on E and, docked, names the key that drops a sample', async () => {
    const e = await built('paint');
    expect(e.prompt).toBe('PAINT  [E]');
    expect(e.dockedPrompt).toBe('PAINT  [SPACE]');
    expect(e.plate.label).toBe('PAINT  [E]');
    e.onEngage();
    expect(e.plate.label).toBe('PAINT  [SPACE]');
    e.onRelease();
    expect(e.plate.label).toBe('PAINT  [E]');
  });

  it('previews and commits a default-width stroke with no hole, on the canvas and the thumbnail', async () => {
    const e = await built('paint');
    e.onEngage();
    // Cursor starts at (14, 10). Drop a sample, walk 10 right, drop another.
    e.onIntent(keys(' ', ...'dddddddddd', ' '));
    const pathIndex = (x, y) => y * 28 + x;
    const preview = e.canvas._prevPath;
    for (let x = 13; x <= 25; x += 1) expect(preview[pathIndex(x, 10)], `preview x ${x}`).toBe(1);
    e.onIntent({ text: [], backspaces: 0, submitPressed: true });
    const { buffer } = e.core.state;
    for (let x = 13; x <= 25; x += 1) expect(buffer[pathIndex(x, 10)], `canvas x ${x}`).toBe(1);
  });

  it('shows every swatch in the colour its stroke paints', async () => {
    const e = await built('paint');
    const { PIGMENT_SWATCHES } = await import('../../src/exhibits/paintStudio/presenter/PaintConsole.js');
    const painted = new THREE.Color();
    PIGMENT_SWATCHES.forEach((pigment, i) => {
      e.onEngage();
      e.onIntent(keys(String(i + 1), ' '));
      e.onIntent({ text: [], backspaces: 0, submitPressed: true });
      e.canvas._mainMesh.getColorAt(10 * 28 + 14, painted);
      const swatch = e.console._swatchMeshes[i].material.color;
      // To float32, which instance colours are stored in.
      expect(swatch.r).toBeCloseTo(painted.r, 6);
      expect(swatch.g).toBeCloseTo(painted.g, 6);
      expect(swatch.b).toBeCloseTo(painted.b, 6);
    });
    // Mid grey 128 is sRGB, so its linear value is 0.216, not 0.502 (audit-6).
    expect(e.console._swatchMeshes[4].material.color.r).toBeCloseTo(0.21586, 4);
  });

  it('keeps the interpolated path under the bloom threshold', async () => {
    const e = await built('paint');
    e.onEngage();
    e.onIntent(keys(' ', 'd', 'd', ' '));
    const c = new THREE.Color();
    e.canvas._pathMesh.getColorAt(10 * 28 + 15, c);
    expect(luminance([c.r, c.g, c.b])).toBeGreaterThan(0.9);
    expect(luminance([c.r, c.g, c.b])).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
  });

  it('stops the plate breathing for a reduced-motion visitor, and keeps it lit', async () => {
    const sample = async (reduced) => {
      const e = await built('paint', { reduced });
      e.setProximate(true);
      const seen = [];
      for (let i = 0; i < 240; i += 1) {
        e.tick(1 / 60, { docked: false });
        if (i >= 180) seen.push(e.plate._material.emissiveIntensity);
      }
      return { min: Math.min(...seen), max: Math.max(...seen) };
    };
    const still = await sample(true);
    expect(still.max - still.min).toBeLessThan(1e-3);
    expect(still.min).toBeGreaterThan(0.95);
    const breathing = await sample(false);
    expect(breathing.max - breathing.min).toBeGreaterThan(0.05);
  });

  it('disposes its canvas, console and plate, and their texts leave the culler', async () => {
    const e = await built('paint');
    const canvas = vi.spyOn(e.canvas, 'dispose');
    const consoleDispose = vi.spyOn(e.console, 'dispose');
    const plate = vi.spyOn(e.plate, 'dispose');
    const title = e.canvas._titleText;
    const legendTexts = [];
    e.console.legend.group.traverse((o) => { if (o instanceof Text) legendTexts.push(o); });
    expect(allDiegeticTexts().has(title)).toBe(true);
    e.dispose();
    expect(canvas).toHaveBeenCalledTimes(1);
    expect(consoleDispose).toHaveBeenCalledTimes(1);
    expect(plate).toHaveBeenCalledTimes(1);
    expect(allDiegeticTexts().has(title)).toBe(false);
    for (const t of legendTexts) expect(allDiegeticTexts().has(t)).toBe(false);
  });
});

describe('ReadoutBoard status lines stay on their boards (audit-7)', () => {
  for (const name of ['lab', 'solver', 'gesture', 'paint']) {
    it(`${name}: asks for a board that already holds its rows and status line`, async () => {
      const e = await built(name);
      const readout = e.readout ?? e.console.readout;
      const laid = layoutReadout({ rowCount: name === 'paint' ? 2 : 3, height: readout.height });
      expect(laid.height).toBe(readout.height);
      expect(laid.statusY).toBeGreaterThanOrEqual(-readout.height / 2);
      if (name !== 'paint') expect(readout.height).toBeCloseTo(readoutHeightFor({ rowCount: 3 }), 12);
      // Its bottom edge is still 0.2 m over the plinth top.
      expect(readout.group.position.y - readout.height / 2).toBeCloseTo(0.95 + 0.2, 9);
    });
  }
});

describe('Graphics2D Laboratory — the title is on its backing (audit-7)', () => {
  it('ends the backing 5 cm above the title\'s capitals', async () => {
    const e = await built('lab');
    const backingTop = worldBox(e._backing).max.y - e.position.y;
    const top = e._titleText.position.y + capTop(e._titleText);
    expect(backingTop - top).toBeCloseTo(0.05, 6); // float32 bounds
  });

  it('keeps the grid\'s bottom row in view over the readout', async () => {
    const e = await built('lab');
    const gridBottom = e.grid.group.position.y - e.grid.panelHeight / 2;
    const readoutTop = e.readout.group.position.y + e.readout.height / 2;
    expect(gridBottom - readoutTop).toBeCloseTo(0.06, 9);
  });
});

describe('Gesture Machine — the classifier labels are in view (audit-7)', () => {
  it('puts every score label above the readout, and the dock camera sees past the board to it', async () => {
    const e = await built('gesture');
    const readoutTop = e.readout.group.position.y + e.readout.height / 2;
    const faceZ = e.readout.group.position.z + 0.025;
    const camY = e.dockPosition.y - e.position.y;
    const camZ = e.dockPosition.z - e.position.z;
    for (const label of e._scoreLabels.values()) {
      const bottom = label.position.y - TYPE_SCALE.caption * 1.45;
      expect(bottom - readoutTop).toBeCloseTo(0.04, 9);
      // Where the sight line from the camera to the label's bottom crosses the board's face.
      const crossing = bottom + (camY - bottom) * ((faceZ - label.position.z) / (camZ - label.position.z));
      expect(crossing - readoutTop).toBeGreaterThan(0.05);
    }
  });

  it('lights the winning bar under the bloom threshold', async () => {
    const e = await built('gesture');
    e.onEngage();
    e.core.run();
    e._refresh();
    const winner = e._scoreBars.get(e.core.state.predicted).material.color;
    const lum = luminance([winner.r, winner.g, winner.b]);
    expect(lum).toBeGreaterThan(0.9);
    expect(lum).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
  });

  it('shows a white input pixel at DATA_WHITE, under the bloom threshold', async () => {
    const e = await built('gesture');
    const c = new THREE.Color();
    e._panels.get('input')._mesh.getColorAt(0, c); // a corner: background, 255
    expect(c.r).toBeCloseTo(0.848, 3);
    expect(luminance([c.r, c.g, c.b])).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
  });
});

describe('Graphics wing and Gesture Machine — the docked frame holds the title and the legend', () => {
  for (const name of Object.keys(MAKERS)) {
    it(`${name}: title capitals and legend corners inside the dock frustum at 16:9 and 16:10`, async () => {
      const e = await built(name);
      const { t, halfWidth } = titleOf(e);
      const legend = e.legend ?? e.console.legend;
      const legendBox = worldBox(legend.group);
      for (const aspect of [16 / 9, 16 / 10]) {
        const frustum = dockFrustum(e, aspect);
        const top = t.anchorY === 'bottom'
          ? t.position.y + capTop(t)
          : t.position.y; // Paint's title is top-anchored: its box's top is its anchor
        for (const x of [-halfWidth, 0, halfWidth]) {
          expect(frustum.containsPoint(worldPoint(t, x, top)), `${name} title at x ${x}, ${aspect}`).toBe(true);
        }
        // The legend lies flat; its bounds without troika's glyphs are its strip.
        if (Number.isFinite(legendBox.min.x)) {
          for (const p of [
            new THREE.Vector3(legendBox.min.x, legendBox.max.y, legendBox.min.z),
            new THREE.Vector3(legendBox.max.x, legendBox.max.y, legendBox.max.z),
          ]) expect(frustum.containsPoint(p), `${name} legend, ${aspect}`).toBe(true);
        }
      }
    });
  }
});

describe('Docked ticks copy state only when something changed (audit-7)', () => {
  for (const name of ['lab', 'solver', 'gesture']) {
    it(`${name}: a running tick that does not step does not refresh`, async () => {
      const e = await built(name);
      e.onEngage();
      e.onIntent(keys('r'));
      const refresh = vi.spyOn(e, '_refresh');
      e.tick(0.001, { docked: true });
      expect(refresh).not.toHaveBeenCalled();
      e.tick(0.5, { docked: true });
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  }
});

describe('Layout Solver — disposal (audit-7)', () => {
  it('disposes the viewport frame, candidate outline and crank materials it made', async () => {
    const e = await built('solver');
    // The crank is a hub and a handle on one material of its own.
    const made = [e._viewportFrame.material, e._candidateOutline.material, e._crank.children[0].material];
    const spies = made.map((m) => vi.spyOn(m, 'dispose'));
    e.dispose();
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
  });
});
