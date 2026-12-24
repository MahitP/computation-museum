import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { RaceStepper } from '../core/RaceStepper.js';
import { RaceTrack, PLINTH_HEIGHT } from './RaceTrack.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { seatEngagePlate, disposeCasework } from '../../helloWorld/presenter/casework.js';

// n=32 keeps the array/list crawl legible (32 lights, not 1000) while still
// landing the hash table's whole argument: buckets scale 1:1 with items, so
// the table's step count stays tiny no matter which of the two queries below
// is run. Measured directly (see the presenter report, and
// tests/cores/StructureRace.test.js's own n=1000/10000 rows for the same
// claim at larger scale): at n=32, buckets=32, both queries below cost the
// array and the list all 32 steps, and the table exactly 2.
const N = 32;
const BUCKETS = 32;
const ITEMS = Array.from({ length: N }, (_, i) => `key-${i}`);
const PRESENT_KEY = ITEMS[N - 1]; // worst case for a linear scan: last item
const ABSENT_KEY = 'not-present-key';

const STEP_INTERVAL = 0.05; // seconds per simultaneous tick across all three lanes

// --- Dock framing -----------------------------------------------------------
const DOCK_DISTANCE = 2.05;
const DOCK_CAMERA_Y = PLINTH_HEIGHT + 0.7;
const DOCK_LOOKAT_Y = PLINTH_HEIGHT + 0.45;
const OPERATE_MARGIN = 0.7;

const LANE_KEYS = ['array', 'list', 'table'];

/**
 * Three lookup structures given the same query at once: a plain array, a
 * linked list, and a from-scratch hash table, each driven by its own real
 * core (via RaceStepper) and stepped in lockstep so the step *count* — not
 * an animation — is the thing being compared. The hash table almost always
 * finishes within the first couple of ticks and then simply idles, which is
 * the entire justification for writing one instead of reaching for the
 * built-in array the spell-checker's own design note (next door) already
 * argues against.
 */
export class StructureRaceExhibit extends Exhibit {
  /** See Game2048Exhibit's own constructor comment: `facing` -1 mirrors the
   * whole apparatus for a south-wall alcove opening toward -z instead. */
  constructor({ position, facing = 1 }) {
    super({
      id: 'structure-race',
      wing: 'dataStructures',
      title: 'Structure Race',
      position,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      operatePosition: {
        x: position.x, y: position.y, z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.2,
      depth: 'light',
    });

    if (facing === -1) this.group.rotation.y = Math.PI;

    this.core = new RaceStepper({ items: ITEMS, buckets: BUCKETS });
    this._mode = 'present';
    this._racing = false;
    this._hasRun = false;
    this._stepTimer = 0;
    this._steps = { array: null, list: null, table: null };
    this._proximate = false;
  }

  /** From the floor only E works; docked, Enter runs the race (spec C4). */
  get prompt() { return 'RACE  [E]'; }

  get dockedPrompt() { return 'RACE  [ENTER]'; }

  get _target() { return this._mode === 'present' ? PRESENT_KEY : ABSENT_KEY; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    this.track = new RaceTrack({ n: N, materials });
    this.group.add(this.track.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.6 });
    this._strip = seatEngagePlate(materials, this.plate, { width: 0.6, y: this.track.pedestalHeight * 0.62, front: this.track.bodyFrontZ });
    this.group.add(this._strip, this.plate.group);

    const spot = new THREE.SpotLight(0xe4ecf2, 9, 5.5, 0.38, 0.35, 1.6);
    spot.position.set(0, this.track.panelTopY + 1.4, this.track.consoleFrontZ - 0.3);
    spot.target.position.set(0, (PLINTH_HEIGHT + this.track.panelTopY) / 2, this.track.faceZ);
    this.group.add(spot, spot.target);

    this._refreshQuery();
    this._refreshStatus();
  }

  dispose() {
    this.track?.dispose();
    this.plate?.dispose();
    disposeCasework(this._strip);
    super.dispose?.();
  }

  onEngage() { super.onEngage(); }

  onRelease() { super.onRelease(); }

  onIntent(intent) {
    for (const ch of intent.text) {
      if (ch === '1') this._setMode('present');
      else if (ch === '2') this._setMode('absent');
      else if (ch === 'r' || ch === 'R') this._reset();
    }
    if (intent.submitPressed) this._handleSubmit();
  }

  _setMode(mode) {
    if (mode === this._mode && !this._hasRun) return;
    this._mode = mode;
    this._racing = false;
    this._hasRun = false;
    this.core.reset();
    this._steps = { array: null, list: null, table: null };
    this.track?.clearTiles();
    this.track?.setCounter('array', null);
    this.track?.setCounter('list', null);
    this.track?.setCounter('table', null);
    this._refreshQuery();
    this._refreshStatus();
  }

  _handleSubmit() {
    if (this._racing) {
      // A second Enter mid-run fast-forwards it to completion — the same
      // "teach on the first watch, skip on a second visit" convention every
      // other exhibit in this museum uses. The tiles follow every step (a colour
      // write each); the counters are typeset once, at the end, rather than
      // three troika syncs for each of the up to 32 steps.
      while (this._racing) this._advanceRace({ render: false });
      this._refreshCounters();
      return;
    }
    this._startRace();
  }

  _startRace() {
    this.track?.clearTiles();
    this.core.reset();
    this.core.submit(this._target);
    this._steps = { array: 0, list: 0, table: 0 };
    for (const event of this.core.events) this._handleEvent(event);
    this._hasRun = true;
    this._racing = true;
    this._stepTimer = 0;
    this._refreshCounters();
    this.track?.setStatus('RACING...');
  }

  _reset() {
    this.track?.pulseReset();
    this._racing = false;
    this._hasRun = false;
    this.core.reset();
    this._steps = { array: null, list: null, table: null };
    this.track?.clearTiles();
    this.track?.setCounter('array', null);
    this.track?.setCounter('list', null);
    this.track?.setCounter('table', null);
    this._refreshStatus();
  }

  /** One lockstep tick of all three lanes. `render: false` leaves the counters for the caller. */
  _advanceRace({ render = true } = {}) {
    // Which lanes this step advances, read off the cores' `done` flags rather than
    // three `state` snapshots built to read one boolean each.
    const running = LANE_KEYS.filter((lane) => !this.core[lane].done);
    const { done, events } = this.core.step();
    for (const lane of running) this._steps[lane] += 1;
    for (const event of events) this._handleEvent(event);
    if (render) this._refreshCounters();
    if (done) {
      this._racing = false;
      this._refreshStatus();
    }
  }

  _handleEvent(event) {
    const { lane, type } = event;
    if (lane === 'array' || lane === 'list') {
      if (type === 'compare' || type === 'visit') {
        if (event.index > 0) this.track?.setLaneTile(lane, event.index - 1, 'checked');
        this.track?.setLaneTile(lane, event.index, 'current');
      } else if (type === 'found') {
        this.track?.setLaneTile(lane, event.index, 'match');
      } else if (type === 'absent') {
        this.track?.setLaneTile(lane, N - 1, 'checked');
      }
      return;
    }

    if (lane === 'table') {
      if (type === 'hash' || type === 'probe') this.track?.setLaneTile('table', event.bucket, 'current');
      else if (type === 'found') this.track?.setLaneTile('table', event.bucket, 'match');
      else if (type === 'absent') this.track?.setLaneTile('table', event.bucket, 'checked');
    }
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.track?.tick(dt);
    this.plate?.setActive(this.engaged || this._proximate === true);
    this.plate?.tick(dt, this._elapsed, this.motion?.reduced);

    if (!docked || !this._racing) return;

    this._stepTimer += dt;
    while (this._stepTimer >= STEP_INTERVAL && this._racing) {
      this._stepTimer -= STEP_INTERVAL;
      this._advanceRace();
    }
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }

  _refreshQuery() {
    if (!this.track) return;
    const label = this._mode === 'present' ? 'PRESENT (worst case)' : 'ABSENT';
    this.track.setQuery(`QUERY "${this._target}" — ${label}`);
  }

  _refreshCounters() {
    if (!this.track) return;
    for (const lane of LANE_KEYS) this.track.setCounter(lane, this._steps[lane]);
  }

  _refreshStatus() {
    if (!this.track) return;
    if (!this._hasRun) { this.track.setStatus('READY'); return; }
    this.track.setStatus(this._racing ? 'RACING...' : 'DONE');
  }
}
