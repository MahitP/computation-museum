import { Signal } from './Signals.js';

/**
 * Whether the visitor wants motion reduced, and a way to hear about changes.
 *
 * This existed as a checkbox that set `document.documentElement.dataset
 * .reducedMotion` and nothing read it. The toggle was decorative: every
 * animation in the museum ran regardless, and the OS-level
 * `prefers-reduced-motion` setting was not consulted at all.
 *
 * The rule it encodes: **no motion the visitor did not ask for.** An opt-in run
 * mode — `[R] RUN`, `[P] PLAY` — is asked for and keeps animating, because
 * removing it would remove the exhibit. What goes away is motion that happens on
 * its own: the camera's dock glide, the engage plate's pulse, the beat between a
 * card being dealt and the next one, the delay before the machine answers. Those
 * complete immediately instead.
 *
 * Pure apart from the constructor's initial value, which the caller supplies.
 */
export class MotionPreference {
  constructor({ reduced = false } = {}) {
    this._reduced = Boolean(reduced);
    this._systemReduced = Boolean(reduced);
    this._override = null;
    this.onChange = new Signal('motion:change');
  }

  get reduced() { return this._reduced; }
  /** True when the visitor has overridden the system preference either way. */
  get overridden() { return this._override !== null; }

  /** The system preference changed (media query fired). */
  setSystem(reduced) {
    this._systemReduced = Boolean(reduced);
    this._resolve();
  }

  /** The visitor toggled it. `null` hands control back to the system setting. */
  setOverride(reduced) {
    this._override = reduced === null ? null : Boolean(reduced);
    this._resolve();
  }

  _resolve() {
    const next = this._override === null ? this._systemReduced : this._override;
    if (next === this._reduced) return;
    this._reduced = next;
    this.onChange.emit({ reduced: next });
  }

  /**
   * Seconds a transition should take: zero when motion is reduced.
   *
   * Zero rather than a short duration, because a fast animation is still an
   * animation — the setting exists for visitors for whom movement is the problem,
   * not visitors who find it slow.
   */
  duration(seconds) { return this._reduced ? 0 : seconds; }
}

/** Reads the OS preference. Returns false where `matchMedia` is unavailable. */
export function detectReducedMotion(win = globalThis) {
  try {
    return Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch { return false; }
}
