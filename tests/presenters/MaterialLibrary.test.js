import {
  describe, it, expect, vi, afterEach,
} from 'vitest';
import * as THREE from 'three';
import {
  MaterialLibrary, REFLECTIVE, ALIASES, AMBER_EMISSIVE_INTENSITY, PALETTE, ROOM_UVS, SURFACE_REPEAT_PER_M,
  FACE_REPEAT, FALLBACK_ROUGHNESS, ALBEDO_MEAN, tintFor,
} from '../../src/world/build/Materials.js';
import { TEXTURES } from '../../src/core/assetManifest.js';
import { Quality } from '../../src/core/Quality.js';
import { BLOOM, hexToLinear, luminance } from '../../src/core/DisplayTransform.js';
import { fakeSurfaceSets } from '../helpers/surfaceSets.js';

afterEach(() => { vi.unstubAllGlobals(); });

/** A stand-in for the RoomEnvironment PMREM: all the library looks at is identity. */
const pmrem = () => {
  const texture = new THREE.Texture();
  texture.mapping = THREE.CubeUVReflectionMapping;
  return texture;
};

describe('MaterialLibrary — reflection environment', () => {
  it('reflects on the metals, glass, amber, the screens and the character only', () => {
    expect([...REFLECTIVE].sort()).toEqual([
      'aluminum', 'amber', 'blackSteel', 'brass', 'brushedSteel', 'characterJoint', 'characterShell',
      'characterVisor', 'glass', 'screen',
    ]);
  });

  it('gives the studio map to reflective materials made before it arrives', () => {
    const library = new MaterialLibrary(null);
    const aluminum = library.get('aluminum');
    const version = aluminum.version;
    expect(aluminum.envMap).toBeNull();
    const env = pmrem();
    library.setReflectionEnvironment(env);
    expect(aluminum.envMap).toBe(env);
    // null to a texture is a program change, so the material says so.
    expect(aluminum.version).toBeGreaterThan(version);
  });

  it('and to the ones made after', () => {
    const library = new MaterialLibrary(null);
    const env = pmrem();
    library.setReflectionEnvironment(env);
    for (const name of REFLECTIVE) expect(library.get(name).envMap, name).toBe(env);
  });

  it('leaves the architecture on scene.environment', () => {
    const library = new MaterialLibrary(null);
    library.setReflectionEnvironment(pmrem());
    for (const name of [
      'plaster', 'concrete', 'concreteFloor', 'oak', 'oakFloor', 'walnut', 'fabric', 'graphite', 'darkTrim',
      'shadowGap', 'panel', 'amberEmissive', 'aluminumSatin',
    ]) {
      expect(library.get(name).envMap, name).toBeNull();
    }
  });

  it('and gives it to a reflective material\'s face-UV variant too', () => {
    const library = new MaterialLibrary(null);
    const env = pmrem();
    const before = library.withRepeat('brushedSteel', 1);
    library.setReflectionEnvironment(env);
    expect(before.envMap).toBe(env);
    expect(library.withRepeat('brushedSteel', 2).envMap).toBe(env);
    expect(library.withRepeat('walnut', 1).envMap).toBeNull();
  });

  it('re-points to a rebuilt map, and clears with null', () => {
    const library = new MaterialLibrary(null);
    const glass = library.get('glass');
    const first = pmrem();
    const second = pmrem();
    library.setReflectionEnvironment(first);
    library.setReflectionEnvironment(second);
    expect(glass.envMap).toBe(second);
    library.setReflectionEnvironment(null);
    expect(glass.envMap).toBeNull();
    expect(library.get('aluminum').envMap).toBeNull();
  });

  it('does not flag a material again for the map it already has', () => {
    const library = new MaterialLibrary(null);
    const env = pmrem();
    library.setReflectionEnvironment(env);
    const amber = library.get('amber');
    const version = amber.version;
    library.setReflectionEnvironment(env);
    expect(amber.version).toBe(version);
  });

  it('reflects at each material\'s own intensity, not the scene\'s 0.1', () => {
    const library = new MaterialLibrary(null);
    expect(library.get('aluminum').envMapIntensity).toBe(0.55);
    expect(library.get('glass').envMapIntensity).toBe(1);
    expect(library.get('amber').envMapIntensity).toBe(0.5);
    expect(library.get('characterShell').envMapIntensity).toBe(0.45);
    expect(library.get('characterJoint').envMapIntensity).toBe(0.9);
    expect(library.get('characterVisor').envMapIntensity).toBe(0.8);
    expect(library.get('brass').envMapIntensity).toBe(0.8);
    expect(library.get('screen').envMapIntensity).toBe(0.35);
  });

  it('keeps the brightest studio reflection in any metal under the bloom threshold', () => {
    // The studio is clamped to a radiance of 3 (Environment.js). A mirror-smooth
    // patch of each metal facing the brightest skylight reflects at most
    // 3 x its specular colour x its envMapIntensity.
    const library = new MaterialLibrary(null);
    for (const name of ['aluminum', 'brushedSteel', 'brass', 'blackSteel']) {
      const m = library.get(name);
      const specular = luminance([m.color.r, m.color.g, m.color.b]) * m.metalness + 0.04 * (1 - m.metalness);
      expect(3 * specular * m.envMapIntensity, name).toBeLessThan(BLOOM.threshold);
    }
  });

  it('never disposes the map, which the environment owns', () => {
    const library = new MaterialLibrary(null);
    const env = pmrem();
    const disposed = vi.fn();
    env.addEventListener('dispose', disposed);
    library.setReflectionEnvironment(env);
    library.get('aluminum');
    library.dispose();
    expect(disposed).not.toHaveBeenCalled();
  });
});

describe('MaterialLibrary — amber affordances', () => {
  it('drives the reveal strips past the bloom threshold with the exported constant', () => {
    const strip = new MaterialLibrary(null).get('amberEmissive');
    expect(AMBER_EMISSIVE_INTENSITY).toBe(2.4);
    expect(strip.emissiveIntensity).toBe(AMBER_EMISSIVE_INTENSITY);
    expect(strip.emissive.getHex()).toBe(PALETTE.amber);
    // The strip's own glow, before any light: past the high-pass's midpoint.
    const glow = luminance(hexToLinear(PALETTE.amber)) * AMBER_EMISSIVE_INTENSITY;
    expect(glow).toBeCloseTo(1.16, 2);
    expect(glow).toBeGreaterThanOrEqual(BLOOM.threshold + BLOOM.smooth / 2);
  });
});

describe('MaterialLibrary — metal, glass and the character', () => {
  it('makes aluminium nearly fully metallic, and keeps the old finish as aluminumSatin', () => {
    const library = new MaterialLibrary(null);
    const aluminum = library.get('aluminum');
    expect([aluminum.metalness, aluminum.roughness]).toEqual([0.9, 0.38]);
    // The pre-reflection aluminium exactly: the HelloWorld face's light-cyan text
    // would drop to about 2:1 over a studio reflection.
    const satin = library.get('aluminumSatin');
    expect(satin).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect([satin.metalness, satin.roughness, satin.color.getHex()]).toEqual([0.85, 0.34, PALETTE.aluminum]);
    expect(satin.envMapIntensity).toBe(1);
    library.setReflectionEnvironment(new THREE.Texture());
    expect(satin.envMap).toBeNull();
  });

  it('makes glass a physical pane that reflects and writes no depth', () => {
    const glass = new MaterialLibrary(null).get('glass');
    expect(glass).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect({
      roughness: glass.roughness,
      metalness: glass.metalness,
      ior: glass.ior,
      specularIntensity: glass.specularIntensity,
      transparent: glass.transparent,
      opacity: glass.opacity,
      depthWrite: glass.depthWrite,
      side: glass.side,
      transmission: glass.transmission,
    }).toEqual({
      roughness: 0.05,
      metalness: 0,
      ior: 1.5,
      specularIntensity: 1,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
      transmission: 0,
    });
    expect(glass.color.getHex()).toBe(PALETTE.glass);
  });

  it('gives the character porcelain and graphite of its own, none shared with the architecture', () => {
    const library = new MaterialLibrary(null);
    const shell = library.get('characterShell');
    const joint = library.get('characterJoint');
    const visor = library.get('characterVisor');
    expect(shell).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(visor).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(joint).toBeInstanceOf(THREE.MeshStandardMaterial);

    // The brief: a porcelain body, warm white, roughness 0.35 under a soft
    // clearcoat; graphite joints at roughness 0.5.
    expect(shell.color.getHex()).toBe(PALETTE.porcelain);
    expect([shell.roughness, shell.metalness, shell.clearcoat, shell.clearcoatRoughness]).toEqual([0.35, 0, 0.5, 0.3]);
    expect([joint.metalness, joint.roughness, joint.color.getHex()]).toEqual([0, 0.5, PALETTE.graphite]);
    expect([visor.metalness, visor.roughness, visor.clearcoat, visor.clearcoatRoughness, visor.color.getHex()])
      .toEqual([0.2, 0.25, 1, 0.08, PALETTE.darkTrim]);

    for (const m of [shell, joint, visor]) {
      for (const other of ['plaster', 'concrete', 'aluminum', 'graphite', 'darkTrim']) {
        expect(m).not.toBe(library.get(other));
      }
    }
    // The same two finishes by what they are.
    expect(library.get('porcelain')).toBe(shell);
    expect(library.get('jointGraphite')).toBe(joint);
  });

  it('makes the brief\'s flat finishes: black steel, graphite, brass, the shadow gap and screen glass', () => {
    const library = new MaterialLibrary(null);
    const steel = library.get('blackSteel');
    expect([steel.color.getHex(), steel.metalness, steel.roughness]).toEqual([0x1b1d20, 1, 0.45]);
    const graphite = library.get('graphite');
    expect([graphite.color.getHex(), graphite.metalness, graphite.roughness]).toEqual([0x24272b, 0, 0.6]);
    const brass = library.get('brass');
    expect([brass.color.getHex(), brass.metalness, brass.roughness]).toEqual([0xb08d57, 1, 0.35]);
    const gap = library.get('shadowGap');
    expect([gap.color.getHex(), gap.metalness, gap.roughness]).toEqual([PALETTE.shadow, 0, 1]);
    const screen = library.get('screen');
    expect(screen.color.getHex()).toBe(PALETTE.screen);
    expect(screen.transparent).toBe(false); // opaque gloss behind the text, never a pane over it
    expect(screen.roughness).toBeLessThan(0.3);
  });

  it('still answers every name the museum asked for before, and the new ones', () => {
    const library = new MaterialLibrary(null);
    for (const name of [
      'concrete', 'concreteFloor', 'oak', 'oakFloor', 'aluminum', 'aluminumSatin', 'glass', 'amber',
      'amberEmissive', 'darkTrim', 'panel', 'characterShell', 'characterJoint', 'characterVisor',
      'plaster', 'walnut', 'fabric', 'blackSteel', 'graphite', 'brushedSteel', 'brass', 'shadowGap', 'screen',
      'porcelain', 'jointGraphite',
    ]) {
      expect(library.get(name), name).toBeInstanceOf(THREE.Material);
    }
    expect(() => library.get('marble')).toThrow(/unknown material "marble"/);
  });

  it('answers darkTrim with the graphite itself: one finish, one program', () => {
    const library = new MaterialLibrary(null);
    expect(ALIASES.darkTrim).toBe('graphite');
    expect(library.get('darkTrim')).toBe(library.get('graphite'));
    // Darker than the colour the legends' contrast is checked against, so every
    // light-on-dark pair in Contrast.test.js only gains.
    expect(luminance(hexToLinear(PALETTE.graphite))).toBeLessThan(luminance(hexToLinear(PALETTE.darkTrim)));
  });
});

describe('MaterialLibrary — surfaces without texture sets', () => {
  it('falls back to flat materials at the palette colour, with no texture to leak', () => {
    const library = new MaterialLibrary(new Quality('medium'));
    const expected = {
      plaster: [PALETTE.plaster, 0.9],
      concrete: [PALETTE.concreteCast, 0.74],
      concreteFloor: [PALETTE.concretePolished, 0.46],
      oakFloor: [PALETTE.oakPale, 0.5],
      oak: [PALETTE.oakPale, 0.5],
      walnut: [PALETTE.walnut, 0.5],
      fabric: [PALETTE.fabric, 0.75],
      brushedSteel: [PALETTE.brushedSteel, 0.4],
    };
    for (const [name, [color, roughness]] of Object.entries(expected)) {
      const m = library.get(name);
      expect([m.map, m.normalMap, m.roughnessMap, m.aoMap], name).toEqual([null, null, null, null]);
      expect(m.color.getHex(), name).toBe(color);
      expect(m.roughness, name).toBe(roughness);
      expect(library.isTextured(name), name).toBe(false);
      if (name !== 'oak') expect(FALLBACK_ROUGHNESS[name], name).toBe(roughness);
    }
    expect(library.get('brushedSteel').metalness).toBe(1);
    expect(library.textures.size).toBe(0);
  });

  it('walks the brief\'s value ladder: plaster, then polished floor, then cast concrete, then walnut', () => {
    const lum = (hex) => luminance(hexToLinear(hex));
    expect(PALETTE.plaster).toBe(0xece8e0);
    expect(lum(PALETTE.plaster)).toBeGreaterThan(lum(PALETTE.concretePolished));
    expect(lum(PALETTE.concretePolished)).toBeGreaterThan(lum(PALETTE.concreteCast));
    // "A step darker than plaster", and enough of one that an alcove shell reads
    // as recessed before any light is counted.
    expect(lum(PALETTE.concreteCast) / lum(PALETTE.plaster)).toBeLessThan(0.5);
    expect(lum(PALETTE.concreteCast)).toBeGreaterThan(lum(PALETTE.walnut) * 5);
  });
});

describe('MaterialLibrary — textured surfaces', () => {
  const make = (quality = new Quality('medium')) => {
    const sets = fakeSurfaceSets();
    return { sets, library: new MaterialLibrary(quality, { textures: sets }) };
  };

  it('wears each set in the right colour space: albedo sRGB, normal and ARM as data', () => {
    const { library } = make();
    for (const name of ['concrete', 'concreteFloor', 'oakFloor', 'oak', 'walnut', 'fabric']) {
      const m = library.get(name);
      expect(library.isTextured(name), name).toBe(true);
      expect(m.map.colorSpace, name).toBe(THREE.SRGBColorSpace);
      expect(m.normalMap.colorSpace, name).toBe(THREE.NoColorSpace);
      for (const t of [m.map, m.normalMap, m.roughnessMap, m.aoMap].filter(Boolean)) {
        expect([t.wrapS, t.wrapT], name).toEqual([THREE.RepeatWrapping, THREE.RepeatWrapping]);
        expect(t.generateMipmaps, name).toBe(true);
        expect(t.minFilter, name).toBe(THREE.LinearMipmapLinearFilter);
      }
    }
    // Relief only: the palette is the colour.
    for (const name of ['plaster', 'brushedSteel']) {
      const m = library.get(name);
      expect(m.map, name).toBeNull();
      expect(m.normalMap.colorSpace, name).toBe(THREE.NoColorSpace);
      expect(m.roughnessMap.colorSpace, name).toBe(THREE.NoColorSpace);
    }
    expect(library.get('plaster').color.getHex()).toBe(PALETTE.plaster);
    expect(library.get('brushedSteel').color.getHex()).toBe(PALETTE.brushedSteel);
  });

  it('reads an ARM map where three looks: occlusion in R as aoMap, roughness in G, one texture for both', () => {
    const { library, sets } = make();
    for (const [name, set] of [['concrete', 'concreteCast'], ['concreteFloor', 'concreteFloor'], ['fabric', 'fabric'], ['plaster', 'plaster']]) {
      const m = library.get(name);
      expect(m.aoMap, name).toBe(m.roughnessMap);
      expect(m.aoMap.source, name).toBe(sets[set].arm.source);
      expect(m.aoMap.colorSpace, name).toBe(THREE.NoColorSpace);
      // No set is a metal with an ARM: metalness stays a number.
      expect([m.metalnessMap, m.metalness], name).toEqual([null, 0]);
    }
    // Walnut and steel ship a grey roughness map instead, and no occlusion.
    for (const [name, set] of [['walnut', 'walnut'], ['brushedSteel', 'brushedSteel']]) {
      const m = library.get(name);
      expect(m.aoMap, name).toBeNull();
      expect(m.roughnessMap.source, name).toBe(sets[set].roughness.source);
    }
    expect(library.get('brushedSteel').metalness).toBe(1);
  });

  it('leaves the oak\'s lacquer-gloss roughness map off, at a flat satin 0.5', () => {
    const { library } = make();
    for (const name of ['oak', 'oakFloor']) {
      const m = library.get(name);
      expect(m.roughnessMap, name).toBeNull();
      expect(m.roughness, name).toBe(0.5);
      expect(m.aoMap, name).toBeTruthy();
    }
  });

  it('polishes the hall floor to about 0.46 and leaves the rest at their maps', () => {
    const { library } = make();
    // The floor set's mean roughness is 0.54 (measured); 0.85 of it is 0.46.
    expect(library.get('concreteFloor').roughness).toBe(0.85);
    expect(0.54 * library.get('concreteFloor').roughness).toBeCloseTo(FALLBACK_ROUGHNESS.concreteFloor, 2);
    for (const name of ['plaster', 'concrete', 'walnut', 'fabric']) expect(library.get(name).roughness, name).toBe(1);
  });

  it('tiles per metre from each set\'s published size, on world-metre UVs', () => {
    const { library } = make();
    expect(ROOM_UVS).toBe('metres');
    expect(library.roomUVs).toBe('metres');
    const sizes = {
      plaster: 2.0, concrete: 2.71, concreteFloor: 3.0, oakFloor: 1.7, walnut: 1.0, fabric: 0.5, brushedSteel: 0.5,
    };
    for (const [name, metres] of Object.entries(sizes)) {
      const m = library.get(name);
      expect(SURFACE_REPEAT_PER_M[name], name).toBeCloseTo(1 / metres, 12);
      expect(library.repeatFor(name), name).toBeCloseTo(1 / metres, 12);
      for (const t of [m.map, m.normalMap, m.roughnessMap, m.aoMap].filter(Boolean)) {
        expect(t.repeat.x, name).toBeCloseTo(1 / metres, 12);
        expect(t.repeat.y, name).toBeCloseTo(1 / metres, 12);
      }
    }
    expect(TEXTURES.concreteCast.metres).toBe(2.71);
    expect(library.repeatFor('amber')).toBe(1);
  });

  it('cuts the prop oak from the floor oak\'s Source, one upload at two repeats', () => {
    const { library, sets } = make();
    const prop = library.get('oak');
    const floor = library.get('oakFloor');
    expect(prop).not.toBe(floor);
    expect(prop.map).not.toBe(floor.map);
    expect(prop.map.source).toBe(floor.map.source);
    expect(prop.map.source).toBe(sets.oak.albedo.source);
    expect(prop.normalMap.source).toBe(floor.normalMap.source);
    expect(prop.map.repeat.toArray()).toEqual([FACE_REPEAT.oakProp, FACE_REPEAT.oakProp]);
    expect(FACE_REPEAT.oakProp).toBe(0.6);
    expect(floor.map.repeat.x).toBeCloseTo(1 / 1.7, 12);
    // The set itself is never worn or changed: another library can share it.
    expect(sets.oak.albedo.repeat.toArray()).toEqual([1, 1]);
    expect(library.textures.has(sets.oak.albedo)).toBe(false);
  });

  it('tints each albedo so the surface averages its palette colour', () => {
    const { library } = make();
    for (const [name, set, token] of [
      ['concrete', 'concreteCast', PALETTE.concreteCast],
      ['concreteFloor', 'concreteFloor', PALETTE.concretePolished],
      ['oakFloor', 'oak', PALETTE.oakPale],
      ['walnut', 'walnut', PALETTE.walnut],
      ['fabric', 'fabric', PALETTE.fabric],
    ]) {
      const m = library.get(name);
      const target = new THREE.Color(token);
      const mean = ALBEDO_MEAN[set];
      expect(m.color.r * mean[0], name).toBeCloseTo(target.r, 9);
      expect(m.color.g * mean[1], name).toBeCloseTo(target.g, 9);
      expect(m.color.b * mean[2], name).toBeCloseTo(target.b, 9);
    }
    // The shipped floor albedo is a dark grey; the tint lifts it, linearly.
    expect(tintFor(PALETTE.concretePolished, ALBEDO_MEAN.concreteFloor).r).toBeGreaterThan(4);
  });

  it('cuts a face-UV variant of any tiling material, once per repeat', () => {
    const { library, sets } = make();
    const a = library.withRepeat('walnut', 1.5, 1);
    expect(a).toBe(library.withRepeat('walnut', 1.5, 1));
    expect(a).not.toBe(library.get('walnut'));
    expect(a.map.repeat.toArray()).toEqual([1.5, 1]);
    expect(a.normalMap.repeat.toArray()).toEqual([1.5, 1]);
    expect(a.map.source).toBe(sets.walnut.albedo.source);
    expect(library.withRepeat('walnut', 2)).not.toBe(a);
    expect(library.withRepeat('walnut', 2).map.repeat.toArray()).toEqual([2, 2]);
    expect(() => library.withRepeat('brass', 1)).toThrow(/not a tiling material/);
  });

  it('follows the tier\'s anisotropy on every texture it holds, re-uploading only on a change', () => {
    const quality = new Quality('medium');
    const { library } = make(quality);
    library.get('concrete');
    library.get('oak');
    const ao = new THREE.Texture();
    const clone = library.adopt(library.get('concrete').clone(), ao);
    expect(clone).toBeInstanceOf(THREE.MeshStandardMaterial);
    const textures = [...library.textures];
    expect(textures).toContain(ao);
    for (const t of textures) expect(t.anisotropy).toBe(8);

    const versions = textures.map((t) => t.version);
    quality.setTier('low');
    textures.forEach((t, i) => {
      expect(t.anisotropy).toBe(2);
      expect(t.version).toBeGreaterThan(versions[i]);
    });
    const again = textures.map((t) => t.version);
    // MEDIUM and HIGH share 8: medium -> high moves nothing.
    quality.setTier('medium');
    const atMedium = textures.map((t) => t.version);
    quality.setTier('high');
    textures.forEach((t, i) => {
      expect(t.anisotropy).toBe(8);
      expect(atMedium[i]).toBeGreaterThan(again[i]);
      expect(t.version).toBe(atMedium[i]);
    });
  });

  it('disposes what it cloned and adopted, never the sets, and stops listening', () => {
    const quality = new Quality('medium');
    const { library, sets } = make(quality);
    const prop = library.get('oak');
    library.get('concreteFloor');
    const variant = library.withRepeat('walnut', 1);
    const adopted = library.adopt(library.get('concrete').clone(), new THREE.Texture());
    const disposedTextures = vi.fn();
    const textures = [...library.textures];
    for (const t of textures) t.addEventListener('dispose', disposedTextures);
    const disposedMaterials = vi.fn();
    for (const m of [prop, variant, adopted]) m.addEventListener('dispose', disposedMaterials);
    const setDisposed = vi.fn();
    for (const set of Object.values(sets)) {
      for (const t of Object.values(set)) t.addEventListener?.('dispose', setDisposed);
    }

    library.dispose();
    // oak, concreteFloor, concrete and the walnut variant: albedo, normal and
    // one ARM or roughness each; the adopted aoMap.
    expect(textures).toHaveLength(13);
    expect(disposedTextures).toHaveBeenCalledTimes(13);
    expect(disposedMaterials).toHaveBeenCalledTimes(3);
    expect(setDisposed).not.toHaveBeenCalled();
    expect(library.textures.size).toBe(0);

    const anisotropy = textures.map((t) => t.anisotropy);
    quality.setTier('low');
    expect(textures.map((t) => t.anisotropy)).toEqual(anisotropy);
  });
});
