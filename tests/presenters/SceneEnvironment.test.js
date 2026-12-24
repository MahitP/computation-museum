import {
  describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';

/**
 * SceneEnvironment, with the two things node cannot do replaced: the PMREM
 * capture (a GPU render) and the 2D canvas. The fake canvas records every fill,
 * so the paint itself is under test, which is where the old double sRGB decode
 * lived. Everything else is real three: textures, fog, the scene, RoomEnvironment
 * and the material library.
 */

let THREE;

class FakePMREM {
  constructor(renderer) {
    this.renderer = renderer;
    this.disposed = false;
    this.captures = [];
    FakePMREM.instances.push(this);
  }

  fromEquirectangular(texture) {
    // The source is only good until the capture returns, so record what it was.
    this.captures.push({ kind: 'equirect', texture, image: texture.image, colorSpace: texture.colorSpace });
    return this._made(FakePMREM.target('gradient'));
  }

  fromScene(scene, sigma) {
    const glow = [];
    scene.traverse((o) => { if (o.isMesh && o.material.emissive?.getHex()) glow.push(o.material.emissiveIntensity); });
    this.captures.push({ kind: 'scene', scene, sigma, glow });
    return this._made(FakePMREM.target('room'));
  }

  /** A real PMREM renders into its target, which puts it in the renderer's properties. */
  _made(target) {
    this.renderer.known?.add(target);
    return target;
  }

  dispose() { this.disposed = true; }

  static target(name) {
    const texture = new THREE.Texture();
    texture.name = name;
    texture.mapping = THREE.CubeUVReflectionMapping;
    const target = { texture, disposed: false };
    target.dispose = vi.fn(() => { target.disposed = true; });
    return target;
  }
}
FakePMREM.instances = [];

vi.doMock('three', async (importOriginal) => ({ ...(await importOriginal()), PMREMGenerator: FakePMREM }));

THREE = await import('three');
const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
const {
  SceneEnvironment, ENVIRONMENT_INTENSITY, ROOM_ENVIRONMENT_BLUR, STUDIO_LIGHT_SCALE,
  dimStudioLights, gradientStops, skyStops, gradientCss, fogColor, FOG, SKY_INTENSITY,
  prepareStudio, STUDIO_MAX_RADIANCE,
} = await import('../../src/world/build/Environment.js');
const { MaterialLibrary } = await import('../../src/world/build/Materials.js');

let canvases;
const fakeCanvas = () => {
  const fills = [];
  const ctx = {
    fillStyle: '#000000',
    fillRect(x, y, w, h) { fills.push({ style: this.fillStyle, x, y, w, h }); },
  };
  const canvas = { width: 300, height: 150, fills, getContext: (type) => (type === '2d' ? ctx : null) };
  canvases.push(canvas);
  return canvas;
};

beforeEach(() => {
  canvases = [];
  FakePMREM.instances = [];
  vi.stubGlobal('document', { createElement: (tag) => (tag === 'canvas' ? fakeCanvas() : null) });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const renderer = { isFakeRenderer: true };
const make = (materials = new MaterialLibrary(null)) => {
  const scene = new THREE.Scene();
  const environment = new SceneEnvironment({ renderer, scene, materials });
  return { scene, environment, materials, pmrem: FakePMREM.instances.at(-1) };
};

describe('SceneEnvironment — what it puts on the scene', () => {
  it('lights with the gradient PMREM at 0.1, and reflects the studio PMREM in the metal', () => {
    const { scene, environment, materials, pmrem } = make();
    expect(pmrem.renderer).toBe(renderer);
    expect(scene.environment).toBe(environment.environmentTexture);
    expect(scene.environment.name).toBe('gradient');
    expect(scene.environmentIntensity).toBe(ENVIRONMENT_INTENSITY);
    expect(ENVIRONMENT_INTENSITY).toBe(0.1);

    const reflection = environment.reflectionTexture;
    expect(reflection.name).toBe('room');
    expect(reflection.mapping).toBe(THREE.CubeUVReflectionMapping);
    expect(materials.get('aluminum').envMap).toBe(reflection);
    expect(materials.get('glass').envMap).toBe(reflection);
    expect(materials.get('concrete').envMap).toBeNull();
  });

  it('captures three\'s RoomEnvironment, slightly blurred, and frees it after', () => {
    const dispose = vi.spyOn(RoomEnvironment.prototype, 'dispose');
    const { pmrem } = make();
    const capture = pmrem.captures.find((c) => c.kind === 'scene');
    expect(capture.scene).toBeInstanceOf(RoomEnvironment);
    expect(capture.sigma).toBe(ROOM_ENVIRONMENT_BLUR);
    expect(ROOM_ENVIRONMENT_BLUR).toBe(0.04);
    expect(dispose.mock.contexts).toEqual([capture.scene]);
  });

  it('captures the studio with its softboxes dimmed, so metal facing one does not glow', () => {
    const { pmrem } = make();
    const { glow } = pmrem.captures.find((c) => c.kind === 'scene');
    // three 0.185's six softboxes, at 8%. A different count means the studio
    // changed shape upstream, and the measurements behind the scale no longer hold.
    expect(STUDIO_LIGHT_SCALE).toBe(0.08);
    expect(glow).toHaveLength(6);
    const stock = [50, 50, 17, 43, 20, 100];
    glow.forEach((v, i) => expect(v).toBeCloseTo(stock[i] * STUDIO_LIGHT_SCALE, 9));
  });

  it('frees the generator and the gradient source once both captures are made', () => {
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose');
    const { pmrem, environment } = make();
    expect(pmrem.disposed).toBe(true);
    const source = pmrem.captures.find((c) => c.kind === 'equirect');
    expect(source.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(source.texture.mapping).toBe(THREE.EquirectangularReflectionMapping);
    expect(dispose.mock.contexts).toContain(source.texture);
    // The sky is still on screen; it is not one of them.
    expect(dispose.mock.contexts).not.toContain(environment.sky);
    expect(FakePMREM.instances).toHaveLength(1);
  });

  it('shows the sky itself, unblurred, at SKY_INTENSITY', () => {
    const { scene, environment } = make();
    const sky = scene.background;
    expect(sky).toBe(environment.sky);
    expect(sky).toBeInstanceOf(THREE.CanvasTexture);
    expect(sky.mapping).toBe(THREE.EquirectangularReflectionMapping);
    expect(sky.colorSpace).toBe(THREE.SRGBColorSpace);
    expect([sky.image.width, sky.image.height]).toEqual([512, 256]);
    expect(scene.backgroundIntensity).toBe(SKY_INTENSITY);
    expect(scene.backgroundBlurriness).toBe(0);
  });

  it('fogs in the horizon band\'s colour, from 20 m to 72 m', () => {
    const { scene } = make();
    expect(scene.fog).toBeInstanceOf(THREE.Fog);
    expect(scene.fog.color.getHexString()).toBe('8b8984');
    expect(scene.fog.color.equals(fogColor())).toBe(true);
    expect([scene.fog.near, scene.fog.far]).toEqual([FOG.near, FOG.far]);
  });
});

describe('dimStudioLights', () => {
  it('scales only the six emissive softboxes of three\'s RoomEnvironment', () => {
    const room = new RoomEnvironment();
    const lit = [];
    const unlit = [];
    room.traverse((o) => {
      if (!o.isMesh) return;
      (o.material.emissive?.getHex() ? lit : unlit).push(o.material);
    });
    const before = unlit.map((mat) => mat.emissiveIntensity);
    expect(dimStudioLights(room, 0.5)).toBe(6);
    expect(lit.map((mat) => mat.emissiveIntensity)).toEqual([25, 25, 8.5, 21.5, 10, 50]);
    expect(unlit.map((mat) => mat.emissiveIntensity)).toEqual(before);
    room.dispose();
  });
});

describe('SceneEnvironment — the paint', () => {
  const rows = (canvas) => canvas.fills.map((f) => f.style);
  const expectRows = (canvas, stops) => {
    expect(canvas.fills).toHaveLength(canvas.height);
    canvas.fills.forEach((f, y) => {
      expect([f.x, f.y, f.w, f.h]).toEqual([0, y, canvas.width, 1]);
      expect(f.style).toBe(gradientCss(stops, y / (canvas.height - 1)));
    });
  };

  it('paints the gradient as authored sRGB hex, one full row at a time', () => {
    const { pmrem } = make();
    const canvas = pmrem.captures.find((c) => c.kind === 'equirect').image;
    expect([canvas.width, canvas.height]).toEqual([256, 128]);
    expectRows(canvas, gradientStops());
    // The sky stop as authored, not the navy rgb(27, 70, 100) of the old paint.
    expect(rows(canvas)[0]).toBe('#5b8fa8');
  });

  it('paints the sky from skyStops, with the haze band flat across the horizon', () => {
    const { environment } = make();
    const canvas = environment.sky.image;
    expectRows(canvas, skyStops());
    const band = new Set(rows(canvas).slice(Math.ceil(0.44 * 255), Math.floor(0.62 * 255) + 1));
    expect([...band]).toEqual(['#777571']);
  });
});

describe('SceneEnvironment — rebuild', () => {
  it('makes both PMREMs again, frees the old ones, and re-points scene and materials', () => {
    const { scene, environment, materials } = make();
    const oldEnv = environment.environmentTexture;
    const oldRoom = environment.reflectionTexture;
    const oldTargets = [environment._gradientTarget, environment._roomTarget];
    const { sky, fog } = environment;

    environment.rebuild();

    expect(FakePMREM.instances).toHaveLength(2);
    expect(oldTargets.every((t) => t.disposed)).toBe(true);
    expect(environment.environmentTexture).not.toBe(oldEnv);
    expect(environment.reflectionTexture).not.toBe(oldRoom);
    expect(scene.environment).toBe(environment.environmentTexture);
    expect(scene.environmentIntensity).toBe(ENVIRONMENT_INTENSITY);
    expect(materials.get('aluminum').envMap).toBe(environment.reflectionTexture);
    // The sky and fog survive a lost context on their own.
    expect(scene.background).toBe(sky);
    expect(scene.fog).toBe(fog);
    expect(canvases).toHaveLength(3); // gradient, sky, and one new gradient
  });
});

describe('SceneEnvironment — rebuild after a lost context', () => {
  /**
   * A renderer double with the one part of three's state that decides it: the
   * properties map, which a restored context starts afresh. Only targets rendered
   * into since then are in it.
   */
  const contextRenderer = () => {
    const r = { known: new WeakSet() };
    r.properties = { has: (o) => r.known.has(o) };
    r.restore = () => { r.known = new WeakSet(); };
    return r;
  };

  const build = (r) => {
    const scene = new THREE.Scene();
    const materials = new MaterialLibrary(null);
    const environment = new SceneEnvironment({ renderer: r, scene, materials });
    return { scene, materials, environment };
  };

  it('drops the maps the lost context took with it, without disposing them', () => {
    // Disposing one makes three delete GL objects from the old context, which
    // WebGL rejects with INVALID_OPERATION, once per object.
    const r = contextRenderer();
    const { scene, materials, environment } = build(r);
    const old = [environment._gradientTarget, environment._roomTarget];

    r.restore();
    environment.rebuild();

    for (const target of old) expect(target.dispose).not.toHaveBeenCalled();
    expect(old).not.toContain(environment._gradientTarget);
    expect(old).not.toContain(environment._roomTarget);
    expect(scene.environment).toBe(environment.environmentTexture);
    expect(materials.get('aluminum').envMap).toBe(environment.reflectionTexture);
  });

  it('still frees maps made in the context that is live', () => {
    const r = contextRenderer();
    const { environment } = build(r);
    const first = [environment._gradientTarget, environment._roomTarget];
    environment.rebuild();
    for (const target of first) expect(target.dispose).toHaveBeenCalledTimes(1);

    r.restore();
    environment.rebuild();
    const live = [environment._gradientTarget, environment._roomTarget];
    environment.dispose();
    for (const target of live) expect(target.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('SceneEnvironment — dispose', () => {
  it('frees the PMREMs and the sky, and takes its properties back off the scene', () => {
    const { scene, environment, materials } = make();
    const targets = [environment._gradientTarget, environment._roomTarget];
    const skyDisposed = vi.fn();
    environment.sky.addEventListener('dispose', skyDisposed);
    const aluminum = materials.get('aluminum');

    environment.dispose();

    expect(targets.every((t) => t.disposed)).toBe(true);
    expect(skyDisposed).toHaveBeenCalledTimes(1);
    expect(scene.environment).toBeNull();
    expect(scene.background).toBeNull();
    expect(scene.fog).toBeNull();
    expect(aluminum.envMap).toBeNull();
  });

  it('is safe twice, and a rebuild after it does nothing', () => {
    const { environment } = make();
    environment.dispose();
    environment.dispose();
    environment.rebuild();
    expect(FakePMREM.instances).toHaveLength(1);
    expect(environment.environmentTexture).toBeNull();
  });

  it('leaves alone whatever someone else has put on the scene since', () => {
    const { scene, environment } = make();
    const fog = new THREE.FogExp2(0x000000, 0.1);
    const background = new THREE.Color(0x123456);
    scene.fog = fog;
    scene.background = background;
    environment.dispose();
    expect(scene.fog).toBe(fog);
    expect(scene.background).toBe(background);
  });

  it('works without a material library', () => {
    const scene = new THREE.Scene();
    const environment = new SceneEnvironment({ renderer, scene });
    expect(scene.environment).toBe(environment.environmentTexture);
    expect(() => environment.rebuild()).not.toThrow();
    expect(() => environment.dispose()).not.toThrow();
  });
});

describe('prepareStudio', () => {
  /** What Assets.loadHDR resolves to: a float DataTexture, RGBA. */
  const hdr = (values) => {
    const data = new Float32Array(values.flatMap((v) => [v, v * 0.5, v * 2, 1]));
    const t = new THREE.DataTexture(data, values.length, 1, THREE.RGBAFormat, THREE.FloatType);
    t.flipY = true;
    return t;
  };

  it('clamps every channel to STUDIO_MAX_RADIANCE and packs half floats for PMREM', () => {
    expect(STUDIO_MAX_RADIANCE).toBe(3);
    const source = hdr([0.5, 2, 6.8]);
    const studio = prepareStudio(source);
    expect(studio).not.toBe(source);
    expect(studio.type).toBe(THREE.HalfFloatType);
    expect(studio.mapping).toBe(THREE.EquirectangularReflectionMapping);
    expect(studio.colorSpace).toBe(THREE.LinearSRGBColorSpace);
    expect(studio.flipY).toBe(true);
    const values = Array.from(studio.image.data, (h) => THREE.DataUtils.fromHalfFloat(h));
    // [r, g, b, a] per texel, g = v / 2 and b = 2 v before the clamp.
    expect(values.slice(0, 4)).toEqual([0.5, 0.25, 1, 1]);
    expect(values.slice(4, 8)).toEqual([2, 1, 3, 1]);
    expect(values.slice(8, 12)).toEqual([3, 3, 3, 1]);
    // The source is left alone.
    expect(source.image.data[8]).toBeCloseTo(6.8, 5);
  });
});

describe('SceneEnvironment — with the studio HDRI', () => {
  const studioTexture = () => prepareStudio({
    image: { data: new Float32Array(16 * 8 * 4).fill(0.5), width: 16, height: 8 }, flipY: true,
  });

  const makeStudio = () => {
    const scene = new THREE.Scene();
    const materials = new MaterialLibrary(null);
    const studio = studioTexture();
    const environment = new SceneEnvironment({ renderer, scene, materials, studio });
    return { scene, materials, studio, environment, pmrem: FakePMREM.instances.at(-1) };
  };

  it('captures the HDRI once and uses it for the ambient and the reflections both', () => {
    const roomDispose = vi.spyOn(RoomEnvironment.prototype, 'dispose');
    const { scene, materials, studio, environment, pmrem } = makeStudio();
    expect(pmrem.captures).toHaveLength(1);
    expect(pmrem.captures[0].kind).toBe('equirect');
    expect(pmrem.captures[0].texture).toBe(studio);
    // No procedural studio is built at all.
    expect(roomDispose).not.toHaveBeenCalled();
    expect(pmrem.disposed).toBe(true);

    expect(scene.environment).toBe(environment.reflectionTexture);
    expect(environment.environmentTexture).toBe(environment.reflectionTexture);
    expect(scene.environmentIntensity).toBe(ENVIRONMENT_INTENSITY);
    expect(materials.get('brushedSteel').envMap).toBe(environment.reflectionTexture);
    expect(materials.get('plaster').envMap).toBeNull();
    // The sky and the fog are the same as without it.
    expect(scene.background).toBe(environment.sky);
    expect(scene.fog.color.getHexString()).toBe('8b8984');
  });

  it('rebuilds from the texture it kept, freeing the old capture, and disposes the studio last', () => {
    const { scene, studio, environment } = makeStudio();
    const first = environment._roomTarget;
    const studioDisposed = vi.fn();
    studio.addEventListener('dispose', studioDisposed);

    environment.rebuild();
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(FakePMREM.instances.at(-1).captures[0].texture).toBe(studio);
    expect(scene.environment).toBe(environment._roomTarget.texture);
    expect(studioDisposed).not.toHaveBeenCalled();

    const second = environment._roomTarget;
    environment.dispose();
    expect(second.dispose).toHaveBeenCalledTimes(1);
    expect(studioDisposed).toHaveBeenCalledTimes(1);
    expect(scene.environment).toBeNull();
  });
});
