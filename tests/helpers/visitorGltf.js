import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VISITOR } from '../../src/core/assetManifest.js';

/**
 * The real visitor.glb, parsed in Node by three's own GLTFLoader.
 *
 * The GLB embeds everything and has no textures, so `GLTFLoader.parse` on the
 * file's bytes works under vitest's node environment, and Character.create can
 * run on the real model and its real clips. Earlier integration tests believed
 * it could not, which is why nothing once tested the model against the capsule,
 * and why a figure that faced backwards and one buried to the neck both passed
 * the suite.
 *
 * Returns a **fresh parse** on every call. The loader builds a new scene graph
 * each time, and the tests mutate it (scale, position, a mixer driving its
 * bones), so a cached instance would leak one test's pose into the next. The
 * file's bytes are read once and copied per parse.
 *
 * Usable as `assets.loadGLTF` for `Character.create({ assets: { loadGLTF: loadVisitor } })`;
 * the URL argument is ignored.
 */
const GLB_PATH = fileURLToPath(new URL(`../../public/${VISITOR.path}`, import.meta.url));

let bytes = null;

export function loadVisitor() {
  if (!bytes) bytes = readFileSync(GLB_PATH);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(buffer, '', resolve, reject);
  });
}

/**
 * Every vertex the foot and toe bones carry most of, as `{ mesh, i }`. The
 * truth grounding is checked against: read each one with
 * `mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld)` for its real
 * skinned position, not the rigid sole points Character grounds with.
 */
export function footVertices(model) {
  const list = [];
  model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += 1) {
      let best = 0;
      let bone = null;
      for (let k = 0; k < 4; k += 1) {
        if (skinWeight.getComponent(i, k) > best) {
          best = skinWeight.getComponent(i, k);
          bone = mesh.skeleton.bones[skinIndex.getComponent(i, k)];
        }
      }
      if (/^DEF-(foot|toe)[LR]$/.test(bone?.name)) list.push({ mesh, i });
    }
  });
  return list;
}
