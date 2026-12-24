import * as THREE from 'three';
import { Signal } from '../core/Signals.js';
import { SectorGraph } from './SectorGraph.js';
import { LightRig } from './build/LightRig.js';
import { SpotPool } from './build/SpotPool.js';
import { assignSlots } from './SpotAssignment.js';

/**
 * Fixed steps between spot reassignments while the visitor stays in one
 * sector: half a second at 60 Hz. A sector change reassigns at once. Within a
 * sector the only thing that changes the ranking is the visitor walking, and
 * at 1.8 m/s half a second is under a metre, well inside the 2 m hysteresis
 * SpotAssignment gives an incumbent.
 */
export const SPOT_REASSIGN_STEPS = 30;

/**
 * Taken off the score (metres) of every spot in the sector the visitor is in,
 * so the room they are standing in is always lit before any neighbour. No
 * sector holds more spots than the smallest pool (4), so this never starves a
 * neighbour of a slot it could have had for nothing.
 */
export const ACTIVE_SECTOR_SPOT_BONUS = 100;

/**
 * Metres added on every side of a shared-wall slab before testing it against
 * the view frustum. Some sector bounds abut exactly (Foundations | Algorithms
 * at x = 9, then x = 25 and x = 41), so their intersection is a zero-thickness
 * plane; the margin gives every slab depth and keeps a doorway at the
 * frustum's edge from flickering its far room in and out.
 */
export const PORTAL_SLAB_MARGIN = 0.5;

const boxOf = (bounds) => new THREE.Box3(
  new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.min.z),
  new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.max.z),
);

/**
 * Owns the sector collection and decides what is visible.
 *
 * Sector membership is resolved by bounds test, falling back to the nearest
 * sector centre so the visitor is never in limbo between rooms.
 *
 * It also owns the museum's lights: the persistent sun-and-sky rig, and the
 * fixed pool of spot lights the exhibits' spots are moved into after the wings
 * load (see `harvestExhibitSpots`), so walking never changes the light count.
 */
export class Museum {
  /**
   * @param {object} args
   * @param {THREE.Object3D} args.scene
   * @param {import('../core/Quality.js').Quality} args.quality
   * @param {THREE.Camera|null} [args.camera]  the view camera; its heading leads
   *   the shadow frustum (see LightRig.follow). Without one the frustum is
   *   centred on the visitor, as it always was.
   */
  constructor({ scene, quality, camera = null }) {
    this.scene = scene;
    this.quality = quality;
    this.camera = camera;

    this.graph = new SectorGraph();
    this.sectors = new Map();
    this.activeSectorId = null;
    this.onSectorChange = new Signal('museum:sector');

    this.lightRig = new LightRig({ preset: 'atrium', quality });
    this.scene.add(this.lightRig.group);

    this.spotPool = new SpotPool({ scene, size: quality?.settings?.spotPoolSize ?? 0 });
    /** Every harvested spot, as a world-space descriptor with its sector id. */
    this._spots = [];
    this._spotById = new Map();
    /** The last assignment: one spot id (or null) per pool slot. */
    this._spotSlots = [];
    this._spotStep = 0;
    this._spotsLit = false;

    /** Sectors two doorways away, to the hop-1 sectors they are reached through. */
    this._hopTwo = new Map();
    this._slabs = new Map();
    this._frustum = new THREE.Frustum();
    this._viewProjection = new THREE.Matrix4();
    /** While prewarming: every sector's visibility from before, to restore. */
    this._savedVisibility = null;

    this._centre = new THREE.Vector3();
    this._probe = new THREE.Vector3();
    this._forward = new THREE.Vector3();

    this._unsubscribeQuality = quality?.onChange?.on?.(() => this._applyQuality()) ?? null;
  }

  addSector(sector, neighbors = []) {
    this.sectors.set(sector.id, sector);
    this.graph.add(sector.id, neighbors);
    this.scene.add(sector.group);
    return sector;
  }

  get activeSector() { return this.sectors.get(this.activeSectorId) ?? null; }

  /** The harvested spot descriptors (for verification). */
  get spots() { return this._spots; }

  /** Resolve which sector a point belongs to. */
  sectorAt(point) {
    for (const sector of this.sectors.values()) {
      if (sector.contains(point)) return sector.id;
    }

    let best = null;
    let bestDistance = Infinity;
    for (const sector of this.sectors.values()) {
      this._centre.set(
        (sector.bounds.min.x + sector.bounds.max.x) / 2,
        (sector.bounds.min.y + sector.bounds.max.y) / 2,
        (sector.bounds.min.z + sector.bounds.max.z) / 2,
      );
      const distance = this._centre.distanceToSquared(point);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = sector.id;
      }
    }
    return best;
  }

  update(dt, characterPosition, { dockedExhibit = null } = {}) {
    this._probe.copy(characterPosition);
    const resolved = this.sectorAt(this._probe);

    if (resolved !== this.activeSectorId) {
      const from = this.activeSectorId;
      this.activeSectorId = resolved;
      this._applyVisibility();
      const preset = this.sectors.get(resolved)?.lightPreset;
      if (preset) this.setLightPreset(preset);
      this._reassignSpots();
      this.onSectorChange.emit({ from, to: resolved });
    } else if ((this._spotStep += 1) >= SPOT_REASSIGN_STEPS) {
      this._reassignSpots();
    }

    this.lightRig.tick(dt);
    this.lightRig.follow(characterPosition, this._forwardXZ());
    this.spotPool.tick(dt);

    for (const sector of this.sectors.values()) {
      sector.tick(dt, { active: sector.id === this.activeSectorId, dockedExhibit, visitor: characterPosition });
    }
  }

  /**
   * Move every exhibit's SpotLight into the pool. Call once, after `loadWings`
   * and before the first frame (main.js does, ahead of the prewarm).
   *
   * Each spot is recorded in world space with its sector, then removed from
   * the sector's group with its target and disposed: from here on a spot is
   * data the pool's lights take turns to show. No presenter changes. Their spots
   * are built once and never touched again (checked across all 16), so lifting
   * them out leaves nothing reaching for a light that is gone.
   *
   * Safe to call again; a second call finds nothing left to harvest.
   *
   * @returns {number} how many spots this call harvested
   */
  harvestExhibitSpots() {
    let harvested = 0;
    for (const sector of this.sectors.values()) {
      sector.group.updateWorldMatrix(true, true);
      const found = [];
      sector.group.traverse((object) => { if (object.isSpotLight) found.push(object); });
      for (const light of found) {
        const index = this._spots.filter((spot) => spot.sectorId === sector.id).length;
        const spot = {
          sectorId: sector.id,
          id: `${sector.id}#${index}`,
          position: light.getWorldPosition(new THREE.Vector3()),
          target: light.target.getWorldPosition(new THREE.Vector3()),
          color: light.color.clone(),
          intensity: light.intensity,
          distance: light.distance,
          angle: light.angle,
          penumbra: light.penumbra,
          decay: light.decay,
        };
        this._spots.push(spot);
        this._spotById.set(spot.id, spot);
        light.target.removeFromParent();
        light.removeFromParent();
        light.dispose();
        harvested += 1;
      }
    }
    if (this.activeSectorId !== null) this._reassignSpots();
    return harvested;
  }

  /**
   * Show the sectors two doorways away whose doorway is in view (MEDIUM and
   * HIGH). Call once per rendered frame, after the camera has its final pose
   * and immediately before rendering.
   *
   * The doorways line up down the enfilade, so from Foundations a visitor sees
   * through Algorithms into Data Structures; at depth 1 that line of sight
   * ended in the sky, a bright void. Showing every hop-2 sector all the time
   * would pay their draws on frames that cannot see them, so a hop-2 sector is
   * shown only while the slab of wall it shares with a hop-1 sector intersects
   * the view frustum. Conservative: it ignores occlusion, and a pair whose
   * bounds do not meet counts as in view.
   *
   * @param {THREE.Camera} [camera]
   */
  updatePortalVisibility(camera = this.camera) {
    if (this._savedVisibility || !camera || this._hopTwo.size === 0) return;
    camera.updateMatrixWorld();
    this._viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._viewProjection);
    for (const [farId, vias] of this._hopTwo) {
      const sector = this.sectors.get(farId);
      if (!sector) continue;
      let show = false;
      for (const viaId of vias) {
        const slab = this._portalSlab(viaId, farId);
        if (slab === null || this._frustum.intersectsBox(slab)) {
          show = true;
          break;
        }
      }
      if (sector.visible !== show) sector.setVisible(show);
    }
  }

  /**
   * Make every sector visible for the shader prewarm (Engine.prewarm), so
   * every program and upload the visit can need happens behind the loader.
   */
  showAllForPrewarm() {
    if (!this._savedVisibility) {
      this._savedVisibility = { active: this.activeSectorId, visible: new Map() };
      for (const [id, sector] of this.sectors) this._savedVisibility.visible.set(id, sector.visible);
    }
    for (const sector of this.sectors.values()) sector.setVisible(true);
  }

  /** Undo `showAllForPrewarm`. */
  restoreVisibility() {
    const saved = this._savedVisibility;
    if (!saved) return;
    this._savedVisibility = null;
    if (saved.active !== this.activeSectorId) {
      this._applyVisibility();
      return;
    }
    for (const [id, sector] of this.sectors) sector.setVisible(saved.visible.get(id) ?? false);
  }

  /**
   * The active sector and its neighbours, and, on a tier with `sectorDepth`
   * 2, the list of hop-2 sectors `updatePortalVisibility` may add while their
   * doorway is in view. Hop-2 sectors start hidden.
   */
  _applyVisibility() {
    const visible = this.graph.visibleFrom(this.activeSectorId, 1);
    if (!this._savedVisibility) {
      for (const sector of this.sectors.values()) {
        sector.setVisible(visible.has(sector.id));
      }
    }
    const depth = this.quality?.settings?.sectorDepth ?? 1;
    this._hopTwo = depth >= 2 && this.activeSectorId !== null
      ? this.graph.hopTwo(this.activeSectorId)
      : new Map();
  }

  /**
   * The wall two sectors share, as a box to test against the view frustum:
   * the intersection of their bounds, grown by PORTAL_SLAB_MARGIN. Null when
   * the bounds do not meet, which `updatePortalVisibility` treats as in view.
   * Bounds never move, so each pair is computed once.
   */
  _portalSlab(aId, bId) {
    const key = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
    if (this._slabs.has(key)) return this._slabs.get(key);
    const a = this.sectors.get(aId);
    const b = this.sectors.get(bId);
    let slab = null;
    if (a && b) {
      const box = boxOf(a.bounds).intersect(boxOf(b.bounds));
      if (!box.isEmpty()) slab = box.expandByScalar(PORTAL_SLAB_MARGIN);
    }
    this._slabs.set(key, slab);
    return slab;
  }

  /**
   * Decide which spots fill the pool: the spots of the active sector and its
   * neighbours, nearest to the visitor first, the active sector's always ahead
   * (ACTIVE_SECTOR_SPOT_BONUS). Distance is measured to what a spot lights, its
   * target on the exhibit, not to the fixture overhead. SpotAssignment keeps
   * incumbents in their slots and gives them a 2 m edge, so slots do not churn.
   *
   * The first assignment that lights anything does so at once rather than
   * fading in, so the opening frames are not unlit.
   */
  _reassignSpots() {
    this._spotStep = 0;
    const candidates = [];
    if (this.activeSectorId !== null) {
      const nearby = this.graph.visibleFrom(this.activeSectorId, 1);
      for (const spot of this._spots) {
        if (!nearby.has(spot.sectorId)) continue;
        const bonus = spot.sectorId === this.activeSectorId ? ACTIVE_SECTOR_SPOT_BONUS : 0;
        candidates.push({ id: spot.id, score: spot.target.distanceTo(this._probe) - bonus });
      }
    }
    this._spotSlots = assignSlots({ previous: this._spotSlots, candidates, size: this.spotPool.size });
    const immediate = !this._spotsLit;
    this.spotPool.apply(
      this._spotSlots.map((id) => (id === null ? null : this._spotById.get(id) ?? null)),
      { immediate },
    );
    if (this._spotSlots.some((id) => id !== null)) this._spotsLit = true;
  }

  /** A tier change: the pool's size, the visibility depth, and a fresh assignment. */
  _applyQuality() {
    this.spotPool.resize(this.quality.settings.spotPoolSize);
    this._applyVisibility();
    this._reassignSpots();
  }

  /** Tears down every sector, the light rig and the spot pool. */
  dispose() {
    this._unsubscribeQuality?.();
    this._unsubscribeQuality = null;
    for (const sector of this.sectors.values()) sector.dispose();
    this.sectors.clear();
    this._spots.length = 0;
    this._spotById.clear();
    this._hopTwo = new Map();
    this._slabs.clear();
    this.scene.remove(this.lightRig.group);
    this.lightRig.dispose();
    this.spotPool.dispose();
  }

  /**
   * Light toward a wing's temperature when crossing into it.
   *
   * The same rig, re-targeted: it used to be removed, disposed and rebuilt here,
   * which popped the colour, reallocated the shadow map at every doorway, and
   * froze whatever shadow settings the tier had when it was built. The rig now
   * cross-fades in `update` (LightRig.tick) and follows the tier on its own.
   */
  setLightPreset(preset) {
    if (preset === this.lightRig.preset) return;
    this.lightRig.setPreset(preset);
  }

  /**
   * The camera's horizontal heading, unit length, or null when there is no
   * camera or it looks straight up or down. `getWorldDirection` brings the
   * camera's world matrix up to date first, so a pose the camera rig set this
   * step is the one read.
   */
  _forwardXZ() {
    if (!this.camera) return null;
    const f = this.camera.getWorldDirection(this._forward);
    f.y = 0;
    const length = Math.hypot(f.x, f.z);
    if (length < 1e-3) return null;
    return f.multiplyScalar(1 / length);
  }
}
