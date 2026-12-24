import * as THREE from 'three';

/**
 * Per-wing lighting. Colour temperature cools and sharpens with depth, so the
 * narrative registers before any text is read: warm afternoon in Foundations,
 * neutral through the middle wings, cool and directional at Architecture, raw
 * work-lighting in Future Experiments.
 *
 * `ground` is the hemisphere light's floor-bounce colour. HemisphereLight shades
 * by lerping sky -> ground on the surface normal's Y, so a down-facing surface (a
 * ceiling, a soffit) renders in this colour outright: it is the warm bounce off a
 * pale floor, not a tint. Every step down the enfilade is a little darker and
 * cooler than the last, which a test pins; the gains below scale all wings alike,
 * so they cannot reorder them. The closed rooms have no sun: their roofs cast.
 */
export const LIGHT_PRESETS = {
  atrium: { sky: 0xf2f1ee, ground: 0xc6beb1, ambient: 1.25, sun: 0xfff1dc, sunIntensity: 2.4 },
  foundations: { sky: 0xf6eee2, ground: 0xc9bba5, ambient: 1.5, sun: 0xffe6bf, sunIntensity: 1.6 },
  algorithms: { sky: 0xf2f0eb, ground: 0xbdb5a9, ambient: 1.46, sun: 0xfff6ea, sunIntensity: 0 },
  dataStructures: { sky: 0xf0f0ee, ground: 0xbab4aa, ambient: 1.43, sun: 0xfff4e6, sunIntensity: 0 },
  graphics: { sky: 0xeeeff0, ground: 0xb5b2ae, ambient: 1.4, sun: 0xf6f2ff, sunIntensity: 0 },
  ai: { sky: 0xeaedf0, ground: 0xaeaeaf, ambient: 1.36, sun: 0xeaf1ff, sunIntensity: 0 },
  architecture: { sky: 0xe6ebf0, ground: 0xa8aaad, ambient: 1.2, sun: 0xeef3ff, sunIntensity: 2.1 },
  gallery: { sky: 0xf3f1ec, ground: 0xc0b7a9, ambient: 1.2, sun: 0xfff8ee, sunIntensity: 2.3 },
  future: { sky: 0xdce0e4, ground: 0x918e88, ambient: 1.0, sun: 0xe8eef4, sunIntensity: 1.8 },
};

/**
 * Global gains over every preset: the single knobs for how bright the building
 * is. A hall's plaster wall (albedo 0.80, sideways to the hemisphere) leaves at
 * about 0.80 * 0.7 * ambient * AMBIENT_GAIN / pi, so 2.5 puts it near 0.6 linear,
 * a white wall on screen (sRGB 205), with room above it for a spot or the sun
 * before the tone curve's knee at 0.76. The sun is held to 0.8 so that sunlit
 * plaster, and the visitor's porcelain, stay about at the bloom threshold; if a
 * sunlit surface glows, lower SUN_GAIN first.
 */
export const SUN_GAIN = 0.8;
export const AMBIENT_GAIN = 2.5;

/**
 * Time constant of the preset tween, in seconds. Crossing a doorway used to
 * destroy the rig and build the next wing's, so the colour temperature
 * snapped on the frame the sector resolved. An exponential approach with
 * tau 0.25 s is 63% there in a quarter second and visually settled (98%) in
 * about one second, roughly one stride through the opening.
 */
export const PRESET_TAU = 0.25;

/**
 * How far ahead of the visitor the shadow frustum is centred, as a fraction of
 * its half-extent. The camera sits behind the body looking forward, so a
 * frustum centred on the body spent half the map behind the camera. 0.35 of a
 * 12 m half-extent is 4.2 m ahead: the far side of a 16 m room in view still
 * falls inside the 24 m square, and the body itself stays 7.8 m from the back
 * edge, more than the camera's 5.4 m arm.
 */
export const FORWARD_BIAS = 0.35;

/**
 * The sun's direction and distance from its target: (8, 16, 6), the offset the
 * rig has always used, about 58 degrees of elevation. 18.87 m keeps the
 * shadow camera's near plane (2) above anything in a room and its far plane
 * (2 * half + 10) below the floor.
 */
export const SUN_DIR = Object.freeze(new THREE.Vector3(8, 16, 6).normalize());
export const SUN_DISTANCE = Math.hypot(8, 16, 6);

const UP = new THREE.Vector3(0, 1, 0);

/**
 * The shadow camera's own right and up axes. three aims a directional light's
 * shadow camera with `lookAt(target)` and up = +Y, so its view axis is SUN_DIR
 * and these two complete the basis exactly as three builds it. Snapping in
 * this basis is snapping in shadow-map texels.
 */
const BASIS_X = Object.freeze(new THREE.Vector3().crossVectors(UP, SUN_DIR).normalize());
const BASIS_Y = Object.freeze(new THREE.Vector3().crossVectors(SUN_DIR, BASIS_X));

/** What the rig falls back on with no Quality: no shadow, no tier scaling. */
const NO_QUALITY = Object.freeze({
  shadowsEnabled: false, shadowMapSize: 0, shadowRadius: 0, shadowHalfExtent: 12,
  sunScale: 1, ambientScale: 1,
});

/**
 * The museum's one sun and sky, for the whole visit.
 *
 * It used to be rebuilt at every doorway (Museum.setLightPreset removed the
 * group, disposed it, and built the next wing's), which had three costs
 * (audit-3): the colour temperature popped, the shadow map was reallocated,
 * and the rig read the tier only in its constructor, so a demotion to LOW
 * left the last shadow map frozen on screen until the next doorway and a
 * promotion to HIGH kept the 1024 map. Now one rig lives as long as the
 * museum:
 * - `setPreset` re-targets colours and intensities and `tick` eases toward
 *   them, so a doorway is a short cross-fade, never a pop.
 * - `applyQuality` is subscribed to the tier: the shadow toggles, resizes and
 *   re-frames the moment the tier changes, and the tier's sun and ambient
 *   scales re-target the tween.
 * - `follow` keeps the frustum ahead of the visitor and snaps it to whole
 *   shadow-map texels, so static shadow edges stop crawling as they walk.
 */
export class LightRig {
  constructor({ preset = 'atrium', quality = null } = {}) {
    if (!LIGHT_PRESETS[preset]) throw new Error(`LightRig: unknown preset "${preset}"`);
    this.quality = quality;

    this.group = new THREE.Group();
    this.group.name = 'lightRig';

    this.hemisphere = new THREE.HemisphereLight(0xffffff, 0xffffff, 0);
    this.group.add(this.hemisphere);

    this.sun = new THREE.DirectionalLight(0xffffff, 0);
    this.sun.position.copy(SUN_DIR).multiplyScalar(SUN_DISTANCE);
    this.group.add(this.sun);
    this.group.add(this.sun.target);

    // Tween targets. Colours are three's linear working space, so the lerp in
    // `tick` mixes light, not gamma-encoded numbers.
    this._target = {
      sky: new THREE.Color(), ground: new THREE.Color(), sun: new THREE.Color(),
      ambient: 0, sunIntensity: 0,
    };
    this._preset = preset;
    this._settings = NO_QUALITY;
    this._half = NO_QUALITY.shadowHalfExtent;
    this._texel = 0;
    this._centre = new THREE.Vector3();

    this.applyQuality(quality?.settings ?? NO_QUALITY);
    this.setPreset(preset, { immediate: true });

    this._unsubscribe = quality?.onChange?.on?.(({ settings } = {}) => {
      this.applyQuality(settings ?? quality.settings);
    }) ?? null;
  }

  /**
   * The preset being lit toward. The tween may still be on its way there, but
   * this is the wing the rig belongs to from the frame the visitor crossed.
   */
  get preset() { return this._preset; }

  /** Shadow camera right axis in world space (for verification; see spec V5). */
  get basisX() { return BASIS_X; }

  /** Shadow camera up axis in world space. */
  get basisY() { return BASIS_Y; }

  /** World size of one shadow-map texel, or 0 when the tier has no shadows. */
  get texelSize() { return this._texel; }

  /**
   * Light toward a wing's preset.
   *
   * @param {string} name  a key of LIGHT_PRESETS
   * @param {{immediate?: boolean}} [options]  immediate jumps there, for boot
   */
  setPreset(name, { immediate = false } = {}) {
    const config = LIGHT_PRESETS[name];
    if (!config) throw new Error(`LightRig: unknown preset "${name}"`);
    this._preset = name;
    this._config = config;
    this._retarget();
    if (immediate) this._snapToTarget();
  }

  /**
   * Ease the lights toward the current targets: k = 1 - exp(-dt / tau), which
   * is frame-rate independent, so a 144 Hz and a 60 Hz visitor see the same
   * cross-fade.
   */
  tick(dt) {
    if (!(dt > 0)) return;
    const k = 1 - Math.exp(-dt / PRESET_TAU);
    const t = this._target;
    this.hemisphere.color.lerp(t.sky, k);
    this.hemisphere.groundColor.lerp(t.ground, k);
    this.hemisphere.intensity += (t.ambient - this.hemisphere.intensity) * k;
    this.sun.color.lerp(t.sun, k);
    this.sun.intensity += (t.sunIntensity - this.sun.intensity) * k;
  }

  /**
   * Follow the tier. Subscribed to `quality.onChange`, so this runs the moment
   * AdaptiveQuality or the pause menu changes it.
   *
   * Turning `castShadow` off is enough to drop the shadow from every program:
   * it changes the lights hash (numDirectionalShadows), so three re-fetches
   * programs without USE_SHADOWMAP instead of sampling the last map forever.
   * The map itself is freed too, since a demotion means the GPU is short.
   *
   * A size change frees the old map and nulls it; WebGLShadowMap allocates the
   * new size on its next frame and only then updates the projection, so the
   * projection is updated here for extents that change while the map stays.
   */
  applyQuality(settings) {
    const s = { ...NO_QUALITY, ...(settings ?? {}) };
    this._settings = s;
    const sun = this.sun;
    const shadow = sun.shadow;
    sun.castShadow = Boolean(s.shadowsEnabled);
    this._half = s.shadowHalfExtent;

    if (s.shadowsEnabled && s.shadowMapSize > 0) {
      if (shadow.mapSize.x !== s.shadowMapSize || shadow.mapSize.y !== s.shadowMapSize) {
        this._freeShadowMap();
        shadow.mapSize.setScalar(s.shadowMapSize);
      }
      // PCF radius in texels. r185's PCF takes Vogel-disk taps rotated by
      // interleaved-gradient noise, so a large radius is dithered noise rather
      // than softness: 1.5 / 2 texels are a soft edge at 1024 / 2048.
      shadow.radius = s.shadowRadius;
      const h = s.shadowHalfExtent;
      const cam = shadow.camera;
      cam.left = -h;
      cam.right = h;
      cam.top = h;
      cam.bottom = -h;
      cam.near = 2;
      cam.far = 2 * h + 10;
      cam.updateProjectionMatrix();
      // -0.0003 of medium's 32 m depth range (near 2, far 34) is about 1 cm,
      // with normal bias carrying most of the acne fight; re-tuned for the
      // tighter frusta from the old -0.00035 over 40 m (1.4 cm).
      shadow.bias = -0.0003;
      shadow.normalBias = 0.03;
      this._texel = (2 * h) / s.shadowMapSize;
    } else {
      sun.castShadow = false;
      this._freeShadowMap();
      this._texel = 0;
    }
    this._retarget();
  }

  /**
   * Keep the shadow frustum where the visitor is looking, snapped to texels.
   *
   * The centre is the visitor plus `forwardXZ` (the camera's horizontal
   * heading, unit length, or null) times FORWARD_BIAS of the half-extent. Then
   * the centre's coordinates on the shadow camera's right and up axes are
   * rounded to whole texels and the point rebuilt, keeping its depth along the
   * sun. A shadow camera that only ever moves by whole texels rasterises a
   * static wall's shadow onto the same texels every frame, so its edge stops
   * shimmering; movement along the sun's own axis changes no texel at all.
   *
   * @param {{x: number, y: number, z: number}} position
   * @param {{x: number, z: number}|null} [forwardXZ]
   */
  follow(position, forwardXZ = null) {
    const c = this._centre.set(position.x, position.y, position.z);
    if (forwardXZ) {
      const ahead = FORWARD_BIAS * this._half;
      c.x += forwardXZ.x * ahead;
      c.z += forwardXZ.z * ahead;
    }
    const texel = this._texel;
    if (texel > 0) {
      const sx = Math.round(c.dot(BASIS_X) / texel) * texel;
      const sy = Math.round(c.dot(BASIS_Y) / texel) * texel;
      const depth = c.dot(SUN_DIR);
      c.copy(BASIS_X).multiplyScalar(sx)
        .addScaledVector(BASIS_Y, sy)
        .addScaledVector(SUN_DIR, depth);
    }
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(SUN_DIR, SUN_DISTANCE);
    this.sun.target.updateMatrixWorld();
  }

  dispose() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    this._freeShadowMap();
    this.sun.dispose?.();
    this.hemisphere.dispose?.();
  }

  /** Targets = the preset, times the global gains, times the tier's scales. */
  _retarget() {
    const config = this._config;
    if (!config) return;
    const s = this._settings;
    const t = this._target;
    t.sky.setHex(config.sky);
    t.ground.setHex(config.ground);
    t.sun.setHex(config.sun);
    t.ambient = config.ambient * AMBIENT_GAIN * s.ambientScale;
    t.sunIntensity = config.sunIntensity * SUN_GAIN * s.sunScale;
  }

  _snapToTarget() {
    const t = this._target;
    this.hemisphere.color.copy(t.sky);
    this.hemisphere.groundColor.copy(t.ground);
    this.hemisphere.intensity = t.ambient;
    this.sun.color.copy(t.sun);
    this.sun.intensity = t.sunIntensity;
  }

  /** Free the shadow map the way WebGLShadowMap itself does before replacing one. */
  _freeShadowMap() {
    const shadow = this.sun.shadow;
    const map = shadow.map;
    if (!map) return;
    if (map.depthTexture) {
      map.depthTexture.dispose();
      map.depthTexture = null;
    }
    map.dispose();
    shadow.map = null;
  }
}
