import { describe, it, expect } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  TEXTURES, ENVIRONMENT, VISITOR, PROPS, allAssetPaths,
} from '../../src/core/assetManifest.js';

const PUBLIC = join(process.cwd(), 'public');

describe('asset manifest', () => {
  it('lists only base-relative paths, so a sub-path deploy finds them', () => {
    for (const path of allAssetPaths()) {
      expect(path.startsWith('/'), path).toBe(false);
      expect(/^https?:/.test(path), path).toBe(false);
    }
  });

  it('points at files that exist and are not empty', () => {
    for (const path of allAssetPaths()) {
      const file = join(PUBLIC, path);
      expect(existsSync(file), path).toBe(true);
      expect(statSync(file).size, path).toBeGreaterThan(1000);
    }
  });

  it('keeps every file small enough to ship', () => {
    // Per-file ceilings, not a wish: the largest texture is 441 kB, the largest
    // prop 809 kB, the visitor 1.07 MB and the HDRI 1.33 MB.
    const ceiling = (path) => {
      if (path.startsWith('textures/')) return 600_000;
      if (path.startsWith('env/')) return 1_600_000;
      if (path === VISITOR.path) return 1_500_000;
      return 1_000_000;
    };
    let total = 0;
    for (const path of allAssetPaths()) {
      const { size } = statSync(join(PUBLIC, path));
      total += size;
      expect(size, path).toBeLessThanOrEqual(ceiling(path));
    }
    expect(total).toBeLessThan(15_000_000);
  });

  it('gives every texture set a physical size and a normal map', () => {
    for (const [name, set] of Object.entries(TEXTURES)) {
      expect(set.metres, name).toBeGreaterThan(0);
      expect(typeof set.normal, name).toBe('string');
      expect(Boolean(set.arm) || Boolean(set.roughness), name).toBe(true);
    }
  });

  it('describes the visitor and the props well enough to place them unloaded', () => {
    expect(VISITOR.nativeHeight).toBeGreaterThan(1.5);
    expect(VISITOR.clips).toEqual(expect.arrayContaining([
      'Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Jump_Start', 'Jump_Loop', 'Jump_Land',
    ]));
    for (const [name, prop] of Object.entries(PROPS)) {
      expect(prop.size, name).toHaveLength(3);
      for (const v of prop.size) expect(v, name).toBeGreaterThan(0);
      expect(['floor', 'wall', 'ceiling'], name).toContain(prop.origin);
    }
    expect(Object.keys(ENVIRONMENT)).toContain('studio');
  });

  it('is frozen, so no module can quietly repoint an asset', () => {
    expect(Object.isFrozen(TEXTURES)).toBe(true);
    expect(Object.isFrozen(TEXTURES.oak)).toBe(true);
    expect(Object.isFrozen(PROPS)).toBe(true);
    expect(Object.isFrozen(VISITOR)).toBe(true);
  });
});
