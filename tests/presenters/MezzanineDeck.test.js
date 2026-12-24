import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { deckGeometry, DECK_POSITION } from '../../src/world/wings/SoftwareArchitecture.js';
import { DECK_WIDTH, ROOM } from '../../src/world/wings/mezzanineGeometry.js';
import { SURFACE_REPEAT_PER_M, ROOM_UVS } from '../../src/world/build/Materials.js';

/**
 * The mezzanine deck is the one large floor built outside RoomBuilder. With
 * ROOM_UVS 'metres', `concreteFloor` repeats per metre, so the deck has to carry
 * world-metre UVs too or its 16 m top shows a third of one tile (48 m a tile).
 */
describe('the mezzanine deck', () => {
  it('maps its top in world plan metres, the field every room floor samples', () => {
    expect(ROOM_UVS).toBe('metres');
    const geometry = deckGeometry();
    const pos = geometry.getAttribute('position');
    const nrm = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const world = new THREE.Vector3();
    let uMin = Infinity; let uMax = -Infinity; let vMin = Infinity; let vMax = -Infinity;
    let tops = 0;
    for (let i = 0; i < pos.count; i += 1) {
      if (nrm.getY(i) < 0.99) continue;
      world.fromBufferAttribute(pos, i).add(DECK_POSITION);
      expect(uv.getX(i)).toBeCloseTo(world.x, 5);
      expect(uv.getY(i)).toBeCloseTo(-world.z, 5);
      uMin = Math.min(uMin, uv.getX(i)); uMax = Math.max(uMax, uv.getX(i));
      vMin = Math.min(vMin, uv.getY(i)); vMax = Math.max(vMax, uv.getY(i));
      tops += 1;
    }
    expect(tops).toBe(4);
    // Metres across and along, so the per-metre repeat gives the hall floor's
    // tile: 16 m / 3 m a tile is 5.3 tiles along the deck, not a third of one.
    expect(uMax - uMin).toBeCloseTo(DECK_WIDTH, 5);
    expect(vMax - vMin).toBeCloseTo(ROOM.size.z, 5);
    expect((vMax - vMin) * SURFACE_REPEAT_PER_M.concreteFloor).toBeCloseTo(ROOM.size.z / 3, 5);
    geometry.dispose();
  });
});
