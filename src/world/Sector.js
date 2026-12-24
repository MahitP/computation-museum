import * as THREE from 'three';

/**
 * One visibility and tick unit. A sector owns its geometry group, its exhibits,
 * and its light rig. Hiding a sector costs one boolean; ticking is skipped
 * entirely when it is not the active sector.
 */
export class Sector {
  constructor({ id, bounds, lightPreset = 'atrium' }) {
    this.id = id;
    this.bounds = bounds;
    this.lightPreset = lightPreset;
    this.exhibits = [];
    /** Large things in the room nobody operates: `{ group, tick(dt, { visitor }), dispose() }`. */
    this.installations = [];

    this.group = new THREE.Group();
    this.group.name = `sector:${id}`;
    this.group.visible = false;

    this._box = new THREE.Box3(
      new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.min.z),
      new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.max.z),
    );
  }

  add(object3D) {
    this.group.add(object3D);
    return this;
  }

  /**
   * Adds a built exhibit, and registers its colliders (Exhibit.registerColliders)
   * here, in the one call every wing already makes for every exhibit, so that
   * none can reach the museum without them. After `add`, so the group's world
   * placement is final when its footprints are read.
   */
  addExhibit(exhibit) {
    this.exhibits.push(exhibit);
    this.group.add(exhibit.group);
    exhibit.registerColliders?.();
    return this;
  }

  addInstallation(installation) {
    this.installations.push(installation);
    this.group.add(installation.group);
    return this;
  }

  get visible() { return this.group.visible; }

  setVisible(visible) { this.group.visible = visible; }

  /**
   * Tears the sector down: its exhibits first, then the geometry of its own
   * architecture.
   *
   * This is the link that was missing. Roughly forty `dispose()` methods across
   * the exhibits and their components were correct, careful, and completely
   * unreachable — nothing ever disposed an exhibit, a sector, or the museum, so
   * every one of them was dead code that looked load-bearing.
   *
   * Exhibits go first, because they own troika text whose own teardown matters and
   * which the geometry sweep below cannot see. Then geometries are disposed by
   * traversal.
   *
   * **Materials are deliberately left alone.** They come from the shared
   * `MaterialLibrary`, so a sector disposing them would blank every other sector
   * that asked for the same concrete. The library disposes its own at teardown.
   */
  dispose() {
    for (const exhibit of this.exhibits) {
      exhibit.dispose?.();
      // Separately as well, because a presenter that overrides `dispose` without
      // calling `super.dispose()` (nine of the sixteen do) would otherwise leak
      // the base class's briefing and its troika text. Calling it here cannot be
      // forgotten by the next presenter added, and it is idempotent.
      exhibit.disposeBriefing?.();
    }
    this.exhibits.length = 0;
    for (const installation of this.installations.splice(0)) installation.dispose();

    this.group.traverse((node) => {
      node.geometry?.dispose?.();
      // Lights hold shadow map render targets of their own.
      node.dispose?.();
    });
    this.group.parent?.remove(this.group);
    this.group.clear();
  }

  contains(point) { return this._box.containsPoint(point); }

  /**
   * Only the active sector's exhibits tick. Deep exhibits additionally gate
   * their own heavy work on being docked. Installations move whenever they can be
   * seen, so one is already going when it is first glimpsed through a doorway.
   */
  tick(dt, { active, dockedExhibit = null, visitor = null }) {
    if (this.visible) for (const installation of this.installations) installation.tick(dt, { visitor });
    if (!active) return;
    for (const exhibit of this.exhibits) {
      exhibit.tick(dt, { docked: exhibit === dockedExhibit });
    }
  }
}
