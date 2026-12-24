/**
 * The museum's one way to reach `localStorage`.
 *
 * Reading `window.localStorage` can itself throw — a SecurityError when the visitor
 * blocks site data, in a sandboxed iframe, in some enterprise profiles — so the getter
 * is wrapped, not just the calls made on what it returns. `VisitLedger` used to read it
 * in a default parameter, outside any try, and a visitor with storage blocked never got
 * past the loader. A probe write is part of the check because Safari's old private mode
 * returned a storage object whose `setItem` always threw.
 *
 * Pure in the sense that matters for tests: every function takes the storage (or the
 * window it comes from) as an argument, so a fake can stand in for it.
 */

const PROBE_KEY = '__museum_probe__';

/** The usable `localStorage`, or null when there is none or touching it throws. */
export function safeLocalStorage(win = globalThis) {
  try {
    const storage = win?.localStorage;
    if (!storage) return null;
    storage.setItem(PROBE_KEY, '1');
    storage.removeItem(PROBE_KEY);
    return storage;
  } catch {
    return null;
  }
}

/** Parsed JSON under `key`, or `fallback` when storage is absent, empty, unreadable or corrupt. */
export function readJSON(storage, key, fallback = null) {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Writes `value` as JSON. Returns whether it was stored; a full or blocked store is not an error. */
export function writeJSON(storage, key, value) {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
