import * as THREE from 'three';

/**
 * A soft dark blob on the ground under the character, on every tier.
 *
 * Part of "the robot floats" was simply that nothing joined it to the floor. On
 * LOW there are no shadows at all, and on MEDIUM/HIGH the sun's shadow falls
 * where the sun puts it, 58 degrees up and off to one side, so the feet still
 * meet a floor that shows no sign of them. Real contact always darkens the
 * ground directly underneath, because the body blocks the sky there, and that is
 * the cue the eye reads as "standing on". One textured quad provides it: one
 * draw, about 0.02 ms.
 *
 * It is stronger on LOW (0.55), where it is the only grounding cue, than on
 * MEDIUM/HIGH (0.3), where it sits under a real shadow and only has to add the
 * contact term. As the body leaves the ground the blob fades and tightens, so a
 * jump reads as a jump.
 *
 * The math is pure and exported for tests. The class needs three.js and no DOM:
 * its alpha map is a `DataTexture`, so it builds identically in a browser and
 * under Node.
 */

export const CONTACT = Object.freeze({
  /** Edge length of the quad, metres: a little wider than the capsule's 0.64 m. */
  SIZE: 1.1,
  /** Height above the ground at which the blob has faded out completely. */
  FADE_H: 1.2,
  /** Scale the blob shrinks to at `FADE_H`: a body further up blocks less of the sky. */
  MIN_SCALE: 0.7,
  /** Lift off the ground plane along its normal, metres; polygon offset does the rest. */
  LIFT: 0.004,
  /** Alpha map resolution: a soft radial ramp needs no more. */
  TEXTURE_PX: 128,
  /** Below this opacity the mesh is hidden outright, so it costs no draw. */
  VISIBLE_MIN: 0.01,
});

/**
 * Tier strengths used until (and wherever) the quality tier does not say. They
 * match the tier table's `contactShadowOpacity`: stronger with no real shadow.
 */
export const CONTACT_OPACITY = Object.freeze({ withShadows: 0.3, withoutShadows: 0.55 });

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** GLSL-style smoothstep. */
function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** How far through the fade a height is, 0 on the ground to 1 at `FADE_H`. Negative heights count as 0. */
export function contactFade(heightAboveGround) {
  return Number.isFinite(heightAboveGround) ? clamp01(heightAboveGround / CONTACT.FADE_H) : 1;
}

/**
 * Opacity at a height: `base·(1-t)²`. Quadratic so the blob is nearly full
 * strength through the small heights of a walk cycle and the first part of a
 * jump, then drops away, instead of visibly thinning at every step.
 */
export function contactShadowOpacity(base, heightAboveGround) {
  const t = contactFade(heightAboveGround);
  return base * (1 - t) * (1 - t);
}

/** Uniform scale at a height: 1 on the ground, `MIN_SCALE` at `FADE_H` and above. */
export function contactShadowScale(heightAboveGround) {
  return 1 - (1 - CONTACT.MIN_SCALE) * contactFade(heightAboveGround);
}

/**
 * Alpha at a radius `r` from the centre, in quad units (0.5 is the edge of the
 * quad). `(1 - smoothstep(0, 0.5, r))^1.5`: a smooth dome with no visible rim,
 * reaching exactly 0 at the edge so the square quad never shows.
 */
export function radialAlpha(r) {
  return (1 - smoothstep(0, 0.5, r)) ** 1.5;
}

/**
 * The radial ramp as RGBA bytes, `px` square, sampled at pixel centres. Grey in
 * every colour channel (three's alphaMap reads green), opaque alpha.
 */
export function radialAlphaBytes(px = CONTACT.TEXTURE_PX) {
  const data = new Uint8Array(px * px * 4);
  for (let row = 0; row < px; row += 1) {
    for (let col = 0; col < px; col += 1) {
      const r = Math.hypot((col + 0.5) / px - 0.5, (row + 0.5) / px - 0.5);
      const v = Math.round(radialAlpha(r) * 255);
      const i = (row * px + col) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}

/**
 * The tier's base opacity. Reads `contactShadowOpacity` from the tier settings;
 * where a tier does not define it, falls back on whether that tier has real
 * shadows, which is what the value depends on.
 */
export function contactShadowBaseOpacity(settings) {
  if (Number.isFinite(settings?.contactShadowOpacity)) return settings.contactShadowOpacity;
  return settings?.shadowsEnabled === false ? CONTACT_OPACITY.withoutShadows : CONTACT_OPACITY.withShadows;
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * The blob itself. The owner adds `object3D` to the scene; the character calls
 * `place` once per rendered frame with the interpolated ground point under it.
 */
export class ContactShadow {
  constructor({ quality = null } = {}) {
    this.quality = quality;
    this._base = contactShadowBaseOpacity(quality?.settings);
    this._height = 0;
    this._placed = false;
    this._enabled = true;
    this._normal = new THREE.Vector3(0, 1, 0);

    this.texture = new THREE.DataTexture(
      radialAlphaBytes(CONTACT.TEXTURE_PX), CONTACT.TEXTURE_PX, CONTACT.TEXTURE_PX, THREE.RGBAFormat,
    );
    // Data, not colour: the ramp is coverage and must not be sRGB-decoded.
    this.texture.colorSpace = THREE.NoColorSpace;
    // DataTexture defaults to nearest filtering with no mipmaps, which would show
    // the 128 px grid as stair-steps up close and shimmer from across a room.
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.needsUpdate = true;

    this.material = new THREE.MeshBasicMaterial({
      color: 0x000000,
      alphaMap: this.texture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      // Pull it toward the camera in depth, so it never z-fights the floor it
      // lies on, whatever the floor's own slope or the camera distance.
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const geometry = new THREE.PlaneGeometry(CONTACT.SIZE, CONTACT.SIZE).rotateX(-Math.PI / 2);
    this.object3D = new THREE.Mesh(geometry, this.material);
    this.object3D.name = 'contactShadow';
    // After the opaque pass, so it darkens the floor already drawn under it.
    this.object3D.renderOrder = 2;
    this.object3D.castShadow = false;
    this.object3D.receiveShadow = false;
    // Hidden until the first `place`: a blob at the world origin on the first
    // frame would be a visible glitch in the atrium.
    this.object3D.visible = false;

    this._unsubscribe = quality?.onChange?.on?.(({ settings } = {}) => {
      this._base = contactShadowBaseOpacity(settings ?? quality.settings);
      this._apply();
    }) ?? null;
  }

  /** The tier's base opacity currently in force. */
  get baseOpacity() { return this._base; }

  /**
   * Put the blob on the ground.
   *
   * @param {{x: number, y: number, z: number}|null} point  ground point under the body; null hides it
   * @param {{x: number, y: number, z: number}|null} normal  ground normal there; null means flat
   * @param {number} heightAboveGround  metres from the ground to the body's sole (0 when standing)
   */
  place(point, normal, heightAboveGround = 0) {
    if (!point) {
      this._placed = false;
      this._apply();
      return;
    }
    const n = this._normal;
    if (normal) n.set(normal.x, normal.y, normal.z);
    else n.copy(UP);
    if (!(n.lengthSq() > 1e-12)) n.copy(UP);
    n.normalize();

    const mesh = this.object3D;
    mesh.position.set(point.x, point.y, point.z).addScaledVector(n, CONTACT.LIFT);
    mesh.quaternion.setFromUnitVectors(UP, n);
    const s = contactShadowScale(heightAboveGround);
    mesh.scale.set(s, 1, s);
    this._height = heightAboveGround;
    this._placed = true;
    this._apply();
  }

  /**
   * Show or hide independently of placement, for when the body itself is
   * hidden (docked at an exhibit, or the camera inside it). Composes with the
   * fade: an enabled blob still hides when its opacity has faded out.
   */
  setVisible(visible) {
    this._enabled = Boolean(visible);
    this._apply();
  }

  _apply() {
    const opacity = contactShadowOpacity(this._base, this._height);
    this.material.opacity = opacity;
    this.object3D.visible = this._enabled && this._placed && opacity > CONTACT.VISIBLE_MIN;
  }

  dispose() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    this.object3D.removeFromParent();
    this.object3D.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
