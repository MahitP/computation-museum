import { FOCUS } from '../core/Input.js';
import { onTouch } from '../core/ShellGate.js';
import { PALETTE } from '../world/build/Materials.js';

// The front page's colours, on the museum's own amber: derived from PALETTE.amber, not
// hardcoded, so a palette change can't drift the DOM out of sync with the 3D scene.
const AMBER = `#${PALETTE.amber.toString(16).padStart(6, '0')}`;

const TIER_LABEL = { low: 'Low', medium: 'Medium', high: 'High' };

/** What Tab cycles through inside the panel. Every control here is one of these. */
const FOCUSABLE = 'button, [href], input';

const KEYS = `
          <dt>W A S D, arrows</dt><dd>Walk</dd>
          <dt>Mouse</dt><dd>Look around, after a click</dd>
          <dt>E</dt><dd>Operate the nearest exhibit</dd>
          <dt>Esc</dt><dd>Leave an exhibit, or open this menu</dd>
          <dt>G</dt><dd>Map and tour</dd>
          <dt>Shift</dt><dd>Run</dd>
          <dt>Space</dt><dd>Jump</dd>
          <dt>, and .</dt><dd>Turn without a mouse</dd>
          <dt>Page Up, Down</dt><dd>Look up, look down</dd>
          <dt>Scroll</dt><dd>Camera distance</dd>
          <dt>M</dt><dd>Sound on or off</dd>`;

const TOUCH_KEYS = `
          <dt>Stick</dt><dd>Walk. Push it all the way to run</dd>
          <dt>Drag</dt><dd>Look around</dd>
          <dt>Use</dt><dd>Operate the exhibit in front of you</dd>
          <dt>Pinch</dt><dd>See an exhibit closer, then drag to move about</dd>
          <dt>Map</dt><dd>Go to any room, or take the tour</dd>`;

const SOUND_SECTION = `
        <h2 id="pause-sound-h">Sound</h2>
        <label class="pause-check pause-mute">
          <input type="checkbox" id="pause-mute" /> Mute all sound (M)
        </label>
        <div class="pause-sliders" role="group" aria-labelledby="pause-sound-h">
          <label for="vol-master">Master</label>
          <input type="range" id="vol-master" data-bus="master" min="0" max="100" step="5" />
          <label for="vol-music">Music</label>
          <input type="range" id="vol-music" data-bus="music" min="0" max="100" step="5" />
          <label for="vol-effects">Effects</label>
          <input type="range" id="vol-effects" data-bus="effects" min="0" max="100" step="5" />
        </div>
        <p class="pause-note pause-credit">
          The music was written in code for this building.
        </p>`;

const NO_SOUND_SECTION = `
        <h2 id="pause-sound-h">Sound</h2>
        <p class="pause-note">Sound isn't available in this browser.</p>`;

/**
 * Controls reference, wing index, accessibility and sound settings, and external
 * links. One of the museum's four pieces of DOM, with the loader, the corner sound
 * button and the size notice in museum.html.
 *
 * It is a modal dialog in the ARIA sense as well as the visual one: `role="dialog"`
 * with `aria-modal` and a label, focus moved into it on open and handed back on
 * close, and Tab kept inside it. The museum is meant to be fully operable without a
 * pointer, and a menu a keyboard visitor could Tab straight out of, onto a canvas
 * that does nothing with focus, was not.
 *
 * What it shows is re-read from its sources every time it opens and whenever one
 * of them changes: the mute box and sliders from the audio settings (M or the corner
 * button can change them while the menu is closed), the reduced-motion box from the
 * motion preference (which follows the OS setting until the visitor overrides it),
 * and the tier buttons from the quality tier.
 */
export class PauseMenu {
  constructor({
    container, input, quality, ledger, motion = null, onRecover = null,
    adaptiveQuality = null, onQualityChoice = null, audio = null,
  }) {
    this.motion = motion;
    this.onRecover = onRecover;
    this.input = input;
    this.quality = quality;
    this.adaptiveQuality = adaptiveQuality;
    this.onQualityChoice = onQualityChoice;
    this.ledger = ledger;
    this.audio = audio;
    this._open = false;
    this._returnFocus = null;
    const soundAvailable = Boolean(audio?.supported);

    this.el = document.createElement('div');
    this.el.id = 'pause';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-labelledby', 'pause-title');
    this.el.innerHTML = `
      <div class="pause-panel">
        <div class="pause-side">
        <h1 id="pause-title">The Computation Museum</h1>
        <p class="pause-by">Mahit Pulavarthi, a high school student in New Jersey</p>
        <button class="pause-close">Resume</button>

        <h2>Controls</h2>
        <dl>${onTouch() ? TOUCH_KEYS : KEYS}</dl>
        </div>
        <div class="pause-side">
        <h2>Display</h2>
        <div class="pause-row" role="group" aria-label="Display quality">
          <button type="button" data-quality="auto">Auto</button>
          <button type="button" data-quality="low">Low</button>
          <button type="button" data-quality="medium">Medium</button>
          <button type="button" data-quality="high">High</button>
        </div>
        <p class="pause-note pause-quality-note" aria-live="polite"></p>
        <label class="pause-check">
          <input type="checkbox" id="pause-reduced" /> Reduced motion
        </label>
${soundAvailable ? SOUND_SECTION : NO_SOUND_SECTION}

        <h2>Stuck?</h2>
        <p class="pause-note">
          Returns you to the last solid ground you stood on.
        </p>
        <button class="pause-recover">Return to solid ground</button>

        <h2>Elsewhere</h2>
        <p class="pause-links">
          <a href="https://github.com/MahitP" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="https://www.linkedin.com/in/mahit-pulavarthi-829738277/"
             target="_blank" rel="noopener noreferrer">LinkedIn</a>
        </p>
        <p class="pause-links"><a href="./index.html">Leave the museum</a></p>
        <p class="pause-progress"></p>
        </div>
      </div>`;

    const style = document.createElement('style');
    style.textContent = `
      #pause { position: fixed; inset: 0; display: none; place-items: center;
        background: rgb(36 39 43 / .55); z-index: 9; color: #24272b;
        font: 400 15px/1.45 'Inter', system-ui, sans-serif; }
      #pause.open { display: grid; }
      .pause-panel { box-sizing: border-box; width: min(66rem, 94vw); max-height: min(92vh, 92dvh); overflow-y: auto;
        background: #f1f2ef; padding: clamp(1.5rem, 3.4vw, 3rem);
        display: grid; grid-template-columns: 1.15fr 1fr; gap: 0 clamp(2rem, 5vw, 4.5rem); }
      .pause-panel h1 { font-size: clamp(2.2rem, 4.6vw, 4.2rem); line-height: .95; letter-spacing: -.05em; font-weight: 400; margin: 0; }
      .pause-by { margin: 1rem 0 1.4rem; }
      .pause-panel h2 { font-size: 1.4rem; line-height: 1.1; letter-spacing: -.03em; font-weight: 400; margin: 1.9rem 0 .7rem; }
      .pause-side:last-child h2:first-child { margin-top: 0; }
      .pause-panel dl { display: grid; grid-template-columns: 9.5em 1fr; gap: .35em 1em; margin: 0; }
      .pause-panel dt, .pause-note, .pause-progress { color: #545a60; }
      .pause-panel dd { margin: 0; }
      .pause-row { display: flex; }
      .pause-panel button { font: inherit; background: none; color: inherit; border: 2px solid #24272b;
        padding: .5em 1em; cursor: pointer; }
      .pause-panel button:hover { background: #dfe2df; }
      .pause-row button + button { border-left: 0; }
      .pause-panel button[aria-pressed="true"], .pause-panel .pause-close { background: #24272b; color: #fff; }
      .pause-panel .pause-close { padding: .72em 1.6em; }
      .pause-panel .pause-close:hover { background: #000; }
      .pause-panel :focus-visible { outline: 3px solid ${AMBER}; outline-offset: 2px; }
      .pause-check { display: block; margin-top: .9rem; }
      .pause-check input { accent-color: #24272b; width: 1.1em; height: 1.1em; vertical-align: -.15em; margin: 0 .4em 0 0; }
      .pause-mute { margin: 0 0 .8rem; }
      .pause-sliders { display: grid; grid-template-columns: 5em 1fr; gap: .4rem 1rem; align-items: center; margin-bottom: .8rem; }
      .pause-sliders input { width: 100%; margin: 0; accent-color: #24272b; }
      .pause-links { display: flex; gap: 1.4rem; margin: 0 0 .5rem; }
      .pause-links a { color: inherit; text-underline-offset: .18em; }
      .pause-note { margin: 0 0 .7rem; font-size: .9em; }
      .pause-quality-note { margin: .7rem 0 0; }
      .pause-progress { margin: 0; font-size: .9em; }
      @media (max-width: 820px) { .pause-panel { grid-template-columns: 1fr; } .pause-side:last-child h2:first-child { margin-top: 1.9rem; } }`;

    document.head.appendChild(style);
    container.appendChild(this.el);
    this.panel = this.el.querySelector('.pause-panel');

    /**
     * Auto hands the tier to AdaptiveQuality; a tier pins it there. Both go
     * through one hook so Bootstrap can pin the controller and store the choice.
     * Before this a click called `quality.setTier` directly and the controller
     * overwrote it on its next decision, about a second later (audit-3).
     */
    for (const button of this.el.querySelectorAll('[data-quality]')) {
      button.addEventListener('click', () => {
        const choice = button.dataset.quality;
        if (this.onQualityChoice) this.onQualityChoice(choice);
        else if (choice !== 'auto') this.quality.setTier(choice);
        this._syncTier();
      });
    }
    // Resuming from the menu is a click — a user gesture — so it is the moment the
    // lock can be taken back without asking for another click. Before this the
    // visitor resumed into an unlocked view, and the mouse did not turn it until they
    // clicked the canvas as well.
    this.el.querySelector('.pause-close').addEventListener('click', () => this._resume());
    // A click on the dimmed backdrop, outside the panel, means the same thing. Judged
    // by where the press went down and came up, not by the click's target: a click
    // goes to the nearest element both ends share, so dragging off a Display button
    // (the usual way to cancel a press) or overshooting a text selection onto the
    // backdrop sent its click to #pause, closed the menu and took the pointer.
    this._downOnBackdrop = false;
    this._upOnBackdrop = false;
    this.el.addEventListener('pointerdown', (e) => { this._downOnBackdrop = e.target === this.el; });
    this.el.addEventListener('pointerup', (e) => { this._upOnBackdrop = e.target === this.el; });
    this.el.addEventListener('click', (e) => {
      const onBackdrop = e.target === this.el && this._downOnBackdrop && this._upOnBackdrop;
      this._downOnBackdrop = false;
      this._upOnBackdrop = false;
      if (onBackdrop) this._resume();
    });

    /**
     * The manual escape hatch. Automatic recovery handles falling out of the
     * building, but "stuck" is not the same as "out of bounds" — a visitor wedged
     * against geometry is still perfectly in bounds, so nothing would fire for them.
     * The pause menu is where someone who cannot move goes looking.
     */
    this.el.querySelector('.pause-recover').addEventListener('click', () => {
      this.onRecover?.();
      this.close();
    });
    this.el.querySelector('#pause-reduced').addEventListener('change', (e) => {
      // The checkbox drives the real preference; the data attribute follows it, for
      // CSS. Before the preference existed it drove only the attribute, which nothing
      // read: the toggle was decorative and every animation ran regardless.
      if (this.motion) this.motion.setOverride(e.target.checked);
      else document.documentElement.dataset.reducedMotion = e.target.checked ? 'true' : 'false';
      this._syncMotion();
    });

    if (soundAvailable) this._wireSound();

    // Tab and Shift+Tab wrap inside the panel instead of leaving the dialog.
    this.panel.addEventListener('keydown', (e) => this._trapTab(e));

    this.motion?.onChange?.on(() => this._syncMotion());
    // The controller may change the tier with the menu closed; whatever it
    // chose has to be what the note says the next time the menu opens, and an
    // Auto choice applied while it is open shows up as soon as it lands. The
    // handle is kept so a teardown can let go of the signal.
    this._unsubQuality = this.quality?.onChange?.on?.(() => this._syncTier()) ?? null;
    this._syncTier();
    this._syncMotion();
    this._syncAudio();
  }

  get isOpen() { return this._open; }

  _wireSound() {
    const { audio } = this;
    this.el.querySelector('#pause-mute').addEventListener('change', (e) => {
      audio.setMuted(e.target.checked);
    });
    for (const slider of this.el.querySelectorAll('[data-bus]')) {
      // `input` while the slider moves, so the change is heard as it is made; `change`
      // once it settles, which is when it is worth writing to storage.
      slider.addEventListener('input', () => {
        audio.setVolume(slider.dataset.bus, Number(slider.value) / 100);
        slider.setAttribute('aria-valuetext', `${slider.value}%`);
      });
      slider.addEventListener('change', () => audio.settings.save());
    }
    audio.onChange?.on(() => this._syncAudio());
  }

  /**
   * Auto is pressed while the controller is choosing; otherwise the pinned tier
   * is. Without a controller (nothing to hand the choice to) the current tier is
   * effectively pinned. The note says what Auto has settled on, including a
   * reduced resolution, because "Medium" alone would hide the lever that moved.
   */
  _syncTier() {
    const pinned = this.adaptiveQuality ? this.adaptiveQuality.pinned : this.quality.tier;
    for (const button of this.el.querySelectorAll('[data-quality]')) {
      const choice = button.dataset.quality;
      const pressed = choice === 'auto' ? !pinned : choice === pinned;
      button.setAttribute('aria-pressed', String(pressed));
    }

    const label = TIER_LABEL[this.quality.tier] ?? this.quality.tier;
    const scale = this.adaptiveQuality?.scale ?? 1;
    const note = this.el.querySelector('.pause-quality-note');
    if (pinned) {
      note.textContent = `Fixed at ${label}. Auto adjusts quality to keep movement smooth.`;
    } else {
      const resolution = scale < 1 - 1e-9 ? `, at ${Math.round(scale * 100)}% resolution` : '';
      note.textContent = `Auto is using: ${label}${resolution}`;
    }
  }

  /**
   * The checkbox and the data attribute, from the preference. The box used to be
   * left unticked for a visitor whose OS already asked for reduced motion, so turning
   * motion back on meant ticking it and then unticking it.
   */
  _syncMotion() {
    if (!this.motion) return;
    const reduced = this.motion.reduced;
    this.el.querySelector('#pause-reduced').checked = reduced;
    document.documentElement.dataset.reducedMotion = reduced ? 'true' : 'false';
  }

  _syncAudio() {
    if (!this.audio?.supported) return;
    const { settings } = this.audio;
    this.el.querySelector('#pause-mute').checked = settings.muted;
    const volumes = settings.volumes;
    for (const slider of this.el.querySelectorAll('[data-bus]')) {
      const pct = Math.round((volumes[slider.dataset.bus] ?? 0) * 100);
      slider.value = String(pct);
      slider.setAttribute('aria-valuetext', `${pct}%`);
    }
  }

  _trapTab(e) {
    if (e.key !== 'Tab') return;
    const items = [...this.panel.querySelectorAll(FOCUSABLE)].filter((el) => !el.disabled);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = this.panel.contains(active);
    if (e.shiftKey && (active === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  }

  /**
   * Idempotent, because an Escape under pointer lock can arrive twice — as the lock
   * loss and, in some browsers, as a keydown as well — and the fixed step asks for
   * the menu on each. A second `open()` must not undo the first.
   *
   * Does not release the pointer itself: `input.setFocus(MENU)` does, and marks the
   * exit as its own so the lock change it causes is not read as another Escape. A
   * second, unmarked `exitPointerLock` here was redundant at best.
   */
  open() {
    if (this._open) return;
    this._open = true;
    this._returnFocus = document.activeElement ?? null;
    this._syncTier();
    this._syncMotion();
    this._syncAudio();
    this.el.querySelector('.pause-progress').textContent =
      `${this.ledger.count} exhibit${this.ledger.count === 1 ? '' : 's'} operated.`;
    this.el.classList.add('open');
    this.input.setFocus(FOCUS.MENU);
    // Into the dialog, onto Resume: Enter or Space resumes, Tab reaches everything.
    // `preventScroll`, because the panel can scroll.
    this.el.querySelector('.pause-close').focus?.({ preventScroll: true });
  }

  close() {
    if (!this._open) return;
    this._open = false;
    // A control clicked or tabbed to inside the menu keeps keyboard focus once the
    // menu is hidden, in browsers that do not move focus off a display:none element,
    // and Input leaves keys on a focused control alone: W, A, S, D and Space would
    // all go to an invisible button. So focus is taken off it, and handed back to
    // whatever had it before the menu opened. Focus the visitor has since put
    // somewhere outside the menu is left where it is.
    const active = document.activeElement;
    const inMenu = Boolean(active) && active !== document.body && this.el.contains(active);
    if (inMenu) active.blur?.();
    const back = this._returnFocus;
    this._returnFocus = null;
    if ((inMenu || !active || active === document.body)
        && back && back !== document.body && back.isConnected !== false && !this.el.contains(back)) {
      back.focus?.({ preventScroll: true });
    }
    this.el.classList.remove('open');
    this.input.setFocus(FOCUS.WORLD);
  }

  _resume() {
    this.close();
    this.input.requestPointerLock();
  }

  toggle() { return this._open ? this.close() : this.open(); }
}
