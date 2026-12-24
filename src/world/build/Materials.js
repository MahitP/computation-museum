import * as THREE from 'three';
import { TEXTURES } from '../../core/assetManifest.js';

/**
 * Every colour the museum is allowed. New surfaces take a token from here; no
 * hex value is written anywhere else.
 *
 * The first block is the palette the museum was built in. Its values are
 * pinned by the contrast, bloom and environment tests and are read all over
 * the building as text and graphic colours, so they do not move. The second
 * block is the visual overhaul's material palette (BRIEF.md): the colour each
 * surface should average, whether a photographed texture or a flat value
 * carries it.
 */
export const PALETTE = {
  /**
   * The bone white the halls were first built in. Still the haze, the fog, the
   * horizon of the fallback environment and the ground plaque text is checked
   * against. The walls themselves are `plaster` now, a shade lighter.
   */
  concrete: 0xe8e4dc,
  aluminum: 0xb8bcc0,
  /** The first, redder oak. Only the fallback environment's ground reads it; oak surfaces are `oakPale`. */
  oak: 0x9a6b3f,
  glass: 0xcfe0e8,
  /** Reserved for interactive affordances only. Never decorative. */
  amber: 0xffa51f,
  coolRamp: [0x5b8fa8, 0x7fb3c8, 0xa8d4e4],
  /** A text and graphic colour, and the ground the legends are checked against. The `darkTrim` material is `graphite`. */
  darkTrim: 0x2c3138,

  // --- The overhaul's material palette --------------------------------------
  /** Walls and ceilings: warm white. */
  plaster: 0xece8e0,
  /** Gallery floors, bench seats, the reflection cards: pale oak. */
  oakPale: 0xc4a886,
  /** Hall floors: polished concrete, light grey. */
  concretePolished: 0xb4b2ad,
  /** Alcove shells and feature walls: cast concrete, a clear step darker than plaster. */
  concreteCast: 0xa09d96,
  /** Plinth bodies and casework: dark walnut. */
  walnut: 0x4b2c1a,
  /** Frames, stems, portals, track. */
  blackSteel: 0x1b1d20,
  /** Sign faces, screen bezels, deck tops. */
  graphite: 0x24272b,
  /** Small hardware and stand-offs: light steel. */
  brushedSteel: 0xc5c9cd,
  /** One accent per object at most: a rule, a pin, an engage seat. */
  brass: 0xb08d57,
  /** Alcove linings and upholstery: charcoal weave. */
  fabric: 0x34373c,
  /** The visitor's body: warm white. */
  porcelain: 0xe2ddd4,
  /** Toe-kicks, shadow gaps, recessed skirtings: what a gap looks like. */
  shadow: 0x0f1012,
  /** The glass front of a screen, behind its text. */
  screen: 0x0e1115,
  /** A ceiling light slot's diffuser and a track head's lens: warm white, about 3200 K. */
  lightSlot: 0xfff0dc,
};

/**
 * Linear emissive multiplier for `amberEmissive`, the alcove reveal strips.
 *
 * Amber's linear luminance is 0.483, so 2.4 puts the strip itself at 1.16 before
 * any light falls on it: past the bloom threshold plus half its smooth width
 * (1.05 + 0.1, DisplayTransform.BLOOM), so the strips glow wherever bloom runs.
 * The old 1.6 gave 0.77, about 0.86 with the shade's diffuse: under even the old
 * 0.92 threshold, which sunlit concrete under an exhibit spot crossed. The one
 * thing meant to glow did not, and the floor did (audit-3).
 */
export const AMBER_EMISSIVE_INTENSITY = 2.4;

/**
 * Linear emissive multiplier for `lightSlot`, the ceiling slots and the lenses
 * of the track heads. The token's linear luminance is about 0.88, so 1.35 puts
 * the diffuser at about 1.19: a light source, so it may glow, just over the
 * bloom threshold's smooth edge (1.05 + 0.1) and well under amber's 1.16 plus
 * its lit diffuse, so a slot reads as soft light and never outshines an
 * affordance. Unlit (its colour is black): a slot is the same in every wing.
 */
export const LIGHT_SLOT_INTENSITY = 1.35;

/**
 * Old and second names for a material. `get` hands back the one instance either
 * way, so a mesh asking for `darkTrim` and one asking for `graphite` share a
 * program and a look.
 *
 * - `darkTrim` was the museum's one dark finish, a blue-grey half-metal. It is
 *   the brief's graphite now (fifty call sites, none of which has to change).
 * - `porcelain` and `jointGraphite` are the visitor's two finishes by what they
 *   are; `characterShell` and `characterJoint` are the names the character
 *   already asks for.
 */
export const ALIASES = Object.freeze({
  darkTrim: 'graphite',
  porcelain: 'characterShell',
  jointGraphite: 'characterJoint',
});

/**
 * The materials that reflect the studio environment (`setReflectionEnvironment`):
 * the metals, glass, the amber affordances, the screens' glass fronts and the
 * character, the surfaces whose specular is the point. Everything else, the
 * plaster, concrete and wood above all, keeps only `scene.environment` at its
 * low intensity, so a reflection never lifts an alcove's diffuse and the
 * recesses stay darker than the walls they are cut into.
 *
 * `aluminumSatin` and `graphite` are deliberately not here: text is read off
 * them, and a studio reflection behind light text takes its contrast away.
 */
export const REFLECTIVE = new Set([
  'aluminum', 'glass', 'amber', 'characterShell', 'characterJoint', 'characterVisor',
  'blackSteel', 'brushedSteel', 'brass', 'screen',
]);

/**
 * How the architecture's and the kit's UVs are measured, and so what a tiling
 * material's `repeat` means: world metres. RoomBuilder projects world-metre UVs
 * onto its boxes (BoxUV.projectBoxUVs) and Kit.js does the same for every part
 * it builds (Kit.metricUVs), so a repeat is tiles per metre, `1 / metres` of the
 * texture set, and planks, form-tie holes and weave come out life-size on a
 * 16 m wall and a 40 cm plinth alike.
 *
 * Geometry that keeps three's 0..1 face UVs (a plain BoxGeometry prop) wants
 * tiles per face instead: `oak` is that for the oak, and `withRepeat` cuts the
 * same variant of any other tiling material.
 */
export const ROOM_UVS = 'metres';

/** The tiling materials, and the texture set (assetManifest TEXTURES) each wears. */
const SURFACES = Object.freeze({
  plaster: {
    set: 'plaster', color: PALETTE.plaster, roughness: 1, flat: 0.9,
  },
  concrete: {
    set: 'concreteCast', color: PALETTE.concreteCast, roughness: 1, flat: 0.74,
  },
  // Polished: the set's own roughness (mean 0.54) brought down to about 0.46,
  // smooth enough to take a soft highlight from the sun and the spots. The scan is
  // of a worn slab; a quarter of its relief is what grinding and sealing leaves.
  concreteFloor: {
    set: 'concreteFloor', color: PALETTE.concretePolished, roughness: 0.85, flat: 0.46, relief: 0.25,
  },
  // No roughness map: the laminate's own is 0.38, a lacquer gloss that put the
  // sun's highlight on an oak floor over the bloom threshold once before
  // (the old OakGrain note: about 0.13 read as a linear luminance of 43). A flat
  // satin 0.5 keeps the grain from the normal map and the highlight soft.
  oakFloor: {
    set: 'oak', color: PALETTE.oakPale, roughness: 0.5, flat: 0.5, roughnessMap: false,
  },
  walnut: {
    set: 'walnut', color: PALETTE.walnut, roughness: 1, flat: 0.5,
  },
  fabric: {
    set: 'fabric', color: PALETTE.fabric, roughness: 1, flat: 0.75,
  },
  // The set's roughness (mean 0.54) at three quarters: about 0.4, with the
  // brushing itself in the normal map. 0.6 of the studio: its brightest patch
  // (STUDIO_MAX_RADIANCE 3) times the steel's 0.58 comes to 1.04, under bloom.
  brushedSteel: {
    set: 'brushedSteel', color: PALETTE.brushedSteel, roughness: 0.75, flat: 0.4, metalness: 1, envMapIntensity: 0.6,
  },
});

/** Tiles per metre for each tiling material, on world-metre UVs: `1 / metres`. */
export const SURFACE_REPEAT_PER_M = Object.freeze(Object.fromEntries(
  Object.entries(SURFACES).map(([name, { set }]) => [name, 1 / TEXTURES[set].metres]),
));

/** Tiles per face, for geometry that keeps BoxGeometry's 0..1 UVs. */
export const FACE_REPEAT = Object.freeze({
  /**
   * `oak` on a prop: 0.6 of the 1.7 m tile, so a face shows about a metre of
   * boards, five planks, whatever its size.
   */
  oakProp: 0.6,
});

/** Each tiling material's roughness where its texture set is missing (Node, a failed load). */
export const FALLBACK_ROUGHNESS = Object.freeze(Object.fromEntries(
  Object.entries(SURFACES).map(([name, { flat }]) => [name, flat]),
));

/**
 * The mean linear colour of each shipped albedo (measured over the whole image,
 * box-filtered to 256 px). A textured material's `color` is its palette token
 * divided by this, so the surface averages the palette colour exactly and the
 * photograph supplies only the variation: the cast concrete ships a yellow
 * beige and the floor concrete a dark grey, and neither is the colour the
 * brief asks for. Components above 1 are fine, the multiply is linear.
 */
export const ALBEDO_MEAN = Object.freeze({
  oak: Object.freeze([0.3314, 0.2195, 0.1269]),
  concreteFloor: Object.freeze([0.0924, 0.0949, 0.0884]),
  concreteCast: Object.freeze([0.2662, 0.2381, 0.1615]),
  walnut: Object.freeze([0.0503, 0.0167, 0.0048]),
  fabric: Object.freeze([0.1069, 0.1064, 0.1069]),
});

/**
 * `color` such that a texture of mean linear colour `mean` multiplies out to
 * `target` (a palette hex) on average.
 */
export function tintFor(target, mean) {
  const color = new THREE.Color(target);
  return color.setRGB(color.r / mean[0], color.g / mean[1], color.b / mean[2], THREE.LinearSRGBColorSpace);
}

/**
 * Shared material instances, so eight wings of instanced architecture reuse a
 * handful of programs rather than compiling one per mesh.
 *
 * ## Names
 *
 * Architecture, on world-metre UVs: `plaster` (walls, ceilings), `concrete`
 * (cast: alcove shells, feature walls), `concreteFloor` (polished), `oakFloor`
 * (pale planks). Casework and furniture, on world-metre UVs (Kit.js gives every
 * part them): `walnut`, `fabric`, `brushedSteel`, and `oakFloor` again for oak.
 * Flat finishes, any UVs: `blackSteel`, `graphite`, `brass`, `shadowGap`,
 * `screen`, `panel`, `aluminum`, `aluminumSatin`, `glass`, `amber`,
 * `amberEmissive`, `lightSlot` (ceiling slots and lamp lenses, emissive).
 * The visitor: `characterShell` (porcelain), `characterJoint` (graphite),
 * `characterVisor`. `oak` is the oak for plain 0..1 face UVs, and
 * `darkTrim`, `porcelain` and `jointGraphite` are aliases (ALIASES).
 *
 * ## Texture sets
 *
 * `textures` is what `loadSurfaceSets` (SurfaceSets.js) resolved to: the
 * shipped CC0 sets, loaded behind the boot loader. A material never wears a
 * set's textures themselves. It wears clones (`_cut`): the same Source, so one
 * GPU upload a set, but its own repeat, since `oak` and `oakFloor` tile the
 * same planks at different scales. Without a set (Node, the tests, a failed
 * download) the material is flat, at its palette colour and `FALLBACK_ROUGHNESS`.
 *
 * Colour spaces are set by the loader: albedo sRGB; normal, ARM and roughness
 * data. An ARM map is occlusion in R, roughness in G and metalness in B, which
 * is where three reads `aoMap`, `roughnessMap` and `metalnessMap`, so one
 * texture serves both of the first two. No set here is a metal with an ARM, so
 * `metalnessMap` is never needed and `metalness` stays a number.
 *
 * Anisotropy follows the quality tier on every texture the library holds.
 *
 * ## Ownership
 *
 * The library disposes every material it made, every texture it cloned, and
 * whatever was handed to `adopt` (per-room clones carrying a baked aoMap). It
 * never disposes the texture sets, which the caller loaded and may share, or
 * the reflection environment, which SceneEnvironment owns.
 */
export class MaterialLibrary {
  /**
   * @param {import('../../core/Quality.js').Quality|null} quality
   * @param {{textures?: Record<string, object>|null}} [options]  the loaded
   *   texture sets, keyed as assetManifest's TEXTURES; null or absent for flat materials
   */
  constructor(quality, { textures = null } = {}) {
    this.quality = quality;
    this.roomUVs = ROOM_UVS;
    this._sets = textures ?? {};
    this._anisotropy = quality?.settings?.anisotropy ?? 1;
    this._materials = new Map();
    this._variants = new Map();
    this._adopted = new Set();
    this._textures = new Set();
    this._reflecting = new Set();
    this._reflection = null;
    this._unsubQuality = quality?.onChange?.on?.(({ settings } = {}) => {
      this._setAnisotropy((settings ?? quality.settings)?.anisotropy ?? 1);
    }) ?? null;
  }

  /** The shared material called `name` (or the one `name` is an alias of). Throws on a name it does not know. */
  get(name) {
    const key = ALIASES[name] ?? name;
    if (this._materials.has(key)) return this._materials.get(key);
    const material = this._create(key);
    if (!material) throw new Error(`MaterialLibrary: unknown material "${name}"`);
    material.name = key;
    if (REFLECTIVE.has(key)) this._reflect(material);
    this._materials.set(key, material);
    return material;
  }

  /**
   * A tiling material for geometry that keeps 0..1 face UVs: the same finish
   * as `get(name)`, tiled `x` by `y` times across each face instead of per
   * metre. One instance per (name, x, y), owned and disposed by the library.
   * For a part built by Kit.js, or any geometry given `Kit.metricUVs`, use
   * `get(name)` instead.
   *
   * @param {string} name  a tiling material: plaster, concrete, concreteFloor,
   *   oakFloor, walnut, fabric or brushedSteel
   * @param {number} x  tiles across a face
   * @param {number} [y=x]  tiles up a face
   */
  withRepeat(name, x, y = x) {
    const key = ALIASES[name] ?? name;
    const surface = SURFACES[key];
    if (!surface) throw new Error(`MaterialLibrary.withRepeat: "${name}" is not a tiling material`);
    const id = `${key}@${x}x${y}`;
    if (!this._variants.has(id)) {
      const material = this._surfaceMaterial(surface, x, y);
      material.name = id;
      if (REFLECTIVE.has(key)) this._reflect(material);
      this._variants.set(id, material);
    }
    return this._variants.get(id);
  }

  /** True when `name`'s texture set is loaded, so the material is textured rather than flat. */
  isTextured(name) {
    const surface = SURFACES[ALIASES[name] ?? name] ?? (name === 'oak' ? SURFACES.oakFloor : null);
    return Boolean(surface && this._sets[surface.set]);
  }

  /**
   * Gives every `REFLECTIVE` material, made already or made later, this texture
   * as its own `envMap`: the studio PMREM that SceneEnvironment builds. A
   * material with its own envMap ignores `scene.environmentIntensity` and
   * reflects at its own `envMapIntensity`, which is what lets metal show a real
   * studio reflection while the architecture stays at 0.1.
   *
   * Called again with a new texture after a lost context is restored (the PMREM
   * has to be rebuilt), and with null to take the reflection away. The library
   * does not own the texture and never disposes it.
   */
  setReflectionEnvironment(texture) {
    this._reflection = texture ?? null;
    for (const material of this._reflecting) this._applyReflection(material);
  }

  _reflect(material) {
    this._reflecting.add(material);
    this._applyReflection(material);
  }

  _applyReflection(material) {
    if (material.envMap === this._reflection) return;
    // From null to a texture (or back) changes the program; between two PMREMs
    // of one size it does not, and three re-uses the program it already has.
    material.envMap = this._reflection;
    material.needsUpdate = true;
  }

  /**
   * Hands the library a material it did not make (a per-room clone of one it
   * did, carrying that room's baked aoMap) and any textures that go with it, so
   * they are disposed with the library and the textures follow the tier's
   * anisotropy. Returns the material, for use inline.
   */
  adopt(material, ...textures) {
    if (material) this._adopted.add(material);
    for (const texture of textures) if (texture) this._track(texture);
    return material;
  }

  /** Every texture the library holds: cloned and adopted. */
  get textures() { return this._textures; }

  _track(texture) {
    texture.anisotropy = this._anisotropy;
    this._textures.add(texture);
    return texture;
  }

  /**
   * Anisotropy is part of three's texture cache key, so a change re-uploads; it
   * is only flagged where the value actually moved (LOW 2, MEDIUM/HIGH 8), and
   * every holder of one Source moves together, so the clones keep sharing one
   * GPU texture.
   */
  _setAnisotropy(value) {
    if (value === this._anisotropy) return;
    this._anisotropy = value;
    for (const texture of this._textures) {
      if (texture.anisotropy === value) continue;
      texture.anisotropy = value;
      texture.needsUpdate = true;
    }
  }

  /** This material's own copy of a set's texture, at its own repeat. Null for a map the set does not ship. */
  _cut(texture, x, y) {
    if (!texture) return null;
    const cut = this._track(texture.clone());
    cut.repeat.set(x, y);
    return cut;
  }

  /** Tiles per metre for a tiling material on world-metre UVs; 1 for anything else. */
  repeatFor(name) {
    if (name === 'oak') return FACE_REPEAT.oakProp;
    return SURFACE_REPEAT_PER_M[ALIASES[name] ?? name] ?? 1;
  }

  /**
   * A standard material for `surface` (an entry of SURFACES) tiled `x` by `y`:
   * textured when its set is loaded, flat at the palette colour when not.
   */
  _surfaceMaterial(surface, x, y = x) {
    const {
      set: setName, color, roughness, flat, metalness = 0, roughnessMap = true, envMapIntensity = 1, relief = 1,
    } = surface;
    const set = this._sets[setName];
    if (!set) {
      return new THREE.MeshStandardMaterial({ color, roughness: flat, metalness, envMapIntensity });
    }
    const params = { metalness, roughness, envMapIntensity };
    const albedo = this._cut(set.albedo, x, y);
    if (albedo) {
      params.map = albedo;
      params.color = tintFor(color, ALBEDO_MEAN[setName]);
    } else {
      // Plaster and brushed steel ship relief only; the palette is the colour.
      params.color = color;
    }
    params.normalMap = this._cut(set.normal, x, y);
    params.normalScale = new THREE.Vector2(relief, relief);
    const arm = this._cut(set.arm, x, y);
    if (arm) params.aoMap = arm;
    if (roughnessMap) {
      const map = arm ?? this._cut(set.roughness, x, y);
      if (map) params.roughnessMap = map;
    }
    return new THREE.MeshStandardMaterial(params);
  }

  _create(name) {
    if (SURFACES[name]) {
      const repeat = SURFACE_REPEAT_PER_M[name];
      return this._surfaceMaterial(SURFACES[name], repeat, repeat);
    }
    switch (name) {
      case 'oak':
        // The floor's planks for a prop on 0..1 face UVs: its own clones of the
        // same set, so a card and a floor share one upload at two scales.
        return this._surfaceMaterial(SURFACES.oakFloor, FACE_REPEAT.oakProp, FACE_REPEAT.oakProp);
      // The envMapIntensity values below only take effect once a reflection
      // environment is set (setReflectionEnvironment). Until then these
      // materials reflect scene.environment at scene.environmentIntensity.
      case 'blackSteel':
        // Blackened steel. Fully metallic with an albedo this dark reflects
        // about 1% head-on, so what reads is the Fresnel rim: a radiused edge
        // turns through grazing angles and catches the studio as a soft line,
        // which is the highlight the brief asks every edge for. The studio is
        // taken at twice strength to make that line visible; at 1% it is still
        // far under bloom.
        return new THREE.MeshStandardMaterial({
          color: PALETTE.blackSteel, roughness: 0.45, metalness: 1, envMapIntensity: 2,
        });
      case 'graphite':
        // Powder coat: the ground text is read off, so no reflection of its own.
        return new THREE.MeshStandardMaterial({
          color: PALETTE.graphite, roughness: 0.6, metalness: 0,
        });
      case 'brass':
        return new THREE.MeshStandardMaterial({
          color: PALETTE.brass, roughness: 0.35, metalness: 1, envMapIntensity: 0.8,
        });
      case 'shadowGap':
        // Not a finish but an absence: toe-kicks, the gap under a deck top, a
        // recessed skirting. Fully rough, so no light picks out its surface.
        return new THREE.MeshStandardMaterial({
          color: PALETTE.shadow, roughness: 1, metalness: 0,
        });
      case 'screen':
        // The glass front of a display, as an opaque gloss behind the text
        // rather than a pane in front of it: troika text is drawn in the
        // transparent pass, and a second transparent layer over it would have
        // to win a depth sort on sixteen consoles. Head-on it reflects 4% of
        // a third of the studio, nothing; at a glancing angle the Fresnel
        // sheen is what says glass.
        return new THREE.MeshStandardMaterial({
          color: PALETTE.screen, roughness: 0.22, metalness: 0, envMapIntensity: 0.35,
        });
      case 'aluminum':
        // Brushed metal that reads as metal: nearly fully metallic, reflecting
        // the studio at about half strength, which keeps a plaque or a board
        // frame from turning into a mirror.
        return new THREE.MeshStandardMaterial({
          color: PALETTE.aluminum, roughness: 0.38, metalness: 0.9, envMapIntensity: 0.55,
        });
      case 'aluminumSatin':
        // The aluminium this museum had before reflections: no envMap of its own,
        // so it reflects only scene.environment at its low intensity. For a face
        // text is read off (see REFLECTIVE).
        return new THREE.MeshStandardMaterial({
          color: PALETTE.aluminum, roughness: 0.34, metalness: 0.85,
        });
      case 'glass':
        // Mostly a reflection: the studio's skylights in a pane that is otherwise
        // nearly clear. No `transmission`, which would add a second opaque-scene
        // render every frame. It writes no depth, so whatever stands behind a pane
        // is never hidden by it.
        return new THREE.MeshPhysicalMaterial({
          color: PALETTE.glass,
          roughness: 0.05,
          metalness: 0,
          ior: 1.5,
          specularIntensity: 1,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
          side: THREE.DoubleSide,
          envMapIntensity: 1,
        });
      case 'amber':
        return new THREE.MeshStandardMaterial({
          color: PALETTE.amber, roughness: 0.45, metalness: 0.2, envMapIntensity: 0.5,
        });
      case 'amberEmissive':
        return new THREE.MeshStandardMaterial({
          color: PALETTE.amber,
          emissive: PALETTE.amber,
          emissiveIntensity: AMBER_EMISSIVE_INTENSITY,
          roughness: 0.4,
        });
      case 'lightSlot':
        return new THREE.MeshStandardMaterial({
          color: 0x000000,
          emissive: PALETTE.lightSlot,
          emissiveIntensity: LIGHT_SLOT_INTENSITY,
          roughness: 1,
          metalness: 0,
        });
      case 'panel':
        return new THREE.MeshStandardMaterial({
          color: 0x1b1f24, roughness: 0.55, metalness: 0.1,
        });
      // The visitor's own finishes, shared with nothing in the architecture, so a
      // change to a wall never changes the figure standing in front of it.
      case 'characterShell':
        // Porcelain: warm white under a soft clearcoat, glazed rather than chalky.
        return new THREE.MeshPhysicalMaterial({
          color: PALETTE.porcelain,
          roughness: 0.35,
          metalness: 0,
          clearcoat: 0.5,
          clearcoatRoughness: 0.3,
          envMapIntensity: 0.45,
        });
      case 'characterJoint':
        // Graphite joints: the sign faces' colour, a little smoother, and
        // reflective so a knee or an elbow turns the light as the figure moves.
        return new THREE.MeshStandardMaterial({
          color: PALETTE.graphite, metalness: 0, roughness: 0.5, envMapIntensity: 0.9,
        });
      case 'characterVisor':
        // Dark glass over the eyes: a sharp clearcoat on the trim colour.
        return new THREE.MeshPhysicalMaterial({
          color: PALETTE.darkTrim,
          metalness: 0.2,
          roughness: 0.25,
          clearcoat: 1,
          clearcoatRoughness: 0.08,
          envMapIntensity: 0.8,
        });
      default:
        return null;
    }
  }

  dispose() {
    this._unsubQuality?.();
    this._unsubQuality = null;
    for (const m of this._materials.values()) m.dispose();
    for (const m of this._variants.values()) m.dispose();
    for (const m of this._adopted) m.dispose();
    for (const t of this._textures) t.dispose();
    this._materials.clear();
    this._variants.clear();
    this._adopted.clear();
    this._textures.clear();
    this._reflecting.clear();
  }
}
