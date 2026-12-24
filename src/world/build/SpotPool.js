import * as THREE from 'three';

/**
 * Time constant of a slot's fade, in seconds. Short, because the slots that
 * change are mostly far ones (a neighbouring room's alcove giving way to a
 * nearer one): 63% in 0.12 s, settled (98%) in about half a second.
 */
export const SPOT_FADE_TAU = 0.12;

/**
 * A slot that has to change spots first fades its current one out, and swaps
 * once it is down to this fraction of that spot's intensity. A cut at full
 * strength is a visible pop in a room seen through a doorway; at 5% it is not.
 * From full that takes ln(20) x 0.12 = 0.36 s.
 */
export const SPOT_SWAP_FRACTION = 0.05;

/** Below this an outgoing light counts as dark whatever its own intensity. */
const DARK = 1e-4;

const sameSpot = (a, b) => (a?.id ?? null) === (b?.id ?? null);

/**
 * A fixed number of SpotLights that the exhibits' spots take turns to occupy.
 *
 * three.js counts the lights it collects from the visible scene, and that count
 * is part of every lit program's key. Each of the 16 exhibits used to parent
 * its own SpotLight inside its sector, so the count changed with which sectors
 * were visible (2 in the atrium's depth-1 set, 8 in Data Structures'), and the
 * first visit to each new count recompiled every lit material in view, a hitch
 * exactly at a doorway (audit-3). This pool never changes size while walking:
 * its lights are always in the scene and always visible, and an unused slot is
 * simply at intensity 0. Only a tier change resizes it (4 / 6 / 8), and a tier
 * change compiles the new count's programs for every room at once
 * (Engine.recompile, wired in main.js), so no doorway after it compiles either.
 *
 * Which spot fills which slot is decided elsewhere (SpotAssignment, driven by
 * Museum); this class only makes the lights follow that decision without
 * popping. A slot keeping its spot eases toward the spot's intensity; a slot
 * changing spots fades out, swaps (position, aim, colour, cone, falloff), and
 * fades back in from 0.
 *
 * A descriptor is `{ id, position, target, color, intensity, distance, angle,
 * penumbra, decay }`, with world-space position and target: the pool's group
 * sits at the scene root untransformed, so world is local here.
 */
export class SpotPool {
  /**
   * @param {object} [args]
   * @param {THREE.Object3D|null} [args.scene]  the group is added to it
   * @param {number} [args.size]  number of lights
   */
  constructor({ scene = null, size = 0 } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'spotPool';
    /** @type {{light: THREE.SpotLight, current: object|null, next: object|null}[]} */
    this._slots = [];
    this.resize(size);
    scene?.add(this.group);
  }

  /** Number of lights, used or not. */
  get size() { return this._slots.length; }

  /** The lights, in slot order. */
  get lights() { return this._slots.map((slot) => slot.light); }

  /** The descriptor each slot is lit by right now, or null (for verification). */
  get occupants() { return this._slots.map((slot) => slot.current); }

  /**
   * Change the number of lights. New ones arrive dark; removed ones go from
   * the end. This changes the lights hash, so it belongs to a tier change.
   */
  resize(size) {
    const n = Math.max(0, Math.floor(Number.isFinite(size) ? size : 0));
    while (this._slots.length > n) {
      const { light } = this._slots.pop();
      this.group.remove(light, light.target);
      light.dispose();
    }
    while (this._slots.length < n) {
      const light = new THREE.SpotLight(0xffffff, 0);
      light.castShadow = false;
      light.name = `spotPool:${this._slots.length}`;
      this.group.add(light, light.target);
      this._slots.push({ light, current: null, next: null });
    }
  }

  /**
   * Ask each slot for a spot: `descriptors[i]` for slot i, null for none.
   * Entries past the pool's size are ignored and missing entries mean null.
   *
   * @param {Array<object|null>} descriptors
   * @param {{immediate?: boolean}} [options]  immediate swaps and lights at once,
   *   for the first assignment of a visit, when there is nothing on screen to
   *   pop and a fade-in would show the opening frames unlit.
   */
  apply(descriptors, { immediate = false } = {}) {
    this._slots.forEach((slot, i) => {
      slot.next = descriptors?.[i] ?? null;
      if (immediate) {
        this._configure(slot, slot.next);
        slot.light.intensity = slot.current?.intensity ?? 0;
      } else if (!sameSpot(slot.current, slot.next) && this._isDark(slot)) {
        // Nothing lit to fade out (an empty slot, or one still fading in from
        // 0): take the new spot now and fade it in.
        this._configure(slot, slot.next);
        slot.light.intensity = 0;
      }
    });
  }

  /** Advance every fade by `dt` seconds: k = 1 - exp(-dt / tau). */
  tick(dt) {
    if (!(dt > 0)) return;
    const k = 1 - Math.exp(-dt / SPOT_FADE_TAU);
    for (const slot of this._slots) {
      const { light } = slot;
      if (sameSpot(slot.current, slot.next)) {
        const target = slot.current?.intensity ?? 0;
        light.intensity += (target - light.intensity) * k;
      } else {
        light.intensity -= light.intensity * k;
        if (this._isDark(slot)) {
          this._configure(slot, slot.next);
          light.intensity = 0;
        }
      }
    }
  }

  dispose() {
    this.resize(0);
    this.group.removeFromParent();
  }

  _isDark(slot) {
    const outgoing = slot.current?.intensity ?? 0;
    return slot.light.intensity <= Math.max(DARK, SPOT_SWAP_FRACTION * outgoing);
  }

  /** Copy a spot's light onto a slot, or park the slot dark. */
  _configure(slot, desc) {
    slot.current = desc;
    if (!desc) return;
    const { light } = slot;
    light.position.set(desc.position.x, desc.position.y, desc.position.z);
    light.target.position.set(desc.target.x, desc.target.y, desc.target.z);
    light.color.set(desc.color);
    light.distance = desc.distance;
    light.angle = desc.angle;
    light.penumbra = desc.penumbra;
    light.decay = desc.decay;
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
  }
}
