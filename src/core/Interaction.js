import { Signal } from './Signals.js';
import { FOCUS } from './Input.js';
import { nearestExhibit } from '../exhibits/Exhibit.js';
import { yawToward } from '../character/Locomotion.js';
import { BODY } from '../character/Body.js';

export const DOCK = {
  FREE: 'free',
  DOCKING: 'docking',
  DOCKED: 'docked',
  RELEASING: 'releasing',
};

/**
 * The engage lifecycle: proximity → dock → operate → release.
 *
 * Escape is honoured in every state, including mid-dock, so a visitor can never
 * be trapped inside a camera transition. Intent is forwarded to an exhibit only
 * once the camera has actually arrived, so typing cannot begin before the panel
 * is readable.
 */
export class Interaction {
  /**
   * `registry`, when given, is read live every update — so an exhibit
   * registered after construction (the normal case: wings build and register
   * their exhibits well after boot wires up Interaction) becomes a candidate
   * immediately, with no dependence on registration order. `exhibits` is a
   * static fallback for callers (tests, mainly) that have no registry.
   */
  constructor({ input, cameraRig, character, ledger, exhibits = [], registry = null }) {
    this.input = input;
    this.cameraRig = cameraRig;
    this.character = character;
    this.ledger = ledger;
    this.registry = registry;
    this._exhibits = exhibits;

    this.state = DOCK.FREE;
    this.candidate = null;
    this.engaged = null;

    this.onEngage = new Signal('interaction:engage');
    this.onRelease = new Signal('interaction:release');
  }

  /** Live view: the registry's current contents when one is set, else the static fallback. */
  get exhibits() { return this.registry ? this.registry.all : this._exhibits; }

  setExhibits(exhibits) { this._exhibits = exhibits; }

  /**
   * @param position the character's capsule centre (`character.position`).
   *   Candidacy is decided from the feet, a floor-level point, because exhibit
   *   positions are on the floor; see `nearestExhibit`.
   */
  update(dt, intent, position) {
    void dt;

    if (this.state === DOCK.FREE) {
      const feet = { x: position.x, y: position.y - BODY.standOffset, z: position.z };
      const found = nearestExhibit(feet, this.exhibits);
      this.candidate = found ? found.exhibit : null;
    }

    // Escape always wins, from any state.
    if (intent.releasePressed && this.state !== DOCK.FREE && this.state !== DOCK.RELEASING) {
      this.release();
      return;
    }

    switch (this.state) {
      case DOCK.FREE:
        if (intent.engagePressed && this.candidate) this._engage(this.candidate);
        break;

      case DOCK.DOCKING:
        if (this.cameraRig.docked) this.state = DOCK.DOCKED;
        break;

      case DOCK.DOCKED:
        this.engaged?.onIntent(intent);
        break;

      case DOCK.RELEASING:
        if (!this.cameraRig.docking) {
          this.state = DOCK.FREE;
          this.engaged = null;
        }
        break;

      default:
        break;
    }
  }

  /** Operate `exhibit` without walking to it: the guide's tour does. */
  engage(exhibit) {
    if (this.state === DOCK.FREE) this._engage(exhibit);
  }

  /** Step back, as Escape does. */
  release() {
    if (this.state !== DOCK.FREE && this.state !== DOCK.RELEASING) this._release();
  }

  /** Stand the visitor at `exhibit`, facing it, from wherever they are: a cut, not a walk. */
  jumpTo(exhibit) {
    this.release();
    this.state = DOCK.FREE;
    this.engaged = null;
    const at = exhibit.operatePosition;
    this.character.placeOnFloor(at, yawToward(at, exhibit.position));
    this.cameraRig.yaw = this.character.yaw;
    this.cameraRig.snap();
  }

  _engage(exhibit) {
    this.engaged = exhibit;
    this.state = DOCK.DOCKING;

    this.cameraRig.dock({
      frameWidth: exhibit.frameWidth,
      position: exhibit.dockPosition,
      lookAt: exhibit.dockLookAt,
    });
    this.input.setFocus(FOCUS.EXHIBIT);

    // Hidden for as long as the camera is docked. The dock framing is authored
    // for the apparatus at a 1.6 aspect, and on a narrower viewport the dock
    // camera pulls back along its axis (DockFraming), which brings a robot
    // standing at the operate position into the shot. Hiding it is right at
    // any aspect; re-authoring sixteen framings to dodge it would not be.
    this.character.setHidden('docked', true);

    // Stand the visitor on the exhibit's marked operating spot, facing it,
    // clear of wherever the docked camera is framing. `operatePosition` is a
    // floor point, so it goes through placeOnFloor, never teleport (which takes
    // a capsule centre, and buried the robot 0.79 m when handed a floor point).
    // A jump reads as intentional here because the camera is simultaneously
    // dollying into its own dock position.
    if (exhibit.operatePosition) {
      this.character.placeOnFloor(
        exhibit.operatePosition,
        yawToward(exhibit.operatePosition, exhibit.position),
      );
    }

    if (exhibit.pose) this.character.setPose(exhibit.pose);

    exhibit.onEngage();
    this.ledger.markOperated(exhibit.id);
    this.onEngage.emit({ exhibit });
  }

  _release() {
    const exhibit = this.engaged;
    this.state = DOCK.RELEASING;
    // Shown before the camera starts back, so the release glide ends on the body.
    this.character.setHidden('docked', false);
    // Back to the follow camera *behind the character as it now faces* (toward
    // the exhibit), rather than wherever the camera pointed before docking: the
    // visitor was turned on engage, so the old yaw put the camera off to one
    // side or in front of the body.
    this.cameraRig.release({ yaw: this.character.yaw });
    this.input.setFocus(FOCUS.WORLD);
    if (exhibit?.pose) this.character.setPose(null);
    exhibit?.onRelease();
    this.onRelease.emit({ exhibit });
  }
}
