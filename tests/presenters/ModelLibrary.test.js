import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { ModelLibrary, fitModel } from '../../src/world/build/ModelLibrary.js';
import { PROPS } from '../../src/core/assetManifest.js';

/** A two-part stand-in for a loaded GLB, 1.54 x 0.535 x 0.538 like the bench. */
const fakeAssets = () => ({
  loadGLTF: vi.fn(async () => {
    const scene = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.1, 0.538).translate(0, 0.485, 0), new THREE.MeshStandardMaterial());
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.435, 0.05).translate(0, 0.2175, 0), new THREE.MeshStandardMaterial());
    scene.add(seat, leg);
    return { scene };
  }),
});

describe('ModelLibrary', () => {
  it('loads a prop once, through its URL, and hands out clones sharing geometry and materials', async () => {
    const assets = fakeAssets();
    const models = new ModelLibrary(assets, { url: (p) => `/base/${p}` });
    const [a, b] = await Promise.all([models.instance('bench'), models.instance('bench')]);
    expect(assets.loadGLTF).toHaveBeenCalledTimes(1);
    expect(assets.loadGLTF).toHaveBeenCalledWith(`/base/${PROPS.bench.path}`);
    expect(a).not.toBe(b);
    expect(a.children[0]).not.toBe(b.children[0]);
    expect(a.children[0].geometry).toBe(b.children[0].geometry);
    expect(a.children[0].material).toBe(b.children[0].material);
    expect(a.name).toBe('prop:bench');
  });

  it('sets shadow flags on every mesh', async () => {
    const models = new ModelLibrary(fakeAssets(), { url: (p) => p });
    const lit = await models.instance('bench');
    lit.traverse((n) => { if (n.isMesh) expect([n.castShadow, n.receiveShadow]).toEqual([true, true]); });
    const flat = await models.instance('bench', { castShadow: false });
    flat.traverse((n) => { if (n.isMesh) expect(n.castShadow).toBe(false); });
  });

  it('fits a model to one target dimension, uniformly, about its origin', async () => {
    const models = new ModelLibrary(fakeAssets(), { url: (p) => p });
    const bench = await models.instance('bench', { fit: { width: 1.2 } });
    const size = new THREE.Box3().setFromObject(bench).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(1.2, 6);
    expect(size.y).toBeCloseTo(0.535 * (1.2 / 1.54), 6);
    // Still standing on the floor.
    expect(new THREE.Box3().setFromObject(bench).min.y).toBeCloseTo(0, 6);
    expect(fitModel(new THREE.Group(), { height: 1 })).toBe(1);
  });

  it('retries after a failed load, and disposes what it loaded', async () => {
    const assets = fakeAssets();
    assets.loadGLTF.mockRejectedValueOnce(new Error('404'));
    const models = new ModelLibrary(assets, { url: (p) => p });
    await expect(models.instance('bench')).rejects.toThrow('404');
    const bench = await models.instance('bench');
    const disposed = vi.fn();
    bench.children[0].geometry.addEventListener('dispose', disposed);
    bench.children[0].material.addEventListener('dispose', disposed);
    await models.dispose();
    expect(disposed).toHaveBeenCalledTimes(2);
  });
});
