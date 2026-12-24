import { Signal } from '../core/Signals.js';
import { safeLocalStorage, readJSON, writeJSON } from '../core/Storage.js';

const DEFAULT_KEY = 'museum.ledger.v1';

/**
 * Records which exhibits the visitor actually *operated*, as distinct from
 * walked past. This drives the atrium wayfinding diagram and the engraved
 * reveals in Future Experiments.
 *
 * Storage is optional and failures are swallowed: a visitor in a
 * privacy-restricted browser still gets the full experience within the session,
 * they simply do not get persistence. Losing a progress diagram is not worth
 * throwing on.
 *
 * "Swallowed" has to include reaching the storage at all. The default used to be
 * `globalThis.localStorage`, read in this parameter list outside any try, and that
 * property read is itself what throws a SecurityError when the visitor blocks site
 * data — so Bootstrap's `new VisitLedger({})` threw and the museum never got past
 * the loader. `safeLocalStorage` wraps the read and returns null instead.
 */
export class VisitLedger {
  constructor({ storage = safeLocalStorage(), key = DEFAULT_KEY } = {}) {
    this.storage = storage;
    this.key = key;
    this.onChange = new Signal('ledger:change');
    this._operated = new Set(this._load());
  }

  _load() {
    const parsed = readJSON(this.storage, this.key, []);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id) => typeof id === 'string');
  }

  _save() {
    // Storage unavailable or full: writeJSON reports false, and the in-session
    // state remains correct regardless.
    writeJSON(this.storage, this.key, [...this._operated]);
  }

  has(id) { return this._operated.has(id); }

  get count() { return this._operated.size; }

  get operated() { return [...this._operated]; }

  /** Returns true only if this is the first time the exhibit was operated. */
  markOperated(id) {
    if (this._operated.has(id)) return false;
    this._operated.add(id);
    this._save();
    this.onChange.emit({ id, count: this._operated.size });
    return true;
  }

  wingComplete(exhibitIds) {
    if (!exhibitIds || exhibitIds.length === 0) return false;
    return exhibitIds.every((id) => this._operated.has(id));
  }

  reset() {
    this._operated.clear();
    if (this.storage) {
      try { this.storage.removeItem(this.key); } catch { /* ignore */ }
    }
    this.onChange.emit({ id: null, count: 0 });
  }
}
