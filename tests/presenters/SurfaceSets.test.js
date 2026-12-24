import {
  describe, it, expect, vi, afterEach,
} from 'vitest';
import * as THREE from 'three';
import {
  loadSurfaceSets, configureSurfaceTexture, surfaceFileCount,
} from '../../src/world/build/SurfaceSets.js';
import { TEXTURES } from '../../src/core/assetManifest.js';

afterEach(() => { vi.restoreAllMocks(); });

/** An Assets double: every URL resolves to its own texture, unless listed as failing. */
const fakeAssets = (failing = []) => {
  const requested = [];
  return {
    requested,
    loadTexture: vi.fn(async (url) => {
      requested.push(url);
      if (failing.some((part) => url.includes(part))) throw new Error(`404 ${url}`);
      const texture = new THREE.Texture();
      texture.name = url;
      return texture;
    }),
  };
};

describe('configureSurfaceTexture', () => {
  it('tags albedo as sRGB and every other map as data', () => {
    expect(configureSurfaceTexture(new THREE.Texture(), 'albedo').colorSpace).toBe(THREE.SRGBColorSpace);
    for (const key of ['normal', 'arm', 'roughness']) {
      expect(configureSurfaceTexture(new THREE.Texture(), key).colorSpace, key).toBe(THREE.NoColorSpace);
    }
  });

  it('tiles both ways, with mipmaps and trilinear filtering', () => {
    const t = configureSurfaceTexture(new THREE.Texture(), 'normal');
    expect([t.wrapS, t.wrapT]).toEqual([THREE.RepeatWrapping, THREE.RepeatWrapping]);
    expect(t.generateMipmaps).toBe(true);
    expect(t.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(t.magFilter).toBe(THREE.LinearFilter);
  });
});

describe('loadSurfaceSets', () => {
  it('loads every file of every set through assetUrl, and keeps each set\'s size', async () => {
    const assets = fakeAssets();
    const sets = await loadSurfaceSets(assets, { url: (path) => `/base/${path}` });
    expect(Object.keys(sets).sort()).toEqual(Object.keys(TEXTURES).sort());
    expect(assets.loadTexture).toHaveBeenCalledTimes(surfaceFileCount());
    expect(surfaceFileCount()).toBe(19);
    for (const url of assets.requested) expect(url.startsWith('/base/textures/')).toBe(true);

    expect(sets.oak.metres).toBe(1.7);
    expect(sets.oak.albedo.name).toBe('/base/textures/oak/albedo.webp');
    expect(sets.oak.albedo.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(sets.oak.arm.colorSpace).toBe(THREE.NoColorSpace);
    // Relief only, on purpose.
    expect(sets.plaster.albedo).toBeUndefined();
    expect(sets.brushedSteel.albedo).toBeUndefined();
    expect(sets.walnut.roughness.colorSpace).toBe(THREE.NoColorSpace);
    expect(sets.walnut.arm).toBeUndefined();
  });

  it('leaves out a set with a file that failed, warns, and never rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sets = await loadSurfaceSets(fakeAssets(['walnut/normal']), { url: (path) => path });
    expect(sets.walnut).toBeUndefined();
    expect(Object.keys(sets)).toHaveLength(Object.keys(TEXTURES).length - 1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/walnut/);
  });
});
