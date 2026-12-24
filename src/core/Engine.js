import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { Signal } from './Signals.js';
import { effectivePixelRatio } from './Quality.js';
import { EXPOSURE, BLOOM } from './DisplayTransform.js';
import { MuseumOutputPass } from './post/MuseumOutputPass.js';
import { MuseumGTAOPass } from './post/MuseumGTAOPass.js';
import { compileScene } from './compileScene.js';

/**
 * Owns the renderer, scene graph root, camera, and post chain.
 * Deliberately knows nothing about the museum, the character, or exhibits.
 *
 * ## Sizing: one pixel ratio, applied to everything that renders
 *
 * The composer used to capture `renderer.getPixelRatio()` once, at construction,
 * when it was still 1, and nothing ever told it otherwise (audit-3, "high"). The
 * scene, bloom and SMAA all ran at CSS resolution and OutputPass stretched the
 * result onto a 1.5x or 2x canvas: every HiDPI screen saw a blurred upscale,
 * `pixelRatioCap` did nothing, and AdaptiveQuality's resolution lever only
 * changed the size of the final copy, never the cost of the scene.
 *
 * `_applySize()` is now the only place a size or ratio changes. It computes the
 * ratio once (`effectivePixelRatio`, pure, in Quality.js), hands it to the
 * renderer, then sizes the composer to the renderer's *drawing buffer* in device
 * pixels at a composer ratio of exactly 1. Not `composer.setPixelRatio(pr)`:
 * EffectComposer multiplies CSS size by its ratio and never rounds, so a 1441 px
 * wide window at MEDIUM's 1.25 asks for 1801.25 px targets beside a canvas three
 * floors to 1801. WebGL truncates the texture, but the viewport, the SMAA and
 * FXAA texel sizes and `readBuffer.width` all keep the fraction. Sizing from
 * `getDrawingBufferSize()` makes the composer's targets equal the canvas by
 * construction, which is also what the e2e check asserts.
 *
 * Every change emits `onResize`, which AdaptiveQuality uses to discard the
 * frames that pay for the reallocation.
 *
 * ## Antialiasing per tier
 *
 * Context MSAA is fixed for the life of a context, so AA lives in the post
 * chain where it can follow the tier: SMAA on MEDIUM and HIGH, *before* the
 * output pass because it works on linear colour; FXAA on LOW, *after* it because
 * FXAA's luma is defined on display-encoded colour. LOW used to have no AA at all.
 * EffectComposer sends the last *enabled* pass to the screen, so with FXAA off
 * the output pass still renders straight to the canvas.
 *
 * ## Ambient occlusion on HIGH
 *
 * The chain is render, [GTAO], bloom, SMAA, output, FXAA. GTAO exists only once
 * a tier has asked for it (`ao: 'gtao'`, HIGH), right after the scene pass so
 * the AO darkens linear colour before bloom picks out what is bright. Every
 * tier's AO for the architecture is baked (AmbientOcclusion.js); GTAO is HIGH's
 * extra, and the first thing a demotion turns off.
 * Measured at 2880x1800 in the atrium: +163 draw calls (the normal pass) and
 * about +0.7 ms a frame with a GPU finish.
 */
export class Engine {
  constructor({ container, quality }) {
    this.container = container;
    this.quality = quality;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // SMAA (medium, high) or FXAA (low) in the post chain
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Khronos PBR Neutral at exposure 1. It is the identity below a peak of 0.76
    // apart from a black offset of at most 0.04, so the authored palette, the
    // unlit data surfaces and the WCAG-solved tile colours reach the screen as
    // authored. ACES at 1.05 shifted signal amber #ffa51f to #ecbb42 and capped
    // white at #e4e4e4 (audit-3). The curve itself is ported to JS in
    // DisplayTransform, so tests measure contrast through what is really applied.
    // RenderPass draws into a linear target, where three never tone-maps; the
    // curve is applied once, in the output pass, which reads these two fields.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = EXPOSURE;
    // PCFSoftShadowMap is deprecated in r185: WebGLShadowMap.render logs a
    // warning and swaps the type to PCF on the first shadow frame. Today that
    // swap happens before any program compiles, so it costs only the warning,
    // but after a `compile()` prewarm it would invalidate every program it just
    // built. Ask for what three renders anyway, before anything compiles.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x14161a);

    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 400);
    this.camera.position.set(0, 2.4, 6);

    /** A size, pixel ratio or AA change has been applied. `{ width, height, pixelRatio }`. */
    this.onResize = new Signal('engine:resize');
    /** The WebGL context was lost. Rendering is a no-op until it is restored. */
    this.onContextLost = new Signal('engine:contextlost');
    /**
     * The context is back and three has rebuilt its GL state. Programs and
     * uploads recover lazily; anything held only on the GPU that three does not
     * own (PMREM targets) has to be rebuilt by its owner on this signal.
     */
    this.onContextRestored = new Signal('engine:contextrestored');
    /** True between `webglcontextlost` and `webglcontextrestored`. */
    this.contextLost = false;

    // Counters are reset once per frame in `render()` rather than per
    // `renderer.render()` call — see the comment there. With the composer's
    // multiple passes, autoReset makes `info.render` describe the last pass only.
    this.renderer.info.autoReset = false;
    this.composer = new EffectComposer(this.renderer);
    // Sized in device pixels from here on (see the class comment), so the
    // composer's own ratio is 1 for good, not merely 1 by coincidence of the
    // renderer's default at construction.
    this.composer.setPixelRatio(1);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    // Bloom is for affordances only. The threshold (1.05) sits above anything lit
    // architecture reaches (sun plus a spot hot spot peaks near L 1.0), the amber
    // reveal strips are driven past it on purpose (AMBER_EMISSIVE_INTENSITY), and
    // emissive text is clamped under it (DiegeticText). The old 0.92 threshold with
    // a 0.01 smooth width caught pale sunlit concrete and missed the affordances.
    // `threshold` is set through the constructor because UnrealBloomPass.render
    // copies `.threshold` into the high-pass uniform every frame; smoothWidth is
    // not overwritten, so it is set on the uniform.
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(1, 1), BLOOM.strength, BLOOM.radius, BLOOM.threshold,
    );
    this.bloomPass.highPassUniforms.smoothWidth.value = BLOOM.smooth;
    this.composer.addPass(this.bloomPass);

    this.smaaPass = new SMAAPass();
    this.composer.addPass(this.smaaPass);

    // Tone map, grade, vignette, sRGB encode and dither in one draw. See
    // post/MuseumOutputPass.js; the order is the one DisplayTransform models.
    this.outputPass = new MuseumOutputPass();
    this.composer.addPass(this.outputPass);

    this.fxaaPass = new FXAAPass();
    this.composer.addPass(this.fxaaPass);

    /**
     * Screen-space AO on HIGH (`settings.ao === 'gtao'`), made the first time a
     * tier asks for it and inserted straight after the RenderPass, so it darkens
     * the lit scene before bloom and SMAA see it. Null until then: LOW and MEDIUM
     * never pay for its render targets. See post/MuseumGTAOPass.js.
     */
    this.gtaoPass = null;

    this._disposed = false;
    this._bufferSize = new THREE.Vector2();

    const canvas = this.renderer.domElement;
    // three's own listeners were registered by the WebGLRenderer constructor, so
    // they run first: by the time `restored` reaches here, three has already
    // re-initialised its GL state and a resize is safe.
    this._onContextLost = () => {
      this.contextLost = true;
      this.onContextLost.emit();
    };
    this._onContextRestored = () => {
      this.contextLost = false;
      this._applySize();
      this.onContextRestored.emit();
    };
    canvas.addEventListener('webglcontextlost', this._onContextLost);
    canvas.addEventListener('webglcontextrestored', this._onContextRestored);

    // A window drag fires `resize` many times per frame, and each `_applySize`
    // resizes the canvas and every composer target. Coalesced to one per frame.
    this._resizeFrame = 0;
    this._onResize = () => {
      if (this._resizeFrame || this._disposed) return;
      this._resizeFrame = requestAnimationFrame(() => {
        this._resizeFrame = 0;
        this._applySize();
      });
    };
    window.addEventListener('resize', this._onResize);

    // A device-pixel-ratio change with no resize (dragging the window to a
    // monitor with a different density) used to leave the canvas at the old
    // density, blurred or oversized (audit-3).
    this._dprQuery = null;
    this._onDprChange = () => {
      if (this._disposed) return;
      this._applySize();
      this._watchDpr();
    };
    this._watchDpr();

    // Set before the first applyQuality, which reads it.
    this._resolutionScale = 1;
    this._unsubQuality = quality.onChange.on(() => this.applyQuality());
    this.applyQuality();
  }

  /**
   * `(resolution: Xdppx)` matches only the ratio it was built with, so its
   * `change` fires once, when the ratio moves away; the listener re-arms a fresh
   * query for the new ratio each time.
   */
  _watchDpr() {
    this._unwatchDpr();
    try {
      const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      query.addEventListener('change', this._onDprChange);
      this._dprQuery = query;
    } catch { /* no matchMedia, or no listener API: resizes still apply the ratio */ }
  }

  _unwatchDpr() {
    try { this._dprQuery?.removeEventListener('change', this._onDprChange); } catch { /* ignore */ }
    this._dprQuery = null;
  }

  applyQuality() {
    const s = this.quality.settings;
    this.renderer.shadowMap.enabled = s.shadowsEnabled;
    this.bloomPass.enabled = s.bloom;
    this.smaaPass.enabled = s.aa === 'smaa';
    this.fxaaPass.enabled = s.aa === 'fxaa';
    if (s.ao === 'gtao') this._ensureGTAO().enabled = true;
    else if (this.gtaoPass) this.gtaoPass.enabled = false;
    this._applySize();
  }

  /**
   * The GTAO pass, made on first use. Kept, disabled, after a demotion rather
   * than disposed: a visitor on the HIGH/MEDIUM boundary would otherwise pay its
   * allocation and its programs' compile again at every promotion. The composer
   * hands it the drawing-buffer size on insertion and on every resize, and it
   * halves that itself.
   */
  _ensureGTAO() {
    if (!this.gtaoPass) {
      this.gtaoPass = new MuseumGTAOPass(this.scene, this.camera);
      this.composer.insertPass(this.gtaoPass, 1);
    }
    return this.gtaoPass;
  }

  /**
   * The one place a size or a pixel ratio is applied. See the class comment for
   * why the composer is sized from the drawing buffer rather than given `pr`.
   */
  _applySize() {
    if (this._disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pixelRatio = effectivePixelRatio({
      dpr: window.devicePixelRatio,
      cap: this.quality.settings.pixelRatioCap,
      scale: this._resolutionScale,
      area: width * height,
    });

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    const buffer = this.renderer.getDrawingBufferSize(this._bufferSize);
    // Each target reallocates only when its own size actually changed
    // (RenderTarget.setSize compares first), so an AA-only change costs nothing.
    this.composer.setSize(Math.max(1, buffer.x), Math.max(1, buffer.y));

    this.onResize.emit({ width, height, pixelRatio });
  }

  /**
   * Continuous resolution scaling, between `AdaptiveQuality`'s floor and 1.
   *
   * A separate lever from the tier because it is the cheap, reversible one: fill
   * rate is usually what runs out first, and rendering at 0.85 is far less visible
   * than losing shadows. Applied on top of the tier's own pixel-ratio cap, so a
   * tier change and a scale change compose rather than fight — and, now that the
   * composer follows the ratio, it really does reduce what the scene costs.
   */
  setResolutionScale(scale) {
    const next = Math.min(1, Math.max(0.1, scale));
    if (Math.abs(next - this._resolutionScale) < 1e-6) return false;
    this._resolutionScale = next;
    this._applySize();
    return true;
  }

  get resolutionScale() { return this._resolutionScale; }

  /**
   * Kept for callers of the old API. The size always comes from the container:
   * the canvas fills it, and a size that disagreed with it would be wrong on
   * the next resize anyway.
   */
  setSize() {
    this._applySize();
  }

  /**
   * Compiles every program the museum will use, behind the loader, then renders
   * one frame so texture uploads, the shadow map and the post passes' own
   * programs are paid for there too, rather than as a hitch at the first doorway.
   *
   * The composer's read buffer is bound while compiling, because a program's key
   * depends on the render target: compiled against the canvas, a material gets
   * the tone-mapped, sRGB-encoded variant, which RenderPass never uses — it
   * renders into a linear half-float target with tone mapping off. Compiling
   * that variant would be a boot cost that saves nothing.
   *
   * `compile()` runs synchronously inside `compileScene`, so the target can be
   * restored before awaiting; what is awaited is only the driver finishing
   * (KHR_parallel_shader_compile). Where that extension is missing nothing is
   * awaited, and three is not asked for it (see core/compileScene.js).
   *
   * `before` makes everything that will ever be visible visible (every sector),
   * and `after` restores the real visibility; `after` runs even if compiling
   * throws, so a failed prewarm never leaves the whole museum drawn at once.
   */
  async prewarm({ before = null, after = null } = {}) {
    before?.();
    try {
      await this._compilePrograms();
      this.render();
    } finally {
      after?.();
    }
  }

  /**
   * `prewarm` without the frame, for a tier change while the museum is on
   * screen. A tier change re-keys every lit program: the spot pool's size is in
   * the lights hash (4 / 6 / 8), shadows come and go, and HIGH adds GTAO's
   * normal pass. The boot prewarm compiled for the boot tier only, so after a
   * change the first frame compiled what was in view and the first visit to
   * each room the rest, the doorway hitch the pool and the prewarm exist to
   * remove. This compiles the new tier's programs for every room at once.
   *
   * `after` runs as soon as the programs exist, before the driver has finished
   * them: the visitor is looking at the museum, and every frame drawn while
   * KHR_parallel_shader_compile works would otherwise draw every sector. No
   * frame is drawn here either; the next one is the loop's.
   *
   * Async, so a throw from compiling arrives as a rejection, but everything up
   * to the driver runs synchronously inside the call, before the next frame.
   */
  async recompile({ before = null, after = null } = {}) {
    let pending;
    before?.();
    try {
      pending = this._compilePrograms();
    } finally {
      after?.();
    }
    await pending;
  }

  /**
   * Compile every material in the scene against the composer's read buffer (see
   * `prewarm`), synchronously; the promise is only the driver finishing.
   */
  _compilePrograms() {
    this.scene.updateMatrixWorld(true);
    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    const pending = [];
    renderer.setRenderTarget(this.composer.readBuffer);
    try {
      pending.push(compileScene(renderer, this.scene, this.camera));
      // On HIGH, GTAO's normal pass draws every mesh again under its own
      // material, and three compiles that per kind of mesh (instanced,
      // skinned...): see MuseumGTAOPass.compileNormalPass.
      if (this.gtaoPass?.enabled) pending.push(this.gtaoPass.compileNormalPass(renderer));
    } finally {
      renderer.setRenderTarget(previous);
    }
    return Promise.all(pending);
  }

  /**
   * One frame, through the composer.
   *
   * `renderer.info.autoReset` is turned off in the constructor and the counters
   * are reset here instead, once per frame. With autoReset on, three.js clears
   * `info.render` at the start of *every* `renderer.render()` call — and the
   * composer makes several per frame (scene pass, bloom, SMAA, output). Reading
   * the counters afterwards therefore reported only the final fullscreen output
   * quad: one draw call and one triangle for the entire museum.
   *
   * That was not a rounding error, it was the wrong measurement entirely, and the
   * Engine Telemetry exhibit would have displayed it as fact. Resetting once here
   * makes `info.render` the frame's true total across all passes.
   */
  render() {
    this.renderer.info.reset();
    this.composer.render();
  }

  /**
   * Every listener comes off *before* the context is given back. Otherwise the
   * `webglcontextlost` that `forceContextLoss()` causes would reach our own
   * handler and announce a loss to subscribers that are mid-teardown, and a
   * pending resize frame or a DPR change could resize a renderer that no longer
   * exists.
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    const canvas = this.renderer.domElement;
    window.removeEventListener('resize', this._onResize);
    if (this._resizeFrame) cancelAnimationFrame(this._resizeFrame);
    this._resizeFrame = 0;
    this._unwatchDpr();
    canvas.removeEventListener('webglcontextlost', this._onContextLost);
    canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
    this._unsubQuality();
    this.onResize.clear();
    this.onContextLost.clear();
    this.onContextRestored.clear();

    this.composer.dispose();
    this.renderPass.dispose?.();
    this.gtaoPass?.dispose?.();
    this.bloomPass.dispose?.();
    this.smaaPass.dispose?.();
    this.outputPass.dispose?.();
    this.fxaaPass.dispose?.();
    this.renderer.dispose();
    // `dispose()` releases three's own resources but leaves the WebGL context
    // alive. Browsers cap live contexts — Chrome drops the oldest at around
    // sixteen — so a suite that loads a dozen pages exhausts the pool and later
    // boots fail to acquire a context at all. This is the call that actually
    // hands it back.
    this.renderer.forceContextLoss();
    canvas.remove();
  }
}
