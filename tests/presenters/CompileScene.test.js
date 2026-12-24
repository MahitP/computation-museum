import { describe, it, expect, vi } from 'vitest';
import { compileScene } from '../../src/core/compileScene.js';

/**
 * The prewarm's compile, which picks the call that matches what the browser can
 * do. three's `extensions.get` logs a `THREE.` warning when the extension is
 * missing, and compileAsync calls it, so where the extension is absent the
 * warning never comes from here.
 */

const scene = { isScene: true };
const camera = { isCamera: true };

/** A renderer double. `parallel` decides what `extensions.has` reports. */
function renderer({ parallel } = {}) {
  const r = {
    compile: vi.fn(),
    compileAsync: vi.fn(() => Promise.resolve('async')),
  };
  if (parallel !== undefined) {
    r.extensions = {
      has: vi.fn((name) => (name === 'KHR_parallel_shader_compile' ? parallel : true)),
      // three's warning lookup; nothing here may call it.
      get: vi.fn(() => { throw new Error('extensions.get would log a THREE. warning'); }),
    };
  }
  return r;
}

describe('compileScene', () => {
  it('compiles synchronously and asks three nothing where KHR_parallel_shader_compile is missing', async () => {
    const r = renderer({ parallel: false });
    const done = compileScene(r, scene, camera);
    // compile() has already run when the call returns, so a caller can restore
    // its render target or materials straight away.
    expect(r.compile).toHaveBeenCalledWith(scene, camera);
    expect(r.compileAsync).not.toHaveBeenCalled();
    expect(r.extensions.get).not.toHaveBeenCalled();
    await expect(done).resolves.toBe(scene);
  });

  it('waits on the driver through compileAsync where the extension is there', async () => {
    const r = renderer({ parallel: true });
    await expect(compileScene(r, scene, camera)).resolves.toBe('async');
    expect(r.compileAsync).toHaveBeenCalledWith(scene, camera);
    expect(r.compile).not.toHaveBeenCalled();
  });

  it('keeps compileAsync for a renderer that cannot say', async () => {
    const r = renderer();
    await expect(compileScene(r, scene, camera)).resolves.toBe('async');
    expect(r.compileAsync).toHaveBeenCalledTimes(1);
    expect(r.compile).not.toHaveBeenCalled();
  });

  it('throws a compile failure synchronously, as compileAsync does', () => {
    const r = renderer({ parallel: false });
    r.compile = () => { throw new Error('no context'); };
    expect(() => compileScene(r, scene, camera)).toThrow('no context');
  });
});
