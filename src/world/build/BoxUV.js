/**
 * World-metre UVs for the architecture's boxes, as data.
 *
 * `BoxGeometry` gives every face its own 0..1 UV square, whatever the face's
 * size. That was harmless while every wall was a flat colour, and it is wrong
 * the moment a texture or a baked AO map goes on: a 16 m wall and a 0.35 m jamb
 * would each stretch the whole texture across themselves, so concrete mottling
 * and oak planks would change scale from one segment to the next, and two wall
 * segments that meet at a door jamb would disagree about where the texture is.
 *
 * Projecting the vertex position instead, in metres, fixes both at once. A
 * texture's `repeat` then reads as "per metre" (1/2.4 for concrete, 1/0.6 for
 * oak), every face of every box samples the same continuous field, and the
 * per-room geometry can be merged into one mesh without any face's mapping
 * changing.
 *
 * The projection is chosen per vertex by the dominant axis of its normal:
 * - **Horizontal faces** (|n.y| largest):
 *   - `'plan'` maps (x, -z): a floor reads like a plan drawing. The north edge
 *     (z = -d/2) gets the largest v, and three's `flipY` upload puts canvas row
 *     0 at the top of the texture, so row 0 of a floor field is the north edge.
 *   - `'height'` maps (x + z, y): the top and bottom of a wall segment take the
 *     same v = y as its sides, so the wall's height ramp (darker at the base,
 *     darker under the ceiling) continues over its top edge instead of jumping.
 * - **East/west-facing faces** (|n.x| largest) map (z, y).
 * - **North/south-facing faces** map (x, y).
 *
 * Vertical faces always carry v = y, which is what lets a single 1-pixel-wide
 * height ramp serve as the AO map for every wall of a room.
 *
 * Pure: takes and returns flat arrays, no three.js.
 */

/**
 * @param {ArrayLike<number>|{array: ArrayLike<number>}} pos  xyz positions, flat (or a BufferAttribute)
 * @param {ArrayLike<number>|{array: ArrayLike<number>}} nrm  xyz normals, flat, same count
 * @param {{offset?: {x?: number, y?: number, z?: number}, horizontal?: 'plan'|'height'}} [options]
 *   `offset` is added to every position before projecting: the mesh's placement
 *   in the frame whose metres the UVs should follow (a room group's position, so
 *   two rooms' floors agree where they meet).
 * @returns {Float32Array} uv pairs, two per vertex
 */
export function projectBoxUVs(pos, nrm, { offset = {}, horizontal = 'plan' } = {}) {
  const p = pos?.array ?? pos;
  const n = nrm?.array ?? nrm;
  if (!p || !n) throw new Error('projectBoxUVs: positions and normals are required');
  if (p.length !== n.length || p.length % 3 !== 0) {
    throw new Error(`projectBoxUVs: ${p.length} position and ${n.length} normal components do not pair as xyz`);
  }
  if (horizontal !== 'plan' && horizontal !== 'height') {
    throw new Error(`projectBoxUVs: unknown horizontal mode "${horizontal}"`);
  }

  const ox = offset.x ?? 0;
  const oy = offset.y ?? 0;
  const oz = offset.z ?? 0;
  const count = p.length / 3;
  const uv = new Float32Array(count * 2);

  for (let i = 0; i < count; i += 1) {
    const x = p[i * 3] + ox;
    const y = p[i * 3 + 1] + oy;
    const z = p[i * 3 + 2] + oz;
    const ax = Math.abs(n[i * 3]);
    const ay = Math.abs(n[i * 3 + 1]);
    const az = Math.abs(n[i * 3 + 2]);

    let u;
    let v;
    // Ties go to y, then x. A box's normals are axis-aligned, so a tie only
    // arises on degenerate input; the order just has to be fixed.
    if (ay >= ax && ay >= az) {
      if (horizontal === 'plan') { u = x; v = -z; } else { u = x + z; v = y; }
    } else if (ax >= az) {
      u = z; v = y;
    } else {
      u = x; v = y;
    }
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  return uv;
}
