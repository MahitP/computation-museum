/**
 * Every art asset the museum ships, in one place.
 *
 * Paths are relative to `public/` and never start with a slash, so they go
 * through `assetUrl` and work under a deployed sub-path. Nothing here imports
 * three.js: the manifest is data, read by the material library, the model
 * library and a test that checks each file exists.
 *
 * All of it is CC0 (public domain); sources and authors are in CREDITS.md.
 */

/**
 * Tiling PBR texture sets, 1024 px WebP.
 *
 * `metres` is the real-world size one tile covers, so a surface's repeat is
 * `1 / metres` on RoomBuilder's world-metre UVs and planks and form-tie holes come
 * out life-size. The four Poly Haven sets (oak, both concretes, plaster) use the
 * size Poly Haven publishes; ambientCG publishes none for walnut, steel and
 * fabric, so those three are estimates from the grain and weave. `arm` packs ambient occlusion in R,
 * roughness in G and metalness in B, the layout three reads for `aoMap`,
 * `roughnessMap` and `metalnessMap`. Normal maps are OpenGL convention.
 *
 * Plaster and brushed steel ship no albedo on purpose: their colour is a palette
 * value, so only their surface relief comes from the texture.
 */
export const TEXTURES = Object.freeze({
  oak: Object.freeze({
    albedo: 'textures/oak/albedo.webp',
    normal: 'textures/oak/normal.webp',
    arm: 'textures/oak/arm.webp',
    metres: 1.7,
  }),
  concreteFloor: Object.freeze({
    albedo: 'textures/concrete-floor/albedo.webp',
    normal: 'textures/concrete-floor/normal.webp',
    arm: 'textures/concrete-floor/arm.webp',
    metres: 3.0,
  }),
  concreteCast: Object.freeze({
    albedo: 'textures/concrete-cast/albedo.webp',
    normal: 'textures/concrete-cast/normal.webp',
    arm: 'textures/concrete-cast/arm.webp',
    metres: 2.71,
  }),
  plaster: Object.freeze({
    normal: 'textures/plaster/normal.webp',
    arm: 'textures/plaster/arm.webp',
    metres: 2.0,
  }),
  walnut: Object.freeze({
    albedo: 'textures/walnut/albedo.webp',
    normal: 'textures/walnut/normal.webp',
    roughness: 'textures/walnut/roughness.webp',
    metres: 1.0,
  }),
  brushedSteel: Object.freeze({
    normal: 'textures/brushed-steel/normal.webp',
    roughness: 'textures/brushed-steel/roughness.webp',
    metres: 0.5,
  }),
  fabric: Object.freeze({
    albedo: 'textures/fabric/albedo.webp',
    normal: 'textures/fabric/normal.webp',
    arm: 'textures/fabric/arm.webp',
    metres: 0.5,
  }),
});

/** The studio HDRI: reflections and soft ambient. Equirectangular Radiance .hdr, 2048 x 1024. */
export const ENVIRONMENT = Object.freeze({
  studio: 'env/studio_1k.hdr',
});

/**
 * The visitor: a smooth skinned mannequin with in-place animation clips.
 *
 * It ships in its source colours (orange body, purple joints); the two materials
 * are replaced at load with the museum's porcelain and graphite. `forward` is the
 * axis the figure faces in its bind pose, the glTF convention.
 */
export const VISITOR = Object.freeze({
  path: 'models/visitor.glb',
  nativeHeight: 1.829,
  forward: '+z',
  feetAtOrigin: true,
  materials: Object.freeze({ body: 'M_Main', joints: 'M_Joints' }),
  clips: Object.freeze([
    'Idle_Loop', 'Idle_Talking_Loop', 'Interact',
    'Walk_Loop', 'Walk_Formal_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop',
    'Jump_Start', 'Jump_Loop', 'Jump_Land',
    'Sitting_Enter', 'Sitting_Idle_Loop', 'Sitting_Exit',
  ]),
});

/**
 * Props. `size` is width (x), height (y) and depth (z) in metres as modelled, so
 * a placement can be checked without loading the file. `origin` says where the
 * model's origin sits: on the floor under it, at its ceiling mount, or at its
 * wall mount (the back face, hanging from the origin down).
 */
export const PROPS = Object.freeze({
  bench: Object.freeze({ path: 'models/props/bench.glb', size: Object.freeze([1.54, 0.535, 0.538]), origin: 'floor' }),
  sideTable: Object.freeze({ path: 'models/props/side-table.glb', size: Object.freeze([0.55, 0.551, 0.45]), origin: 'floor' }),
  snakePlant: Object.freeze({ path: 'models/props/snake-plant.glb', size: Object.freeze([0.42, 1.247, 0.492]), origin: 'floor' }),
  succulent: Object.freeze({ path: 'models/props/succulent.glb', size: Object.freeze([0.168, 0.267, 0.185]), origin: 'floor' }),
  marbleBust: Object.freeze({ path: 'models/props/marble-bust.glb', size: Object.freeze([0.272, 0.515, 0.3]), origin: 'floor' }),
  pictureFrame: Object.freeze({ path: 'models/props/picture-frame.glb', size: Object.freeze([0.594, 0.841, 0.016]), origin: 'wall' }),
  pictureLight: Object.freeze({ path: 'models/props/picture-light.glb', size: Object.freeze([0.482, 0.099, 0.243]), origin: 'wall' }),
  trackLight: Object.freeze({ path: 'models/props/track-light.glb', size: Object.freeze([0.948, 0.271, 0.141]), origin: 'ceiling' }),
  linearPendant: Object.freeze({ path: 'models/props/linear-pendant.glb', size: Object.freeze([1.182, 0.826, 0.063]), origin: 'ceiling' }),
});

/** Every shipped path, for preloading and for the existence test. */
export function allAssetPaths() {
  const paths = [VISITOR.path, ...Object.values(ENVIRONMENT)];
  for (const set of Object.values(TEXTURES)) {
    for (const [key, value] of Object.entries(set)) if (key !== 'metres') paths.push(value);
  }
  for (const prop of Object.values(PROPS)) paths.push(prop.path);
  return paths;
}
