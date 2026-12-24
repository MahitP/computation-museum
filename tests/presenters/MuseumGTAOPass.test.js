import {
  describe, it, expect, vi, beforeAll, afterAll, afterEach,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Line2 } from 'three/addons/lines/Line2.js';

/**
 * The HIGH-tier AO pass, against three's real GTAOPass.
 *
 * What it guards: GTAOPass draws the scene again with a MeshNormalMaterial
 * override, and its own visibility filter hides only points and lines. Troika
 * glyphs are unit quads placed by troika's vertex shader, so under the override
 * every label would draw as a 1 m slab and darken the wall around it; glass and
 * the contact shadow would write opaque normals. The subclass hides those for
 * that one pass. `sync()` is stubbed because it would fetch a font; nothing else
 * of troika is.
 */

let createText;
let disposeText;
let excludedFromAO;
let MuseumGTAOPass;
let GTAO_BLEND_INTENSITY;
let halfSize;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ createText, disposeText } = await import('../../src/ui3d/DiegeticText.js'));
  ({
    excludedFromAO, MuseumGTAOPass, GTAO_BLEND_INTENSITY, halfSize,
  } = await import('../../src/core/post/MuseumGTAOPass.js'));
});

afterAll(() => { vi.restoreAllMocks(); });

const box = () => new THREE.BoxGeometry(1, 1, 1);
const standard = () => new THREE.Mesh(box(), new THREE.MeshStandardMaterial());

describe('excludedFromAO', () => {
  const none = new Set();

  it('keeps lit, opaque meshes in the normal pass', () => {
    expect(excludedFromAO(standard(), none)).toBe(false);
    expect(excludedFromAO(new THREE.Mesh(box(), new THREE.MeshPhysicalMaterial()), none)).toBe(false);
    expect(excludedFromAO(new THREE.Group(), none)).toBe(false);
  });

  it('drops text, by identity, whatever its material', () => {
    const text = standard();
    expect(excludedFromAO(text, new Set([text]))).toBe(true);
  });

  it('drops transparent and unlit surfaces: glass, the contact shadow, screens', () => {
    expect(excludedFromAO(new THREE.Mesh(box(), new THREE.MeshPhysicalMaterial({ transparent: true })), none)).toBe(true);
    expect(excludedFromAO(new THREE.Mesh(box(), new THREE.MeshBasicMaterial()), none)).toBe(true);
    // Any one slot of a multi-material mesh is enough.
    expect(excludedFromAO(new THREE.Mesh(box(), [new THREE.MeshStandardMaterial(), new THREE.MeshBasicMaterial()]), none)).toBe(true);
    expect(excludedFromAO(new THREE.Mesh(box(), [new THREE.MeshStandardMaterial()]), none)).toBe(false);
  });

  it('drops points and lines, as GTAOPass itself does', () => {
    expect(excludedFromAO(new THREE.Points(), none)).toBe(true);
    expect(excludedFromAO(new THREE.Line(), none)).toBe(true);
    expect(excludedFromAO(new Line2(), none)).toBe(true);
  });
});

describe('GTAOPass internals this relies on (three 0.185.1)', () => {
  it('still has the visibility hooks and the cache they share', () => {
    // If an upgrade renames these, the subclass's override silently stops being
    // called and every label grows its AO slab back. Fail here instead.
    expect(typeof GTAOPass.prototype._overrideVisibility).toBe('function');
    expect(typeof GTAOPass.prototype._restoreVisibility).toBe('function');
    const pass = new GTAOPass(new THREE.Scene(), new THREE.PerspectiveCamera(), 4, 4);
    expect(Array.isArray(pass._visibilityCache)).toBe(true);
    expect(pass._renderGBuffer).toBe(true);
    pass.dispose();
  });
});

describe('MuseumGTAOPass', () => {
  const made = [];
  const make = (w = 1801, h = 1126) => {
    const pass = new MuseumGTAOPass(new THREE.Scene(), new THREE.PerspectiveCamera(), w, h);
    made.push(pass);
    return pass;
  };
  afterEach(() => { for (const p of made.splice(0)) p.dispose(); });

  it('renders AO at half the drawing buffer in each axis', () => {
    const pass = make(1801, 1126);
    expect([pass.width, pass.height]).toEqual([901, 563]);
    pass.setSize(2880, 1800);
    expect([pass.width, pass.height]).toEqual([1440, 900]);
    for (const rt of [pass.gtaoRenderTarget, pass.normalRenderTarget, pass.pdRenderTarget]) {
      expect([rt.width, rt.height]).toEqual([1440, 900]);
    }
    expect(pass.gtaoMaterial.uniforms.resolution.value.toArray()).toEqual([1440, 900]);
    expect(halfSize(1)).toBe(1);
  });

  it('uses the museum\'s radius, samples, denoise and blend', () => {
    const pass = make();
    expect(pass.gtaoMaterial.uniforms.radius.value).toBe(0.4);
    expect(pass.gtaoMaterial.defines.SAMPLES).toBe(12);
    expect(pass.pdMaterial.uniforms.radius.value).toBe(4);
    expect([pass.pdRings, pass.pdSamples]).toEqual([2, 12]);
    expect(pass.blendIntensity).toBe(GTAO_BLEND_INTENSITY);
    expect(GTAO_BLEND_INTENSITY).toBe(0.65);
  });

  it('hides text, glass and screens for the normal pass only, and restores exactly those', () => {
    const pass = make();
    const scene = pass.scene;
    const wall = standard();
    const glass = new THREE.Mesh(box(), new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.14 }));
    const screen = new THREE.Mesh(box(), new THREE.MeshBasicMaterial());
    const text = createText({ text: 'HELLO' });
    const alreadyHidden = new THREE.Mesh(box(), new THREE.MeshBasicMaterial());
    alreadyHidden.visible = false;
    const hiddenSector = new THREE.Group();
    hiddenSector.visible = false;
    const inHiddenSector = new THREE.Mesh(box(), new THREE.MeshBasicMaterial());
    hiddenSector.add(inHiddenSector);
    scene.add(wall, glass, screen, text, alreadyHidden, hiddenSector);

    pass._overrideVisibility();
    expect([wall.visible, glass.visible, screen.visible, text.visible]).toEqual([true, false, false, false]);
    // Only what was visible is visited, so nothing in a hidden sector is touched.
    expect(pass._visibilityCache).toHaveLength(3);
    expect(pass._visibilityCache).not.toContain(inHiddenSector);

    pass._restoreVisibility();
    expect([wall.visible, glass.visible, screen.visible, text.visible]).toEqual([true, true, true, true]);
    expect(alreadyHidden.visible).toBe(false);
    expect([hiddenSector.visible, inHiddenSector.visible]).toEqual([false, true]);
    disposeText(text);
  });

  it('compiles its normal pass for every mesh it will draw, then gives each its own material back', async () => {
    const pass = make();
    const scene = pass.scene;
    const instanced = new THREE.InstancedMesh(box(), new THREE.MeshStandardMaterial(), 4);
    const hidden = standard();
    hidden.visible = false;
    const glass = new THREE.Mesh(box(), new THREE.MeshPhysicalMaterial({ transparent: true }));
    const text = createText({ text: 'PLAQUE' });
    scene.add(instanced, hidden, glass, text);
    const own = new Map([instanced, hidden, glass, text].map((o) => [o, o.material]));

    const wearing = [];
    const renderer = {
      compileAsync: vi.fn((s) => {
        s.traverse((o) => { if (o.isMesh && o.material === pass.normalMaterial) wearing.push(o); });
        return Promise.resolve('ready');
      }),
    };
    await expect(pass.compileNormalPass(renderer)).resolves.toBe('ready');
    expect(renderer.compileAsync).toHaveBeenCalledWith(scene, pass.camera);
    expect(new Set(wearing)).toEqual(new Set([instanced, hidden]));
    for (const [o, m] of own) expect(o.material).toBe(m);

    // And back even when compiling throws.
    renderer.compileAsync = () => { throw new Error('no context'); };
    expect(() => pass.compileNormalPass(renderer)).toThrow('no context');
    for (const [o, m] of own) expect(o.material).toBe(m);
    disposeText(text);
  });

  it('does not redraw the shadow map in its normal pass, and puts the flags back', () => {
    const pass = make();
    const seen = [];
    const spy = vi.spyOn(GTAOPass.prototype, 'render').mockImplementation(function render(renderer) {
      seen.push([renderer.shadowMap.autoUpdate, renderer.shadowMap.needsUpdate]);
    });
    const renderer = { shadowMap: { autoUpdate: true, needsUpdate: false } };
    pass.render(renderer, null, null, 0, false);
    expect(seen).toEqual([[false, false]]);
    expect(renderer.shadowMap).toEqual({ autoUpdate: true, needsUpdate: false });

    // Even when the pass throws.
    spy.mockImplementation(() => { throw new Error('lost context'); });
    renderer.shadowMap.needsUpdate = true;
    expect(() => pass.render(renderer, null, null, 0, false)).toThrow('lost context');
    expect(renderer.shadowMap).toEqual({ autoUpdate: true, needsUpdate: true });
    spy.mockRestore();
  });
});
