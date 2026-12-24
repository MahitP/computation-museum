import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OutputShader } from 'three/addons/shaders/OutputShader.js';
import { MuseumOutputPass, MuseumOutputShader } from '../../src/core/post/MuseumOutputPass.js';
import { GRADE, VIGNETTE, DITHER_LSB } from '../../src/core/DisplayTransform.js';

/**
 * The output pass is the last thing every pixel goes through, and nothing under
 * node can run its GLSL. What can be pinned here is that it is wired the way the
 * DisplayTransform model assumes: the same constants, the same order, and three's
 * own define switching still driving it.
 */

/** Enough of a WebGLRenderer for Pass.render: the fields OutputPass reads, and a log. */
const fakeRenderer = (toneMapping = THREE.NeutralToneMapping) => ({
  toneMapping,
  toneMappingExposure: 1,
  outputColorSpace: THREE.SRGBColorSpace,
  autoClearColor: true,
  autoClearDepth: true,
  autoClearStencil: true,
  targets: [],
  rendered: [],
  setRenderTarget(t) { this.targets.push(t); },
  clear() {},
  render(mesh) { this.rendered.push(mesh.material); },
});

const fragment = MuseumOutputShader.fragmentShader;
const indexOf = (needle) => {
  const i = fragment.indexOf(needle);
  expect(i, needle).toBeGreaterThanOrEqual(0);
  return i;
};

describe('MuseumOutputPass', () => {
  it('constructs under node as an OutputPass, with its own material on the quad', () => {
    const pass = new MuseumOutputPass();
    expect(pass).toBeInstanceOf(OutputPass);
    expect(pass.isOutputPass).toBe(true);
    expect(pass.material).toBeInstanceOf(THREE.RawShaderMaterial);
    expect(pass.material.name).toBe('MuseumOutputShader');
    expect(pass._fsQuad.material).toBe(pass.material);
    // render() writes this.uniforms, so it must be the material's own object.
    expect(pass.material.uniforms).toBe(pass.uniforms);
    pass.dispose();
  });

  it('takes every finishing constant from DisplayTransform', () => {
    const { uniforms } = new MuseumOutputPass();
    expect(uniforms.uLift.value.toArray()).toEqual([...GRADE.lift]);
    expect(uniforms.uGain.value.toArray()).toEqual([...GRADE.gain]);
    expect(uniforms.uVignette.value).toBe(VIGNETTE.amount);
    expect(uniforms.uVignetteInner.value).toBe(VIGNETTE.inner);
    expect(uniforms.uVignetteOuter.value).toBe(VIGNETTE.outer);
    expect(uniforms.uDitherLsb.value).toBe(DITHER_LSB);
    // And keeps the two OutputPass.render writes every frame.
    expect(uniforms).toHaveProperty('tDiffuse');
    expect(uniforms).toHaveProperty('toneMappingExposure');
  });

  it('gives every instance its own uniforms, so tuning one pass cannot retune another', () => {
    const a = new MuseumOutputPass();
    const b = new MuseumOutputPass();
    a.uniforms.uVignette.value = 0;
    a.uniforms.uGain.value.set(2, 2, 2);
    expect(b.uniforms.uVignette.value).toBe(VIGNETTE.amount);
    expect(b.uniforms.uGain.value.toArray()).toEqual([...GRADE.gain]);
    expect(MuseumOutputShader.uniforms.uVignette.value).toBe(VIGNETTE.amount);
    // Nor reach back into three's shared OutputShader.
    expect(OutputShader.uniforms.tDiffuse).not.toBe(MuseumOutputShader.uniforms.tDiffuse);
  });

  it('keeps three\'s tone-map switch, the Neutral branch included, and the dither uniform', () => {
    expect(fragment).toContain('NEUTRAL_TONE_MAPPING');
    expect(fragment).toContain('MuseumNeutral( gl_FragColor.rgb )');
    expect(fragment).toContain('uDitherLsb');
    expect(fragment).toContain('#include <tonemapping_pars_fragment>');
    expect(fragment).toContain('#include <colorspace_pars_fragment>');
    expect(MuseumOutputShader.vertexShader).toBe(OutputShader.vertexShader);
  });

  it('runs in the order displayedLuminance models: tone map, grade, vignette, encode, dither', () => {
    const toneMap = indexOf('MuseumNeutral( gl_FragColor.rgb )');
    const grade = indexOf('* uGain + uLift *');
    const vignette = indexOf('*= 1.0 - uVignette * smoothstep');
    const encode = indexOf('sRGBTransferOETF( gl_FragColor )');
    const dither = indexOf('+= n * uDitherLsb');
    expect(toneMap).toBeLessThan(grade);
    expect(grade).toBeLessThan(vignette);
    expect(vignette).toBeLessThan(encode);
    expect(encode).toBeLessThan(dither);
  });

  it('multiplies for the vignette rather than mixing toward grey', () => {
    // three's VignetteShader mixes, which brightens a dark corner (audit-3).
    expect(fragment).not.toMatch(/mix\([^;]*uVignette/);
    expect(fragment).toMatch(/gl_FragColor\.rgb \*= 1\.0 - uVignette/);
  });

  it('lets three\'s render() set the tone-map and sRGB defines on the replacement material', () => {
    const pass = new MuseumOutputPass();
    const renderer = fakeRenderer();
    const read = { texture: new THREE.Texture() };
    pass.renderToScreen = true;
    pass.render(renderer, null, read);
    expect(pass.material.defines).toEqual({ SRGB_TRANSFER: '', NEUTRAL_TONE_MAPPING: '' });
    expect(pass.uniforms.tDiffuse.value).toBe(read.texture);
    expect(renderer.rendered).toEqual([pass.material]);
    expect(renderer.targets).toEqual([null]);

    // A curve change rebuilds the defines, exactly as OutputPass does.
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const version = pass.material.version;
    pass.render(renderer, null, read);
    expect(pass.material.defines).toEqual({ SRGB_TRANSFER: '', ACES_FILMIC_TONE_MAPPING: '' });
    expect(pass.material.version).toBeGreaterThan(version);
    expect(pass.uniforms.toneMappingExposure.value).toBe(1.05);
  });

  it('frees the inherited OutputShader material it replaced, and its own on dispose', () => {
    const spy = vi.spyOn(THREE.RawShaderMaterial.prototype, 'dispose');
    const pass = new MuseumOutputPass();
    // The material OutputPass built in super() is freed straight away.
    expect(spy.mock.contexts.some((m) => m.name === 'OutputShader')).toBe(true);
    pass.dispose();
    expect(spy.mock.contexts).toContain(pass.material);
    spy.mockRestore();
  });
});
