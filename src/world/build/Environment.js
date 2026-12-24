import * as THREE from 'three';
import { DataUtils } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PALETTE } from './Materials.js';

/**
 * Three-stop vertical gradient for the procedural environment map: a cool sky
 * above, a neutral bone-white horizon (the concrete the halls are built from),
 * and a warm oak-bounce below — so metal and glass have something plausible
 * to reflect without downloading an HDRI. Built entirely from `PALETTE` so no
 * new colour is introduced outside the vetted set.
 *
 * Pure colour math, no canvas/GPU — kept separate from `SceneEnvironment` so
 * it is unit-testable without a renderer.
 */
export function gradientStops({
  sky = PALETTE.coolRamp[0],
  horizon = PALETTE.concrete,
  ground = PALETTE.oak,
} = {}) {
  return [
    { offset: 0, color: new THREE.Color(sky) },
    { offset: 0.5, color: new THREE.Color(horizon) },
    { offset: 1, color: new THREE.Color(ground) },
  ];
}

/** Piecewise-lerp a colour at `t` (0 = top/sky, 1 = bottom/ground) across ordered stops. */
export function sampleGradient(stops, t) {
  const clamped = Math.min(1, Math.max(0, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped <= b.offset) {
      const span = b.offset - a.offset;
      const localT = span > 0 ? (clamped - a.offset) / span : 0;
      return a.color.clone().lerp(b.color, localT);
    }
  }
  return stops[stops.length - 1].color.clone();
}

/**
 * The CSS colour to paint for `t` on a gradient canvas: the sampled colour's
 * sRGB hex.
 *
 * `sampleGradient` returns a `THREE.Color`, which holds linear working-space
 * values. Writing those as `rgb(r*255, ...)` puts linear numbers into sRGB
 * bytes, and the texture is then tagged sRGB, so the GPU decodes them a second
 * time. Measured on the default stops: the sky meant as #5b8fa8 (linear 0.105,
 * 0.275, 0.392) was painted rgb(27, 70, 100) and sampled as 0.011, 0.061, 0.127,
 * a navy; the oak ground came back near-black. `getHexString` encodes to sRGB
 * first, so the canvas holds what the palette authored.
 */
export function gradientCss(stops, t) {
  return `#${sampleGradient(stops, t).getHexString()}`;
}

/**
 * The haze the far rooms dissolve into, as a fraction of the concrete they are
 * built from. Doorways line up down the enfilade, so a sightline can always
 * outrun the rooms that are drawn; this is what it ends in instead of a bright
 * void. A dim, slightly warm grey (#777571) reads as distance, not as sky.
 */
export const HAZE_FACTOR = 0.23;

/** `scene.backgroundIntensity` for the sky: the multiplier the fog colour has to match. */
export const SKY_INTENSITY = 1.4;

/**
 * Linear fog distances, in metres. Nothing within 20 m is fogged, which keeps
 * the room a visitor stands in clear from anywhere short of its far corners
 * (the largest, the atrium, is 24 x 18 m), and fog is total at 72 m, about four
 * rooms down the enfilade. The far wall of a room two doorways away, 35-41 m
 * off, is 30-40% fogged: enough to read as depth and to soften the edge where
 * the drawn rooms stop, without greying out the room next door.
 */
export const FOG = Object.freeze({ near: 20, far: 72 });

/** The haze colour, linear: `PALETTE.concrete` scaled by `HAZE_FACTOR`. */
export function hazeColor() {
  return new THREE.Color(PALETTE.concrete).multiplyScalar(HAZE_FACTOR);
}

/**
 * Stops for the sky background, painted on an equirect canvas (t = 0 is the
 * zenith, 0.5 the horizon): pale cool overhead, through the mid cool tone, to a
 * flat haze band from 0.44 to 0.62 that straddles the horizon, darkening below.
 *
 * The band is flat on purpose. A visitor looking through a run of doorways sees
 * the sky at eye level, so that band and the fog have to be the same colour
 * for a fogged far wall to melt into it rather than stand against it.
 */
export function skyStops() {
  const haze = hazeColor();
  return [
    { offset: 0, color: new THREE.Color(PALETTE.coolRamp[2]) },
    { offset: 0.3, color: new THREE.Color(PALETTE.coolRamp[1]) },
    { offset: 0.44, color: haze.clone() },
    { offset: 0.62, color: haze.clone() },
    { offset: 1, color: haze.clone().multiplyScalar(0.55) },
  ];
}

/**
 * The fog colour that matches the sky's horizon band on screen.
 *
 * The band reaches the screen as an 8-bit sRGB canvas byte, decoded to linear
 * and multiplied by `SKY_INTENSITY`; the fog is mixed into lit surfaces in
 * linear light, and the background is never fogged. So the fog is the haze
 * quantised exactly as the canvas quantises it, times the same intensity:
 * linear about (0.258, 0.249, 0.231), #8b8984. Both then pass through the same
 * tone mapping, so a fully fogged wall and the sky behind it are one colour.
 */
export function fogColor() {
  return new THREE.Color(hazeColor().getHex()).multiplyScalar(SKY_INTENSITY);
}

/**
 * `scene.environmentIntensity` for the gradient: the image-based fill that every
 * material without its own envMap receives (concrete, oak, trim, panels).
 *
 * Kept at 0.1, the highest value measured to keep the alcove-vs-wall contrast
 * the architecture depends on (commit 67f6c82: a recess 34% darker than its wall
 * with no environment, 29% at 0.1, 16% at 0.5). An environment ignores shadow and
 * occlusion, so it lights a recess as much as the wall around it, which is
 * exactly what flattens one. Metal and glass get their reflection from the studio
 * map instead, at their own `envMapIntensity`, so this can stay low without
 * leaving them dull.
 */
export const ENVIRONMENT_INTENSITY = 0.1;

/** Blur, in radians, applied to the RoomEnvironment capture before prefiltering. */
export const ROOM_ENVIRONMENT_BLUR = 0.04;

/**
 * How bright RoomEnvironment's six softboxes are captured, as a fraction of
 * three's own values (emissive 17 to 100).
 *
 * three built that studio for product shots: softboxes of radiance 17 to 100
 * against walls near 0.5, made for a tone mapper to roll off. Here a metal face
 * that happens to point at one becomes a light source. Measured in the running
 * app, atrium spawn, HIGH, the scene pass read back as float: the HelloWorld
 * aluminium face reflected the stock studio at a median linear luminance of 4.6
 * (max 5.26; 0.16 with no studio, on the gradient at 0.1), every pixel of it over
 * the 1.05 bloom threshold, and 0.98% of the frame was over. At 8% the same face
 * reads 0.60 (max 0.65), and 0.28% of the frame is over, every sampled pixel on
 * the raked oak card beside it: the sun's highlight on glossy oak, which the oak
 * roughness fix removes.
 *
 * On a white metal sphere at aluminium's roughness 0.34, the stock studio spans
 * median 0.65, p99 12.2, max 22.3; at 8%, median 0.52, p90 0.87, p99 1.67, max
 * 2.07. The walls are lit by the studio's point light, not the softboxes, so the
 * median barely moves: the reflection keeps its brightness and its shape (the
 * brightest direction still four times the median, which is what reads as a
 * studio) and loses only the hot spots. Aluminium's specular colour is about
 * 0.43, so at its envMapIntensity of 0.55 its brightest reflection is about 0.49.
 */
export const STUDIO_LIGHT_SCALE = 0.08;

/**
 * Scales the emissive panels of a RoomEnvironment (its softboxes; the room and
 * the boxes in it are not emissive) by `scale`, in place. Returns how many were
 * scaled, so a three upgrade that reshapes the studio fails a test rather than
 * silently capturing it at full strength.
 */
export function dimStudioLights(room, scale) {
  let count = 0;
  room.traverse((object) => {
    const material = object.isMesh ? object.material : null;
    if (!material?.emissive || material.emissive.getHex() === 0) return;
    material.emissiveIntensity *= scale;
    count += 1;
  });
  return count;
}

/**
 * The brightest radiance the studio HDRI keeps (assetManifest ENVIRONMENT.studio,
 * Poly Haven White Studio 06).
 *
 * Measured over the 1024 x 512 file, weighted by solid angle: mean 0.57,
 * median 0.50, p90 0.68, p99 4.8, max 6.8. The top percent is the skylight
 * panels, and a mirror-smooth metal facing one would be a light source: brushed
 * steel at its envMapIntensity of 0.6 takes 0.58 of it, so at the raw 6.8 a
 * stand-off would bloom. At 3 the panels still read as the brightest thing in
 * every reflection, four to six times the median, which is what reads as a
 * studio, and the mean only falls to 0.54. No metal in the library reflects
 * past the bloom threshold from it (MaterialLibrary.test.js).
 */
export const STUDIO_MAX_RADIANCE = 3;

/**
 * The loaded studio HDRI, made ready for PMREM: every channel clamped to
 * `STUDIO_MAX_RADIANCE`, re-packed as half float (filterable on every WebGL 2
 * device, where float is only with an extension), equirect mapping, linear.
 *
 * `hdr` is what `Assets.loadHDR` resolves: a DataTexture whose `image.data` is
 * a Float32Array of RGBA. Returns a new texture and leaves `hdr` alone; the
 * caller may dispose it. The result stays on the CPU side as well, so a
 * restored context can capture it again (SceneEnvironment.rebuild).
 */
export function prepareStudio(hdr, maxRadiance = STUDIO_MAX_RADIANCE) {
  const { data, width, height } = hdr.image;
  const half = new Uint16Array(width * height * 4);
  const stride = data.length / (width * height);
  for (let i = 0, o = 0; o < half.length; i += stride, o += 4) {
    half[o] = DataUtils.toHalfFloat(Math.min(maxRadiance, data[i]));
    half[o + 1] = DataUtils.toHalfFloat(Math.min(maxRadiance, data[i + 1]));
    half[o + 2] = DataUtils.toHalfFloat(Math.min(maxRadiance, data[i + 2]));
    half[o + 3] = DataUtils.toHalfFloat(1);
  }
  const texture = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = hdr.flipY;
  texture.name = 'studio';
  texture.needsUpdate = true;
  return texture;
}

/**
 * Canvas sizes, 2:1 equirect. PMREMGenerator derives its cube size from an
 * equirect source as `width / 4`, so the gradient's 256 gives a 64 px cube, plenty
 * for a three-stop gradient seen only as diffuse fill. The sky is drawn directly:
 * with no blurriness, three converts an equirect background to a cube whose
 * faces are `height` square (WebGLEnvironments.getCube, r185), so 256 px, about
 * 0.35 degrees a texel, which keeps the edges of the horizon band clean.
 */
const GRADIENT_CANVAS = Object.freeze({ width: 256, height: 128 });
const SKY_CANVAS = Object.freeze({ width: 512, height: 256 });

/**
 * A canvas painted top to bottom with `stops`, one row at a time. Each row is
 * filled with `gradientCss`, the sRGB hex of the sampled colour, so the bytes
 * on the canvas are the palette's authored bytes and the sRGB-tagged texture
 * decodes them exactly once (see gradientCss for what the old paint did).
 */
export function paintGradientCanvas(stops, { width, height }) {
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  for (let y = 0; y < height; y += 1) {
    ctx.fillStyle = gradientCss(stops, y / (height - 1));
    ctx.fillRect(0, y, width, 1);
  }
  return canvas;
}

function equirectTexture(stops, size) {
  const texture = new THREE.CanvasTexture(paintGradientCanvas(stops, size));
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Everything the scene is lit by and seen against, apart from its lights:
 *
 *  - With the studio HDRI (`studio`, from `prepareStudio`): one PMREM of it,
 *    used twice. As `scene.environment` at `ENVIRONMENT_INTENSITY`, the soft
 *    ambient every non-reflective surface gets; its mean radiance (0.54
 *    clamped) is within a few percent of the gradient's it replaces, so the
 *    measured alcove-to-wall contrast holds at the same 0.1. And handed to
 *    `materials.setReflectionEnvironment`, so the metal, glass, amber, screens
 *    and the character reflect a real room at their own intensities: skylight
 *    panels that slide across a stem as a visitor walks past are most of what
 *    reads as metal.
 *  - Without it (Node, or the file failed to load): `scene.environment` is a
 *    PMREM of the palette gradient (cool sky, concrete horizon, oak ground),
 *    and reflections a PMREM of three's RoomEnvironment, a neutral studio of
 *    soft area lights dimmed to `STUDIO_LIGHT_SCALE`. The museum as it was.
 *  - `scene.background`: the sky, an equirect canvas of `skyStops`, drawn at
 *    `SKY_INTENSITY` with no blur. It used to be the environment PMREM itself,
 *    blurred, at 1.6.
 *  - `scene.fog`: linear `FOG` in the colour of the sky's horizon band, so a
 *    fogged far wall seen through a run of doorways melts into the sky behind it
 *    instead of standing against a bright void.
 *
 * No third-party network: the HDRI is a shipped file the boot loads, and the
 * rest is painted or built here.
 *
 * The PMREMs live only on the GPU, so a lost context takes them with it;
 * `rebuild()` makes them again, from the studio texture this keeps on the CPU,
 * and the owner calls it on the engine's `onContextRestored`. The sky is an
 * ordinary texture that three re-uploads by itself, and the fog is a uniform,
 * so neither needs rebuilding. The environment owns `studio` and disposes it.
 */
export class SceneEnvironment {
  constructor({ renderer, scene, materials = null, studio = null }) {
    this.renderer = renderer;
    this.scene = scene;
    this.materials = materials;
    this.studio = studio;
    this._gradientTarget = null;
    this._roomTarget = null;
    this._disposed = false;

    this._buildMaps();

    this.sky = equirectTexture(skyStops(), SKY_CANVAS);
    scene.background = this.sky;
    scene.backgroundIntensity = SKY_INTENSITY;
    scene.backgroundBlurriness = 0;

    this.fog = new THREE.Fog(fogColor(), FOG.near, FOG.far);
    scene.fog = this.fog;
  }

  /** The PMREM in `scene.environment`: the studio's, or the gradient's without one. */
  get environmentTexture() { return (this._gradientTarget ?? this._roomTarget)?.texture ?? null; }

  /** The PMREM the reflective materials use: the studio HDRI's, or RoomEnvironment's. */
  get reflectionTexture() { return this._roomTarget?.texture ?? null; }

  /**
   * Rebuilds both PMREMs, for a restored context. The sky and fog are kept. The
   * old maps are freed only if the live context made them (`_release`).
   */
  rebuild() {
    if (this._disposed) return;
    this._disposeMaps();
    this._buildMaps();
  }

  _buildMaps() {
    // One generator for both: it reallocates its ping-pong target when the
    // second capture's size differs, and both are done with it after this.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    if (this.studio) {
      try {
        this._roomTarget = pmrem.fromEquirectangular(this.studio);
      } finally {
        pmrem.dispose();
      }
      this.scene.environment = this._roomTarget.texture;
      this.scene.environmentIntensity = ENVIRONMENT_INTENSITY;
      this.materials?.setReflectionEnvironment(this._roomTarget.texture);
      return;
    }
    try {
      const gradient = equirectTexture(gradientStops(), GRADIENT_CANVAS);
      try {
        this._gradientTarget = pmrem.fromEquirectangular(gradient);
      } finally {
        gradient.dispose();
      }
      const room = new RoomEnvironment();
      dimStudioLights(room, STUDIO_LIGHT_SCALE);
      try {
        this._roomTarget = pmrem.fromScene(room, ROOM_ENVIRONMENT_BLUR);
      } finally {
        room.dispose();
      }
    } finally {
      pmrem.dispose();
    }

    this.scene.environment = this._gradientTarget.texture;
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY;
    this.materials?.setReflectionEnvironment(this._roomTarget.texture);
  }

  _disposeMaps() {
    if (this.environmentTexture && this.scene.environment === this.environmentTexture) {
      this.scene.environment = null;
    }
    this._release(this._gradientTarget);
    this._release(this._roomTarget);
    this._gradientTarget = null;
    this._roomTarget = null;
  }

  /**
   * Frees a PMREM target, unless it was made in a context that has since been
   * lost, in which case it is only dropped.
   *
   * A restored context starts three with a new properties map, so a target from
   * before the loss is not in it. Disposing one anyway runs the deallocation three
   * registered back then, which deletes GL objects from the lost context, and
   * WebGL rejects each with "INVALID_OPERATION: delete: object does not belong to
   * this context". Measured on a forced loss and restore: five warnings per
   * rebuild (a texture and a framebuffer for each map, and the studio capture's
   * depth renderbuffer), and the error flag left set for whoever calls
   * `getError()` next. Those objects went with the old context; there is nothing
   * left to free.
   *
   * A renderer with no `properties` (a test double) is treated as live.
   */
  _release(target) {
    if (!target) return;
    const live = this.renderer.properties?.has?.(target) ?? true;
    if (live) target.dispose();
  }

  /** Frees the PMREMs and the sky, and takes back what it put on the scene. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.materials?.setReflectionEnvironment(null);
    this._disposeMaps();
    if (this.scene.background === this.sky) this.scene.background = null;
    if (this.scene.fog === this.fog) this.scene.fog = null;
    this.sky.dispose();
    this.studio?.dispose();
  }
}
