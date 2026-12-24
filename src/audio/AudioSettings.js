import { Signal } from '../core/Signals.js';
import { safeLocalStorage, readJSON, writeJSON } from '../core/Storage.js';
import { sanitizeVolumes } from '../core/audio/Soundscape.js';

export const AUDIO_SETTINGS_KEY = 'museum.audio.v1';

/** The stored shape's version. A record with any other `v` is not read as this one. */
const VERSION = 1;

const BUSES = Object.freeze(['master', 'music', 'ambience', 'effects']);

/**
 * The visitor's sound settings: whether everything is muted, and the four sliders.
 *
 * Modelled on VisitLedger: storage is injectable, reaching it at all goes through
 * `safeLocalStorage`, and every failure is swallowed. A visitor whose browser blocks
 * site data still gets working controls for the visit; they just start from the
 * defaults next time.
 *
 * The defaults are the 2026-07-30 decision, "on, quiet": not muted, every slider at
 * 0.8, which `Soundscape.sliderGain` reads as exactly the designed level. Whatever
 * comes back from storage is sanitised bus by bus, so a hand-edited or half-written
 * record costs at most the values it got wrong.
 *
 * Changing a value emits `onChange` and does not write: the pause menu's sliders emit
 * on every `input` event while dragged, and writing localStorage at that rate is
 * pointless. Callers `save()` when a change is finished (the slider's `change` event,
 * a mute toggle).
 */
export class AudioSettings {
  constructor({ storage = safeLocalStorage(), key = AUDIO_SETTINGS_KEY } = {}) {
    this.storage = storage;
    this.key = key;
    this.onChange = new Signal('audio:settings');
    const { muted, volumes } = this._load();
    this._muted = muted;
    this._volumes = volumes;
  }

  _load() {
    const raw = readJSON(this.storage, this.key, null);
    const record = raw && typeof raw === 'object' && raw.v === VERSION ? raw : {};
    return {
      muted: typeof record.muted === 'boolean' ? record.muted : false,
      volumes: sanitizeVolumes(record.volumes),
    };
  }

  get muted() { return this._muted; }

  /** A copy, so a caller cannot change a slider without `setVolume` hearing about it. */
  get volumes() { return { ...this._volumes }; }

  /** Returns whether anything changed. */
  setMuted(muted) {
    const next = muted === true;
    if (next === this._muted) return false;
    this._muted = next;
    this.onChange.emit({ change: 'muted', muted: next, volumes: this.volumes });
    return true;
  }

  /**
   * One slider, 0..1. An unknown bus or a value that is not a number is ignored
   * rather than reset to the default: a slider that sends NaN has not been moved.
   * Returns whether anything changed.
   */
  setVolume(bus, value) {
    if (!BUSES.includes(bus) || !Number.isFinite(value)) return false;
    const next = Math.min(1, Math.max(0, value));
    if (next === this._volumes[bus]) return false;
    this._volumes[bus] = next;
    this.onChange.emit({ change: 'volume', bus, muted: this._muted, volumes: this.volumes });
    return true;
  }

  /** Writes the settings. Returns whether they were stored; blocked or full storage is not an error. */
  save() {
    return writeJSON(this.storage, this.key, { v: VERSION, muted: this._muted, volumes: this.volumes });
  }
}
