import {
  describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';

/**
 * Engine sizing, AA, signals and teardown, against a fake WebGLRenderer.
 *
 * Node has no WebGL context, so the renderer is replaced with a stand-in that
 * keeps three's own sizing arithmetic (canvas = floor(css x ratio),
 * `getDrawingBufferSize` floored, `setPixelRatio` re-running `setSize`) and
 * nothing else. Everything else is real: EffectComposer, its render targets and
 * every pass, so a claim about `readBuffer.width` is a claim about three's code,
 * not about a mock of it.
 */

class FakeCanvas extends EventTarget {
  constructor() { super(); this.width = 300; this.height = 150; this.removed = false; }
  remove() { this.removed = true; }
}

class FakeRenderer {
  constructor() {
    this.domElement = new FakeCanvas();
    this.shadowMap = { type: THREE.PCFSoftShadowMap, enabled: false };
    this.info = { autoReset: true, reset: vi.fn() };
    this.outputColorSpace = THREE.SRGBColorSpace;
    this.toneMapping = THREE.NoToneMapping;
    this.toneMappingExposure = 1;
    this._pr = 1;
    this._w = 300;
    this._h = 150;
    this._target = null;
    this.compiledAgainst = [];
    this.calls = [];
    FakeRenderer.last = this;
  }

  getPixelRatio() { return this._pr; }
  setPixelRatio(v) { this._pr = v; this.setSize(this._w, this._h, false); }
  getSize(t) { return t.set(this._w, this._h); }
  setSize(w, h) {
    this._w = w; this._h = h;
    this.domElement.width = Math.floor(w * this._pr);
    this.domElement.height = Math.floor(h * this._pr);
  }
  getDrawingBufferSize(t) { return t.set(this._w * this._pr, this._h * this._pr).floor(); }
  getRenderTarget() { return this._target; }
  setRenderTarget(t) { this._target = t; }
  compileAsync() {
    this.compiledAgainst.push(this._target);
    if (FakeRenderer.compileThrows) throw new Error('compile failed');
    return Promise.resolve();
  }
  dispose() { this.calls.push('dispose'); }
  forceContextLoss() {
    this.calls.push('forceContextLoss');
    // A real loss dispatches asynchronously; dispatching synchronously here is
    // the harsher test of "listeners come off first".
    this.domElement.dispatchEvent(new Event('webglcontextlost'));
  }
}

// doMock, not mock: a hoisted factory would run before FakeRenderer exists. Every
// import below, three's addons included, sees the fake renderer and the real rest.
vi.doMock('three', async (importOriginal) => ({ ...(await importOriginal()), WebGLRenderer: FakeRenderer }));

const THREE = await import('three');
const { Engine } = await import('../../src/core/Engine.js');
const { Quality } = await import('../../src/core/Quality.js');
const { MuseumOutputPass } = await import('../../src/core/post/MuseumOutputPass.js');
const { MuseumGTAOPass } = await import('../../src/core/post/MuseumGTAOPass.js');
const { EXPOSURE, BLOOM } = await import('../../src/core/DisplayTransform.js');

/** A window with a settable DPR and media queries whose `change` the test fires. */
function fakeWindow(dpr) {
  const win = new EventTarget();
  win.devicePixelRatio = dpr;
  win.queries = [];
  win.matchMedia = (media) => {
    const q = new EventTarget();
    q.media = media;
    q.listeners = 0;
    const add = q.addEventListener.bind(q);
    const remove = q.removeEventListener.bind(q);
    q.addEventListener = (type, fn) => { q.listeners += 1; add(type, fn); };
    q.removeEventListener = (type, fn) => { q.listeners -= 1; remove(type, fn); };
    win.queries.push(q);
    return q;
  };
  return win;
}

let win;
let frames;
const flushFrames = () => {
  const pending = [...frames.values()];
  frames.clear();
  for (const fn of pending) fn(0);
};

beforeEach(() => {
  win = fakeWindow(2);
  frames = new Map();
  let nextFrame = 1;
  vi.stubGlobal('window', win);
  vi.stubGlobal('requestAnimationFrame', (fn) => { const id = nextFrame++; frames.set(id, fn); return id; });
  vi.stubGlobal('cancelAnimationFrame', (id) => { frames.delete(id); });
  // SMAAPass decodes its lookup textures through Image in its constructor.
  vi.stubGlobal('Image', class { constructor() { this.onload = null; } });
  FakeRenderer.compileThrows = false;
});

afterEach(() => { vi.unstubAllGlobals(); });

const container = (w = 1441, h = 901) => ({ clientWidth: w, clientHeight: h, appendChild: vi.fn() });
const make = (tier = 'medium', box = container()) => {
  const quality = new Quality(tier);
  const engine = new Engine({ container: box, quality });
  return { engine, quality, box, renderer: FakeRenderer.last };
};

describe('Engine — the composer renders at the canvas resolution', () => {
  it('composer targets equal the canvas, even when css x ratio is fractional', () => {
    // 1441 x 1.25 = 1801.25. three floors the canvas to 1801; EffectComposer's own
    // setPixelRatio would have asked for an 1801.25 px target beside it.
    const { engine, renderer } = make('medium');
    const canvas = renderer.domElement;
    expect([canvas.width, canvas.height]).toEqual([1801, 1126]);
    for (const rt of [engine.composer.readBuffer, engine.composer.writeBuffer]) {
      expect([rt.width, rt.height]).toEqual([canvas.width, canvas.height]);
    }
    expect(renderer.getPixelRatio()).toBe(1.25);
    engine.dispose();
  });

  it('follows the tier cap and the resolution scale, on the renderer and the composer alike', () => {
    const { engine, quality, renderer } = make('medium', container(1440, 900));
    // DPR 2 on MEDIUM at scale 0.8: min(2, 1.25) x 0.8 = 1.0.
    expect(engine.setResolutionScale(0.8)).toBe(true);
    expect(renderer.getPixelRatio()).toBeCloseTo(1.0, 12);
    expect([engine.composer.readBuffer.width, engine.composer.readBuffer.height]).toEqual([1440, 900]);

    quality.setTier('high');
    expect(renderer.getPixelRatio()).toBeCloseTo(1.6, 12);
    expect(engine.composer.readBuffer.width).toBe(renderer.domElement.width);
    expect(renderer.domElement.width).toBe(2304);

    quality.setTier('low');
    expect(renderer.getPixelRatio()).toBeCloseTo(0.8, 12);
    expect(engine.composer.readBuffer.width).toBe(1152);
    engine.dispose();
  });

  it('a repeated scale is a no-op', () => {
    const { engine } = make('medium');
    const onResize = vi.fn();
    engine.onResize.on(onResize);
    expect(engine.setResolutionScale(1)).toBe(false);
    expect(onResize).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('emits onResize with the css size and the applied ratio', () => {
    const { engine } = make('medium', container(1440, 900));
    const onResize = vi.fn();
    engine.onResize.on(onResize);
    engine.setResolutionScale(0.6);
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize.mock.calls[0][0]).toEqual({ width: 1440, height: 900, pixelRatio: 1.25 * 0.6 });
    engine.dispose();
  });

  it('keeps the camera aspect in step with the container', () => {
    const { engine } = make('medium', container(1200, 600));
    expect(engine.camera.aspect).toBe(2);
    engine.dispose();
  });
});

describe('Engine — AA and shadows per tier', () => {
  const enabled = (engine) => engine.composer.passes.filter((p) => p.enabled);

  it('LOW runs FXAA after the output pass, and no SMAA', () => {
    const { engine } = make('low');
    expect(engine.fxaaPass.enabled).toBe(true);
    expect(engine.smaaPass.enabled).toBe(false);
    expect(engine.bloomPass.enabled).toBe(false);
    const on = enabled(engine);
    expect(on.indexOf(engine.fxaaPass)).toBeGreaterThan(on.indexOf(engine.outputPass));
    // FXAA, not the output pass, is what reaches the screen.
    const passes = engine.composer.passes;
    expect(engine.composer.isLastEnabledPass(passes.indexOf(engine.fxaaPass))).toBe(true);
    engine.dispose();
  });

  it('MEDIUM and HIGH run SMAA before the output pass, and no FXAA', () => {
    for (const tier of ['medium', 'high']) {
      const { engine } = make(tier);
      expect(engine.smaaPass.enabled, tier).toBe(true);
      expect(engine.fxaaPass.enabled, tier).toBe(false);
      const passes = engine.composer.passes;
      expect(passes.indexOf(engine.smaaPass)).toBeLessThan(passes.indexOf(engine.outputPass));
      expect(engine.composer.isLastEnabledPass(passes.indexOf(engine.outputPass)), tier).toBe(true);
      engine.dispose();
    }
  });

  it('switches AA at runtime when the tier changes', () => {
    const { engine, quality } = make('medium');
    quality.setTier('low');
    expect([engine.smaaPass.enabled, engine.fxaaPass.enabled]).toEqual([false, true]);
    quality.setTier('high');
    expect([engine.smaaPass.enabled, engine.fxaaPass.enabled]).toEqual([true, false]);
    engine.dispose();
  });

  it('FXAA is told the device-pixel size it samples at', () => {
    const { engine, renderer } = make('low', container(800, 500));
    // LOW caps the ratio at 1.
    const res = engine.fxaaPass.material.uniforms.resolution.value;
    expect(res.x).toBeCloseTo(1 / renderer.domElement.width, 12);
    expect(res.y).toBeCloseTo(1 / renderer.domElement.height, 12);
    engine.dispose();
  });

  it('asks for PCFShadowMap explicitly, and shadows follow the tier', () => {
    // PCFSoft is deprecated in r185: three warns and swaps it on the first
    // shadow frame, which after a prewarm would recompile every program.
    const { engine, quality, renderer } = make('low');
    expect(renderer.shadowMap.type).toBe(THREE.PCFShadowMap);
    expect(renderer.shadowMap.enabled).toBe(false);
    quality.setTier('medium');
    expect(renderer.shadowMap.enabled).toBe(true);
    engine.dispose();
  });
});

describe('Engine — colour pipeline', () => {
  it('tone-maps with Neutral at the DisplayTransform exposure, in the museum output pass', () => {
    const { engine, renderer } = make('medium');
    expect(renderer.toneMapping).toBe(THREE.NeutralToneMapping);
    expect(renderer.toneMappingExposure).toBe(EXPOSURE);
    expect(engine.outputPass).toBeInstanceOf(MuseumOutputPass);
    expect(engine.composer.passes).toContain(engine.outputPass);
    engine.dispose();
  });

  it('blooms with the DisplayTransform constants, where UnrealBloomPass actually reads them', () => {
    const { engine } = make('high');
    const bloom = engine.bloomPass;
    // render() copies .threshold into the high-pass uniform every frame, so the
    // property is the one that counts; smoothWidth is never overwritten.
    expect(bloom.threshold).toBe(BLOOM.threshold);
    expect(bloom.highPassUniforms.smoothWidth.value).toBe(BLOOM.smooth);
    expect(bloom.strength).toBe(BLOOM.strength);
    expect(bloom.radius).toBe(BLOOM.radius);
    engine.dispose();
  });

  it('keeps the pass order render, bloom, SMAA, output, FXAA', () => {
    const { engine } = make('medium');
    expect(engine.composer.passes).toEqual([
      engine.renderPass, engine.bloomPass, engine.smaaPass, engine.outputPass, engine.fxaaPass,
    ]);
    engine.dispose();
  });
});

describe('Engine — GTAO on HIGH only', () => {
  it('LOW and MEDIUM never make the pass', () => {
    for (const tier of ['low', 'medium']) {
      const { engine } = make(tier);
      expect(engine.gtaoPass, tier).toBeNull();
      expect(engine.composer.passes.some((p) => p instanceof MuseumGTAOPass), tier).toBe(false);
      engine.dispose();
    }
  });

  it('HIGH inserts it straight after the RenderPass, at half the canvas', () => {
    const { engine, renderer } = make('high', container(1441, 901));
    expect(engine.gtaoPass).toBeInstanceOf(MuseumGTAOPass);
    expect(engine.gtaoPass.enabled).toBe(true);
    expect(engine.composer.passes).toEqual([
      engine.renderPass, engine.gtaoPass, engine.bloomPass, engine.smaaPass, engine.outputPass, engine.fxaaPass,
    ]);
    const canvas = renderer.domElement;
    expect([canvas.width, canvas.height]).toEqual([2882, 1802]);
    expect([engine.gtaoPass.width, engine.gtaoPass.height]).toEqual([1441, 901]);
    // And follows a resize, through the composer.
    engine.setResolutionScale(0.8);
    expect(engine.gtaoPass.width).toBe(Math.ceil(canvas.width / 2));
    engine.dispose();
  });

  it('is made once on first promotion, disabled on demotion, and re-enabled without a second insert', () => {
    const { engine, quality } = make('medium');
    quality.setTier('high');
    const pass = engine.gtaoPass;
    expect(pass).toBeInstanceOf(MuseumGTAOPass);
    expect(engine.composer.passes.indexOf(pass)).toBe(1);
    quality.setTier('medium');
    expect(engine.gtaoPass).toBe(pass);
    expect(pass.enabled).toBe(false);
    quality.setTier('low');
    expect(pass.enabled).toBe(false);
    quality.setTier('high');
    expect(engine.gtaoPass).toBe(pass);
    expect(pass.enabled).toBe(true);
    expect(engine.composer.passes.filter((p) => p instanceof MuseumGTAOPass)).toHaveLength(1);
    // The output pass still reaches the screen on HIGH.
    expect(engine.composer.isLastEnabledPass(engine.composer.passes.indexOf(engine.outputPass))).toBe(true);
    engine.dispose();
  });

  it('is disposed with the engine', () => {
    const { engine } = make('high');
    const dispose = vi.spyOn(engine.gtaoPass, 'dispose');
    engine.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('Engine — resize and device pixel ratio', () => {
  it('coalesces a burst of resize events into one resize per frame', () => {
    const box = container(1000, 600);
    const { engine } = make('medium', box);
    const onResize = vi.fn();
    engine.onResize.on(onResize);
    box.clientWidth = 1200;
    for (let i = 0; i < 5; i += 1) win.dispatchEvent(new Event('resize'));
    expect(onResize).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
    flushFrames();
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize.mock.calls[0][0].width).toBe(1200);
    engine.dispose();
  });

  it('follows a DPR change with no resize, and re-arms for the next one', () => {
    const { engine, renderer } = make('high', container(1000, 600));
    expect(renderer.getPixelRatio()).toBe(2);
    const first = win.queries.at(-1);
    expect(first.media).toBe('(resolution: 2dppx)');
    expect(first.listeners).toBe(1);

    // Dragged onto a 1x monitor.
    win.devicePixelRatio = 1;
    first.dispatchEvent(new Event('change'));
    expect(renderer.getPixelRatio()).toBe(1);
    expect(engine.composer.readBuffer.width).toBe(1000);
    expect(first.listeners).toBe(0);
    const second = win.queries.at(-1);
    expect(second.media).toBe('(resolution: 1dppx)');
    expect(second.listeners).toBe(1);

    // And back again, through the re-armed query.
    win.devicePixelRatio = 1.5;
    second.dispatchEvent(new Event('change'));
    expect(renderer.getPixelRatio()).toBe(1.5);
    expect(engine.composer.readBuffer.width).toBe(1500);
    engine.dispose();
  });

  it('survives a window with no matchMedia', () => {
    win.matchMedia = undefined;
    const { engine, renderer } = make('medium');
    expect(renderer.getPixelRatio()).toBe(1.25);
    engine.dispose();
  });
});

describe('Engine — context loss', () => {
  it('flags a lost context and announces it', () => {
    const { engine, renderer } = make('medium');
    const lost = vi.fn();
    engine.onContextLost.on(lost);
    expect(engine.contextLost).toBe(false);
    renderer.domElement.dispatchEvent(new Event('webglcontextlost'));
    expect(engine.contextLost).toBe(true);
    expect(lost).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('on restore clears the flag, re-applies the size, then announces it', () => {
    const { engine, renderer } = make('medium');
    const order = [];
    engine.onResize.on(() => order.push('resize'));
    engine.onContextRestored.on(() => order.push(`restored:${engine.contextLost}`));
    renderer.domElement.dispatchEvent(new Event('webglcontextlost'));
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    expect(engine.contextLost).toBe(false);
    expect(order).toEqual(['resize', 'restored:false']);
    engine.dispose();
  });
});

describe('Engine — prewarm', () => {
  it('compiles with the composer read buffer bound, restores the target, renders once, then restores visibility', async () => {
    const { engine, renderer } = make('medium');
    const order = [];
    const sentinel = { isSentinelTarget: true };
    renderer.setRenderTarget(sentinel);
    engine.composer.render = vi.fn(() => order.push('render'));
    await engine.prewarm({
      before: () => order.push('before'),
      after: () => order.push('after'),
    });
    expect(renderer.compiledAgainst).toEqual([engine.composer.readBuffer]);
    expect(renderer.getRenderTarget()).toBe(sentinel);
    expect(order).toEqual(['before', 'render', 'after']);
    engine.dispose();
  });

  it('restores visibility and the target even when compiling throws', async () => {
    const { engine, renderer } = make('medium');
    FakeRenderer.compileThrows = true;
    const after = vi.fn();
    engine.composer.render = vi.fn();
    await expect(engine.prewarm({ before: () => {}, after })).rejects.toThrow('compile failed');
    expect(after).toHaveBeenCalledTimes(1);
    expect(renderer.getRenderTarget()).toBeNull();
    expect(engine.composer.render).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('on HIGH also compiles the GTAO normal pass, every mesh wearing its material for that call only', async () => {
    const { engine, renderer } = make('high');
    const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    const hiddenPart = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    hiddenPart.visible = false;
    const screen = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    engine.scene.add(wall, hiddenPart, screen);
    const own = [wall.material, hiddenPart.material, screen.material];
    const normal = engine.gtaoPass.normalMaterial;
    const worn = [];
    renderer.compileAsync = function compileAsync() {
      this.compiledAgainst.push(this._target);
      worn.push([wall, hiddenPart, screen].map((m) => m.material === normal));
      return Promise.resolve();
    };
    engine.composer.render = vi.fn();
    await engine.prewarm();
    // The scene's own programs, then the normal pass's, both against the linear read buffer.
    expect(renderer.compiledAgainst).toEqual([engine.composer.readBuffer, engine.composer.readBuffer]);
    // Hidden meshes too (a sector shown later needs its variant); never the
    // unlit screen, which the pass never draws.
    expect(worn).toEqual([[false, false, false], [true, true, false]]);
    expect([wall.material, hiddenPart.material, screen.material]).toEqual(own);
    engine.dispose();
  });

  it('works with no hooks', async () => {
    const { engine } = make('low');
    engine.composer.render = vi.fn();
    await engine.prewarm();
    expect(engine.composer.render).toHaveBeenCalledTimes(1);
    engine.dispose();
  });
});

describe('Engine — recompile, for a tier change on screen', () => {
  it('compiles against the read buffer and restores visibility before the driver finishes, drawing nothing', async () => {
    const { engine, renderer } = make('medium');
    const order = [];
    let finish;
    renderer.compileAsync = function compileAsync() {
      this.compiledAgainst.push(this._target);
      order.push('compile');
      return new Promise((resolve) => { finish = resolve; });
    };
    engine.composer.render = vi.fn();
    const done = engine.recompile({
      before: () => order.push('before'),
      after: () => order.push('after'),
    });
    // All of it inside the call, before the next frame: the visitor never sees
    // a frame with every sector shown.
    expect(order).toEqual(['before', 'compile', 'after']);
    expect(renderer.compiledAgainst).toEqual([engine.composer.readBuffer]);
    expect(renderer.getRenderTarget()).toBeNull();

    let settled = false;
    done.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    await done;
    expect(engine.composer.render).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('after a promotion to HIGH also compiles the GTAO normal pass the boot never saw', async () => {
    const { engine, quality, renderer } = make('medium');
    expect(engine.gtaoPass).toBeFalsy();
    quality.setTier('high');
    await engine.recompile();
    expect(renderer.compiledAgainst).toEqual([engine.composer.readBuffer, engine.composer.readBuffer]);

    // Demoted, the disabled pass compiles nothing.
    renderer.compiledAgainst.length = 0;
    quality.setTier('medium');
    await engine.recompile();
    expect(renderer.compiledAgainst).toEqual([engine.composer.readBuffer]);
    engine.dispose();
  });

  it('turns a throw from compiling into a rejection, after restoring visibility and the target', async () => {
    const { engine, renderer } = make('medium');
    FakeRenderer.compileThrows = true;
    const after = vi.fn();
    const done = engine.recompile({ before: () => {}, after });
    expect(after).toHaveBeenCalledTimes(1);
    expect(renderer.getRenderTarget()).toBeNull();
    await expect(done).rejects.toThrow('compile failed');
    engine.dispose();
  });
});

describe('Engine — dispose', () => {
  it('takes every listener off before giving the context back', () => {
    const { engine, renderer, quality } = make('medium');
    const lost = vi.fn();
    engine.onContextLost.on(lost);
    const query = win.queries.at(-1);
    win.dispatchEvent(new Event('resize')); // leaves a resize frame pending

    engine.dispose();
    // forceContextLoss dispatched `webglcontextlost` synchronously; nothing heard it.
    expect(renderer.calls).toEqual(['dispose', 'forceContextLoss']);
    expect(lost).not.toHaveBeenCalled();
    expect(engine.contextLost).toBe(false);
    expect(query.listeners).toBe(0);
    expect(frames.size).toBe(0);
    expect(renderer.domElement.removed).toBe(true);

    // Nothing reaches the disposed engine any more.
    const onResize = vi.fn();
    engine.onResize.on(onResize);
    win.dispatchEvent(new Event('resize'));
    expect(frames.size).toBe(0);
    quality.setTier('high');
    expect(onResize).not.toHaveBeenCalled();
  });

  it('is safe to call twice', () => {
    const { engine, renderer } = make('low');
    engine.dispose();
    engine.dispose();
    expect(renderer.calls).toEqual(['dispose', 'forceContextLoss']);
  });
});
