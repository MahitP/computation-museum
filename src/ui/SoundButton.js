import { PALETTE } from '../world/build/Materials.js';

/**
 * The corner speaker: one button that says whether sound is on, and turns it off.
 *
 * The approved exception to the diegetic rule (2026-10-10). The museum's interface
 * lives inside the world, but a visitor who hears music they did not expect needs to
 * find the off switch at once, from anywhere, without opening a menu or knowing a key.
 * So this is one of the museum's four pieces of DOM, with the loader, the pause menu
 * and the size notice, and it is kept to the one job: it shows the mute state and
 * toggles it. Volumes live in the pause menu.
 *
 * - `aria-pressed` carries the state (pressed = muted) under a fixed label, "Mute
 *   sound", which is the toggle-button pattern screen readers announce correctly.
 *   A polite live region beside it says "Sound on" or "Sound off" when it changes.
 * - A press blurs the button afterwards, by pointer or by key. Input leaves a focused
 *   button the keys that press it (Space and Enter; W, A, S, D, the arrows and E still
 *   walk and engage), and Space is the jump key, so a button that kept focus kept the
 *   jump. A keyboard press used to keep it, and nothing else on the page takes focus
 *   during the walk (the pause menu's Resume hands focus back to whatever had it), so
 *   a keyboard-only visitor who pressed it could not jump again. The live region still
 *   says what changed, and M toggles sound from anywhere.
 * - Above the canvas (z 8) and below the pause menu (9), the loader (10) and the gate
 *   notice (20). Amber appears only on hover and focus, because amber is reserved for
 *   things the visitor can act on, and this is one of them.
 * - Not rendered at all where there is no Web Audio, so it never offers a switch for
 *   a sound that cannot play.
 */

// Derived from the palette, as PauseMenu does, so the DOM cannot drift from the scene.
// (Loader.js writes it out instead only because it loads before three may be fetched;
// this module is built by Bootstrap, after three is already here.)
const AMBER = `#${PALETTE.amber.toString(16).padStart(6, '0')}`;

const ICON_ON = `
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
    <path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/>
    <path d="M13 7.2a4 4 0 0 1 0 5.6M15.2 5a7 7 0 0 1 0 10" fill="none"
          stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`;

const ICON_OFF = `
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
    <path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/>
    <path d="M13 7.5l5 5M18 7.5l-5 5" fill="none"
          stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`;

const STYLE = `
  #sound-toggle { position: fixed; top: 14px; right: 14px; z-index: 8;
    width: 34px; height: 34px; padding: 0; display: grid; place-items: center;
    background: #f1f2ef; border: 0; color: #24272b; cursor: pointer; }
  #sound-toggle:hover { background: ${AMBER}; }
  #sound-toggle:focus-visible { outline: 3px solid ${AMBER}; outline-offset: 2px; }
  .sound-status { position: absolute; width: 1px; height: 1px; margin: -1px;
    padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }`;

export class SoundButton {
  constructor({ container, audio, doc = globalThis.document }) {
    this.audio = audio;
    this.doc = doc;
    this.el = null;
    this.status = null;
    this._muted = null;
    this._unsubscribe = null;
    if (!audio?.supported) return;

    const style = doc.createElement('style');
    style.textContent = STYLE;
    doc.head.appendChild(style);
    this._style = style;

    const button = doc.createElement('button');
    button.id = 'sound-toggle';
    button.type = 'button';
    button.setAttribute('aria-label', 'Mute sound');
    this.el = button;

    // Outside the button: a live region inside a control is read as part of its name
    // in some screen readers, and the name should stay "Mute sound".
    const status = doc.createElement('span');
    status.className = 'sound-status';
    status.setAttribute('aria-live', 'polite');
    this.status = status;

    this._onClick = () => {
      this.audio.toggleMute();
      button.blur?.();
    };
    button.addEventListener('click', this._onClick);

    this._sync({ announce: false });
    this._unsubscribe = audio.onChange.on(() => this._sync({ announce: true }));

    container.appendChild(button);
    container.appendChild(status);
  }

  get muted() { return this._muted; }

  _sync({ announce }) {
    const muted = this.audio.settings.muted;
    if (muted === this._muted) return;
    this._muted = muted;
    this.el.setAttribute('aria-pressed', String(muted));
    this.el.title = muted ? 'Sound is off (M)' : 'Sound is on (M)';
    this.el.innerHTML = muted ? ICON_OFF : ICON_ON;
    // Only on a change, never on first render: a page that greets a screen-reader
    // user with "Sound on" before anything has played is announcing nothing.
    if (announce) this.status.textContent = muted ? 'Sound off' : 'Sound on';
  }

  dispose() {
    this._unsubscribe?.();
    this._unsubscribe = null;
    if (!this.el) return;
    this.el.removeEventListener?.('click', this._onClick);
    this.el.remove?.();
    this.status?.remove?.();
    this._style?.remove?.();
    this.el = null;
  }
}
