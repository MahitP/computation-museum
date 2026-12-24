import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { MaterialLibrary, REFLECTIVE, PALETTE } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { MONO_ADVANCE } from '../../src/ui3d/ControlLegend.js';

/**
 * The atrium's Hello World pedestal built for real (presenter, SourceDocument
 * core, the Exhibit base with its briefing and reflection, real Rapier).
 * troika's `sync` is stubbed because it would fetch the font in a worker; it
 * still announces `synccomplete`, which the caption plate waits for.
 */

let HelloWorldPedestal;
let CRT_SCREEN;
let allDiegeticTexts;
let TYPE_SCALE;
let minReadableSize;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() {
    queueMicrotask(() => this.dispatchEvent({ type: 'synccomplete' }));
    return this;
  });
  ({ HelloWorldPedestal, CRT_SCREEN } = await import('../../src/exhibits/helloWorld/presenter/HelloWorldPedestal.js'));
  ({ allDiegeticTexts, TYPE_SCALE, minReadableSize } = await import('../../src/ui3d/DiegeticText.js'));
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

/** WCAG 2.1 contrast of two sRGB hex colours (as tests/cores/Contrast.test.js). */
const contrastRatio = (a, b) => {
  const lum = (hex) => [16, 8, 0].map((s) => {
    const c = ((hex >> s) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** Where Atrium.js stands it. */
const AT = { x: 0, y: 0, z: -2.0 };

async function built(materials = new MaterialLibrary(null)) {
  const exhibit = new HelloWorldPedestal({ position: { ...AT } });
  await exhibit.build({ materials, physics, motion: { reduced: false } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

describe('HelloWorldPedestal — footprint and approach', () => {
  it('tags the 1.5 x 1.0 x 0.85 plinth as its apparatus and keeps the operate and dock points clear', async () => {
    const e = await built();
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus.map((f) => f.name)).toEqual(['hello-world:plinth']);
    expect(apparatus[0].size.x).toBeCloseTo(1.5, 6);
    expect(apparatus[0].size.y).toBeCloseTo(1.0, 6);
    expect(apparatus[0].size.z).toBeCloseTo(0.85, 6);
    expect(e.footprintClearance()).toEqual([]);
    e.registerColliders();
    expect(e._colliders.length).toBe(e.footprints().length);
  });

  it('is still the candidate where Escape leaves the visitor (its operate position)', async () => {
    const e = await built();
    expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
  });

  it('approaches on E and, docked, names the key that re-runs it', async () => {
    const e = await built();
    expect(e.prompt).toBe('RUN  [E]');
    expect(e.dockedPrompt).toBe('RUN  [ENTER]');
  });
});

describe('HelloWorldPedestal — surfaces', () => {
  it('reads the source off a matte graphite inset, never a reflective face', async () => {
    // It was satin aluminium, kept off the studio reflection that would take the
    // light-cyan text to about 2:1. The casework restyle sets it on the lecterns'
    // graphite instead: dark, matte, no envMap of its own.
    const materials = new MaterialLibrary(null);
    const e = await built(materials);
    const face = e._sourceText.parent;
    expect(face.material).toBe(materials.get('graphite'));
    expect(REFLECTIVE.has(face.material.name)).toBe(false);
    expect(contrastRatio(PALETTE.coolRamp[2], PALETTE.graphite)).toBeGreaterThan(8);
  });

  it('is built from the kit: walnut on a toe-kick, a graphite deck on its shadow gap, a brass engage seat', async () => {
    const materials = new MaterialLibrary(null);
    const e = await built(materials);
    const plinth = e.group.getObjectByName('plinth');
    expect(plinth.getObjectByName('plinthBody').material).toBe(materials.get('walnut'));
    expect(plinth.getObjectByName('toeKick').material).toBe(materials.get('shadowGap'));
    expect(plinth.getObjectByName('deck').material).toBe(materials.get('graphite'));
    expect(e.group.getObjectByName('engageBezel').material).toBe(materials.get('brass'));
    // The engage plate sits inside its seat, in front of the walnut.
    const seat = e.group.getObjectByName('engageStrip');
    expect(e.plate.group.position.z).toBeGreaterThan(seat.position.z);
  });

  it('gives the CRT text a margin inside its screen, at a size still legible from the dock', async () => {
    const e = await built();
    const text = e._crtText;
    const screen = text.parent;
    expect(screen.name).toBe('crtScreen');
    screen.geometry.computeBoundingBox();
    const glass = screen.geometry.boundingBox.getSize(new THREE.Vector3());
    expect(glass.x).toBeCloseTo(CRT_SCREEN.width, 6);
    expect(glass.y).toBeCloseTo(CRT_SCREEN.height, 6);
    // 'Hello World' at caption mono was 0.363 m on a 0.36 m screen.
    const words = 'Hello World'.length * MONO_ADVANCE * text.fontSize;
    expect(text.fontSize).toBe(TYPE_SCALE.caption);
    expect((CRT_SCREEN.width - words) / 2).toBeGreaterThan(0.015);
    // The screen still sits inside the CRT body with a bezel.
    const body = screen.parent.getObjectByName('screenBody');
    body.geometry.computeBoundingBox();
    expect(body.geometry.boundingBox.max.x * 2 - CRT_SCREEN.width).toBeGreaterThanOrEqual(0.05);
    // And the size cannot simply come down: from the dock the CRT needs caption.
    const dock = new THREE.Vector3(e.dockPosition.x, e.dockPosition.y, e.dockPosition.z);
    const distance = dock.distanceTo(screen.getWorldPosition(new THREE.Vector3()));
    expect(text.fontSize).toBeGreaterThanOrEqual(minReadableSize(distance));
  });

  it('prints Hello World onto the CRT when the run reaches println', async () => {
    const e = await built();
    e.onEngage();
    for (let i = 0; i < 60 * 6 && !e.core.done; i += 1) e.tick(1 / 60, { docked: true });
    expect(e._crtText.text).toBe('Hello World');
  });
});

describe('HelloWorldPedestal.dispose', () => {
  it('releases every text it made', async () => {
    const before = allDiegeticTexts().size;
    const e = await built();
    e.dispose();
    e.disposeBriefing();
    expect(allDiegeticTexts().size).toBe(before);
  });

  it('releases the base class\'s briefing through super.dispose() alone', async () => {
    // Exhibit had no dispose() of its own, so the presenters' super.dispose?.()
    // did nothing and only Sector's separate disposeBriefing() reached the panels.
    const before = allDiegeticTexts().size;
    const e = await built();
    expect(e.briefing).not.toBeNull();
    e.dispose();
    expect(e.briefing).toBeNull();
    expect(e.reflection).toBeNull();
    expect(allDiegeticTexts().size).toBe(before);
  });
});
