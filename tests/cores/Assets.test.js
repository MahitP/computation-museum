import {
  describe, it, expect, vi, afterEach,
} from 'vitest';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Assets } from '../../src/core/Assets.js';

describe('Assets', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('loadGLTF', () => {
    it('rejects when the underlying loader rejects', async () => {
      vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('boom'));
      const assets = new Assets();

      await expect(assets.loadGLTF('/models/x.glb')).rejects.toThrow('boom');
    });

    it('retries a real load after a failure rather than staying poisoned', async () => {
      const gltf = { scene: {}, animations: [] };
      const spy = vi.spyOn(GLTFLoader.prototype, 'loadAsync')
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce(gltf);
      const assets = new Assets();

      await expect(assets.loadGLTF('/models/x.glb')).rejects.toThrow('boom');
      const result = await assets.loadGLTF('/models/x.glb');

      expect(result).toBe(gltf);
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('caches a successful load, calling the loader only once across two calls', async () => {
      const gltf = { scene: {}, animations: [] };
      const spy = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf);
      const assets = new Assets();

      const a = await assets.loadGLTF('/models/x.glb');
      const b = await assets.loadGLTF('/models/x.glb');

      expect(a).toBe(gltf);
      expect(b).toBe(gltf);
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  describe('loadFont', () => {
    it('rejects when the response is not ok', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 });
      vi.stubGlobal('fetch', fetchMock);
      const assets = new Assets();

      await expect(assets.loadFont('/fonts/x.woff')).rejects.toThrow('500');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('retries a real fetch after a failure rather than staying poisoned', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce({ ok: false, status: 500 })
        .mockResolvedValueOnce({ ok: true, status: 200 });
      vi.stubGlobal('fetch', fetchMock);
      const assets = new Assets();

      await expect(assets.loadFont('/fonts/x.woff')).rejects.toThrow('500');
      const url = await assets.loadFont('/fonts/x.woff');

      expect(url).toBe('/fonts/x.woff');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('caches a successful load, fetching only once across two calls', async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      vi.stubGlobal('fetch', fetchMock);
      const assets = new Assets();

      await assets.loadFont('/fonts/x.woff');
      await assets.loadFont('/fonts/x.woff');

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('progress', () => {
    it('never decreases across a two-wave load sequence', async () => {
      const gltf = { scene: {}, animations: [] };
      vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf);
      const assets = new Assets();

      const readings = [];
      const record = () => readings.push(assets.progress);

      record(); // nothing queued yet: reads as fully done (1)

      const wave1 = assets.loadGLTF('/models/a.glb');
      record(); // one load in flight: would naively read 0
      await wave1;
      record(); // wave 1 complete: 1

      const wave2 = assets.loadGLTF('/models/b.glb');
      record(); // starting wave 2 after wave 1 finished: would naively regress to 0.5
      await wave2;
      record(); // wave 2 complete: 1

      for (let i = 1; i < readings.length; i += 1) {
        expect(readings[i]).toBeGreaterThanOrEqual(readings[i - 1]);
      }
      expect(readings[readings.length - 1]).toBe(1);
    });
  });
});
