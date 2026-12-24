import { Signal } from './Signals.js';
import { onTouch } from './ShellGate.js';

export const FOCUS = { WORLD: 'world', EXHIBIT: 'exhibit', MENU: 'menu' };

const FORWARD = new Set(['KeyW', 'ArrowUp']);
const BACK = new Set(['KeyS', 'ArrowDown']);
const LEFT = new Set(['KeyA', 'ArrowLeft']);
const RIGHT = new Set(['KeyD', 'ArrowRight']);
const SPRINT = new Set(['ShiftLeft', 'ShiftRight']);
const TURN_LEFT = new Set(['Comma']);
const TURN_RIGHT = new Set(['Period']);
const PITCH_UP = new Set(['PageUp']);
const PITCH_DOWN = new Set(['PageDown']);

/**
 * Keys that are only ever held alongside something else. They are tracked as held
 * (Shift is sprint) but never type and never fire an edge.
 */
const MODIFIER_CODES = new Set([
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
  'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight',
]);

/**
 * Per-step keyboard look, in the same units `look.dx/dy` carries from the mouse,
 * so `applyLook` needs no special case.
 *
 * 12 units per fixed step at `CAMERA.lookSensitivity` (0.0026 rad/unit) and 60 Hz
 * works out to about 1.87 rad/s, roughly 107 degrees a second — quick enough to
 * turn a corner without overshooting it. Pitch is deliberately slower; a docked
 * exhibit frames itself, so pitch is for looking around rather than aiming.
 */
export const KEY_YAW_RATE = 12;
export const KEY_PITCH_RATE = 8;

/**
 * Ceiling on one mousemove's `movementX`/`movementY`, in the same units.
 *
 * Some mice, and Chrome on Windows, report spurious spikes under pointer lock, and
 * every unit goes straight into yaw at 0.0026 rad: a 400-unit spike is a 60° snap.
 * A deliberate flick is far smaller per event — 180° in a tenth of a second is
 * about 200 units an event at 60 events a second — so 250 (37°) passes any real
 * turn and stops the spike.
 */
export const MAX_MOUSE_DELTA = 250;

/**
 * Wheel normalisation, in pixel-mode units (what Chrome reports: about 100 a notch).
 *
 * Firefox can report a mouse wheel in lines (`deltaMode` 1, about 3 a notch), and
 * the camera zooms 0.0045 m per unit, so taken raw a Firefox notch moved the camera
 * 1.35 cm against Chrome's 45 cm. 16 px a line is the conversion three.js's own
 * OrbitControls uses. A page (`deltaMode` 2) is the window height.
 *
 * One event is capped at 120 (0.54 m), so the momentum burst at the end of a
 * trackpad fling cannot throw the camera across its whole 2.2–9 m range at once, and
 * what accumulates between two fixed steps is capped at 240 (1.08 m) for the same
 * reason.
 */
export const WHEEL_LINE_PX = 16;
export const MAX_WHEEL_EVENT = 120;
export const MAX_WHEEL_STEP = 240;

/**
 * How long after an unexpected pointer-lock loss an Escape keydown is taken to be the
 * same press that caused it.
 *
 * Under pointer lock the browser consumes Escape to release the lock, and whether
 * the page then also sees the keydown varies by browser and version. The lock loss
 * is what this module acts on; a keydown arriving close behind it is the same
 * press and must not act a second time, which would open the pause menu and
 * immediately close it again.
 */
export const ESC_AFTER_LOCK_LOSS_MS = 300;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A finite movement component, clamped; anything else is no movement. */
const mouseDelta = (v) => (Number.isFinite(v) ? clamp(v, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA) : 0);

const CONTROLS = 'input, button, select, textarea, a[href], [contenteditable]:not([contenteditable="false"])';
const controlOf = (t) => (typeof t?.closest === 'function' ? t.closest(CONTROLS) ?? null : null);

/**
 * Pure: whether a key event's target is a control the browser should operate.
 *
 * Space activates a focused button or checkbox and the arrows move a slider or
 * scroll a panel, so the museum must neither cancel those keys nor read them as
 * jump and walk while one of these has focus. Which keys a control owns is
 * `controlOwnsKey`'s question.
 */
export const isFormControl = (t) => controlOf(t) !== null;

/** Inputs that are pressed, like a button, rather than typed into or dragged. */
const PRESSED_INPUTS = new Set(['button', 'submit', 'reset', 'image', 'checkbox']);
const PRESS_KEYS = new Set(['Space', 'Enter', 'NumpadEnter']);
const FOLLOW_KEYS = new Set(['Enter', 'NumpadEnter']);

/**
 * Pure: whether the control a key event targets operates this key, so the museum
 * must neither cancel it nor read it.
 *
 * A control that is typed into or dragged (a text field, a select, a slider, an
 * editable region) owns every key. A button or a checkbox owns only the keys that
 * press it, Space and Enter, and a link only Enter, which follows it. When a button
 * owned every key, one Tab onto the corner sound button (the one control focusable
 * during the walk) left W, A, S, D, the arrows and E dead, and the pause menu's
 * Resume hands focus straight back to it: a keyboard-only visitor could not move.
 * A control this cannot place keeps every key, as every control used to.
 */
export function controlOwnsKey(t, code) {
  const control = controlOf(t);
  if (control === null) return false;
  const tag = typeof control.tagName === 'string' ? control.tagName.toLowerCase() : '';
  if (tag === 'button') return PRESS_KEYS.has(code);
  if (tag === 'a') return FOLLOW_KEYS.has(code);
  if (tag === 'input' && PRESSED_INPUTS.has(String(control.type).toLowerCase())) return PRESS_KEYS.has(code);
  return true;
}

/**
 * Pure: printable ASCII only, space to tilde.
 *
 * Both local fonts draw this whole range (all 95 code points are in each file's
 * cmap; Hebrew alef, for one, is in neither). A character outside a font file sends
 * troika to its CDN glyph resolver, which is a third-party request the museum
 * promises never to make, and a blank glyph if that request is blocked. So exhibit
 * typing is limited to what the fonts are known to draw.
 */
export const isTypedAscii = (key) => typeof key === 'string' && key.length === 1 && key >= ' ' && key <= '~';

/**
 * Pure: one wheel event's vertical delta in pixel units, clamped to one event's
 * share (`MAX_WHEEL_EVENT`). The accumulator clamp is the caller's.
 */
export function normalizeWheel(e, win) {
  const dy = Number(e?.deltaY);
  if (!Number.isFinite(dy)) return 0;
  const mode = e.deltaMode;
  const unit = mode === 1 ? WHEEL_LINE_PX : mode === 2 ? (win?.innerHeight || 800) : 1;
  return clamp(dy * unit, -MAX_WHEEL_EVENT, MAX_WHEEL_EVENT);
}

const has = (set, codes) => {
  for (const c of codes) if (set.has(c)) return true;
  return false;
};

/** Pure: pressed key codes → raw movement vector. `z` is negative forward. */
export function mapKeysToMove(pressed) {
  const x = (has(pressed, RIGHT) ? 1 : 0) - (has(pressed, LEFT) ? 1 : 0);
  const z = (has(pressed, BACK) ? 1 : 0) - (has(pressed, FORWARD) ? 1 : 0);
  return { x, z };
}

/**
 * Pure: pressed key codes → look delta, in mouse-equivalent units.
 *
 * The museum was mouse-only for turning until this existed. Movement was on WASD
 * *and* the arrow keys, so a visitor without a pointer could walk forward and
 * strafe but never change facing — which leaves most of the building unreachable,
 * not merely awkward. Arrows stay on movement as originally specified; `,` and `.`
 * turn, matching the `[,][.] TURN` legend the Graphics2D console already uses.
 */
export function mapKeysToLook(pressed) {
  const dx = (has(pressed, TURN_RIGHT) ? 1 : 0) - (has(pressed, TURN_LEFT) ? 1 : 0);
  const dy = (has(pressed, PITCH_DOWN) ? 1 : 0) - (has(pressed, PITCH_UP) ? 1 : 0);
  return { dx: dx * KEY_YAW_RATE, dy: dy * KEY_PITCH_RATE };
}

/** Pure: clamp magnitude to 1 so diagonal movement is not faster. */
export function normalizeMove({ x, z }) {
  const m = Math.hypot(x, z);
  if (m <= 1 || m === 0) return { x, z };
  return { x: x / m, z: z / m };
}

/**
 * Collapses keyboard and mouse input into a single intent object.
 *
 * Exactly one consumer receives text at a time, decided by `focus`. This is
 * what stops the character from walking away while a visitor types an
 * expression into an exhibit terminal. Escape is always delivered so a docked
 * visitor can never be trapped — including under pointer lock, where the browser
 * keeps the key for itself and only the lock loss reaches the page (see
 * `_onLockChange`).
 *
 * Touch arrives through `setStick` and `look` (ui/TouchControls.js).
 */
export class Input {
  constructor({ target, doc = document, win = window } = {}) {
    this.target = target;
    this.doc = doc;
    this.win = win;

    this._pressed = new Set();
    this._focus = FOCUS.WORLD;
    this._dragging = false;
    /** The on-screen stick, as a raw movement vector, and whether it is pushed to a run. */
    this._stick = { x: 0, z: 0, run: false };

    this._look = { dx: 0, dy: 0 };
    this._zoom = 0;
    this._text = [];
    /**
     * Parallel to `_text`: true where that character came from the browser's key
     * auto-repeat (`e.repeat`). Terminals want repeats (hold a key, get a run of
     * it), so they stay in `text`; a toggle does not, and without this it could
     * not tell. A held [P] on the Music Box flipped play on and off at the repeat
     * rate the OS sends them.
     */
    this._textRepeats = [];
    this._backspaces = 0;
    this._edges = {
      jump: false, engage: false, release: false, submit: false, lockLost: false,
    };

    // Pointer-lock bookkeeping. `_wasLocked` is the last state the browser reported,
    // so a request that never took (unlocked → unlocked) is not read as a loss.
    // `_exitingLock` marks an exit this module asked for, which is not a loss either.
    this._wasLocked = false;
    this._exitingLock = false;
    this._skipNextMove = false;
    this._lockLostAt = -Infinity;

    this.onFocusChange = new Signal('input:focus');
    /**
     * Emitted synchronously from inside the M keydown, never deferred to a fixed
     * step: Safari only lets `play()` start audio from within the gesture's own
     * call stack, and a mute toggle can be what starts it.
     */
    this.onMuteToggle = new Signal('input:mute');
    /** The G key, while walking: open the map. */
    this.onGuide = new Signal('input:guide');

    this._bindings = [];
    this._bind(doc, 'keydown', (e) => this._onKeyDown(e));
    this._bind(doc, 'keyup', (e) => this._onKeyUp(e));
    this._bind(win, 'blur', () => this._clearHeld());
    // A tab hidden mid-press can miss the keyup of the key held as it went.
    this._bind(doc, 'visibilitychange', () => {
      if (this.doc.visibilityState === 'hidden') this._clearHeld();
    });
    // The browser's context menu takes the keyboard while it is open, so a key
    // released over it never reports its keyup. The menu offers nothing on a canvas.
    this._bind(target, 'contextmenu', (e) => { e.preventDefault?.(); this._clearHeld(); });
    this._bind(doc, 'pointerlockchange', (e) => this._onLockChange(e));
    this._bind(doc, 'mousemove', (e) => this._onMouseMove(e));
    this._bind(target, 'mousedown', (e) => { if (e.button === 0) this._dragging = true; });
    this._bind(doc, 'mouseup', (e) => { if (e.button === 0) this._dragging = false; });
    this._bind(target, 'wheel', (e) => {
      e.preventDefault();
      this._zoom = clamp(this._zoom + normalizeWheel(e, this.win), -MAX_WHEEL_STEP, MAX_WHEEL_STEP);
    }, { passive: false });
  }

  _bind(node, type, fn, options) {
    if (!node?.addEventListener) return;
    node.addEventListener(type, fn, options);
    this._bindings.push([node, type, fn]);
  }

  get focus() { return this._focus; }

  setStick({ x, z }, run) { this._stick = { x, z, run }; }

  /** Turn the view, in mouse units. */
  look(dx, dy) {
    this._look.dx += mouseDelta(dx);
    this._look.dy += mouseDelta(dy);
  }

  /** Whether the canvas holds the pointer right now, as the browser reports it. */
  get pointerLocked() { return this.doc.pointerLockElement === this.target; }

  setFocus(focus) {
    if (focus === this._focus) return;
    const previous = this._focus;
    this._focus = focus;
    this._text.length = 0;
    this._textRepeats.length = 0;
    this._backspaces = 0;
    this._zoom = 0;
    this._look.dx = 0;
    this._look.dy = 0;
    this._clearEdges();
    // Pointer lock is only released for the pause menu: EXHIBIT keeps the
    // camera docked and needs no cursor, so dropping the lock there would
    // force an unnecessary re-click to recapture after every exhibit. The exit is
    // marked as ours first, so the lock change it causes is not read as the
    // visitor pressing Escape.
    if (focus === FOCUS.MENU) {
      this._exitingLock = this.pointerLocked;
      this.doc.exitPointerLock?.();
    }
    this.onFocusChange.emit({ focus, previous });
  }

  /**
   * Keys the museum consumes, whose browser default would fight the visitor.
   *
   * Space is the one that matters: it is the jump key, and its default action is to
   * scroll the page. Arrows scroll too. Backspace is here because in some browsers it
   * still navigates back, and it is the exhibit text editor's delete key — losing the
   * whole museum mid-sentence because you fixed a typo is not an acceptable outcome.
   */
  static CONSUMED = new Set([
    'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace',
  ]);

  _onKeyDown(e) {
    // Whether a focused control operates this key (a button: Space and Enter only).
    const onControl = controlOwnsKey(e.target, e.code);
    // An OS or browser chord (Cmd+A, Ctrl+R, Cmd+Left for back) is never game input,
    // and keeps its default. AltGr reports itself as Ctrl+Alt on Windows and is how
    // `@`, `{` and `[` are typed on many European layouts, so it is not a chord.
    const altGraph = e.getModifierState?.('AltGraph') === true;
    const chord = (e.metaKey === true || e.ctrlKey === true) && !altGraph;

    // Before any focus branching: the default is unwanted in the world and in an
    // exhibit, and `preventDefault` only suppresses the browser's own action — the
    // handlers below still see the key, so text entry keeps working. Not in the pause
    // menu or on a focused control, where Space and the arrows are how a keyboard
    // visitor presses a button, ticks a checkbox and moves a slider: cancelling them
    // there made the Reduced-motion checkbox impossible to toggle without a mouse.
    if (Input.CONSUMED.has(e.code) && this._focus !== FOCUS.MENU && !onControl && !chord) {
      e.preventDefault?.();
    }

    if (e.code === 'Escape') {
      // A held Escape repeats, and every repeat would toggle the pause menu again.
      if (e.repeat) return;
      if (Number.isFinite(e.timeStamp) && e.timeStamp - this._lockLostAt < ESC_AFTER_LOCK_LOSS_MS) {
        this._lockLostAt = -Infinity; // one press, one swallow
        return;
      }
      this._edges.release = true;
      return;
    }

    if (MODIFIER_CODES.has(e.code)) {
      if (!e.repeat) this._pressed.add(e.code);
      return;
    }

    // macOS delivers no keyup for a key pressed while Cmd is held, so Cmd+A used to
    // leave KeyA held for good: the character strafed until the window blurred.
    if (chord) return;

    // _pressed tracks physically-held keys regardless of focus, so a key
    // held through an EXHIBIT round-trip is still down when WORLD returns.
    if (!e.repeat && !onControl) this._pressed.add(e.code);

    if (this._focus === FOCUS.EXHIBIT) {
      // A focused button's own Enter or Space presses it, and only it: the tour's Next
      // button sits over a docked exhibit that would otherwise submit as well.
      if (onControl) return;
      if (e.code === 'Backspace') { this._backspaces += 1; return; }
      if (e.code === 'Enter') { this._edges.submit = true; return; }
      // Mid-composition keys belong to the IME, not the exhibit.
      if (!e.isComposing && isTypedAscii(e.key)) {
        this._text.push(e.key);
        this._textRepeats.push(e.repeat === true);
      }
      return;
    }

    // After the EXHIBIT branch, so M types into a terminal; before the MENU return,
    // so it works from the pause menu, where the sound controls are.
    if (e.code === 'KeyM' && !e.repeat && !e.altKey) this.onMuteToggle.emit({ source: 'key' });

    if (this._focus === FOCUS.MENU || onControl) return;

    if (e.repeat) return;
    if (e.code === 'Space') this._edges.jump = true;
    if (e.code === 'KeyE') this._edges.engage = true;
    if (e.code === 'KeyG') this.onGuide.emit();
  }

  _onKeyUp(e) {
    this._pressed.delete(e.code);
    // The other half of the Cmd problem: whatever was pressed under Cmd never reports
    // its release, so releasing Cmd itself is the last reliable moment to forget it.
    if (e.code === 'MetaLeft' || e.code === 'MetaRight') this._pressed.clear();
  }

  _onMouseMove(e) {
    if (!this.pointerLocked && !this._dragging) return;
    // The first event after the lock is gained can carry the whole jump from wherever
    // the cursor was to the lock point.
    if (this._skipNextMove) { this._skipNextMove = false; return; }
    this.look(e.movementX ?? 0, e.movementY ?? 0);
  }

  /**
   * The browser's report that the lock changed: the only sign of an Escape pressed
   * under pointer lock.
   *
   * A loss we did not ask for, with the page still focused and visible, is the
   * visitor pressing Escape (or the browser revoking the lock, which wants the same
   * answer). Docked, it releases the exhibit; walking, it raises `lockLost`, which
   * the fixed step turns into the pause menu. A loss with the page unfocused or
   * hidden is an alt-tab or a tab switch, and gets no menu.
   */
  _onLockChange(e) {
    if (this.pointerLocked) {
      this._wasLocked = true;
      this._skipNextMove = true;
      // A fresh lock means any exit we asked for is over, reported or not.
      this._exitingLock = false;
      return;
    }
    if (!this._wasLocked) return; // a request that never took
    this._wasLocked = false;
    this._clearHeld();
    if (this._exitingLock) { this._exitingLock = false; return; }
    if (this.doc.hasFocus?.() === false || this.doc.visibilityState === 'hidden') return;

    this._lockLostAt = Number.isFinite(e?.timeStamp) ? e.timeStamp : -Infinity;
    if (this._focus === FOCUS.EXHIBIT) this._edges.release = true;
    else if (this._focus === FOCUS.WORLD) this._edges.lockLost = true;
  }

  /**
   * Requests the lock with raw, unaccelerated movement where the browser offers it,
   * which also removes the OS-acceleration spikes `MAX_MOUSE_DELTA` exists for.
   *
   * Chrome returns a Promise and rejects it — logged as an uncaught error if nothing
   * listens — when the option is unsupported (`NotSupportedError`, retried without
   * it), when the click comes within about a second of an Escape exit, or when the
   * document is not focused. Those last two are the browser saying "not now"; the
   * next click asks again. Browsers that return nothing, or ignore the option,
   * simply lock.
   */
  requestPointerLock() {
    const t = this.target;
    // A finger has no pointer to lock.
    if (onTouch()) return;
    if (typeof t?.requestPointerLock !== 'function') return;
    const plain = () => {
      try { t.requestPointerLock()?.catch?.(() => {}); } catch { /* not now */ }
    };
    try {
      const p = t.requestPointerLock({ unadjustedMovement: true });
      p?.catch?.((err) => { if (err?.name === 'NotSupportedError') plain(); });
    } catch {
      plain();
    }
  }

  /** Drops everything in flight: held keys, drag, edges, text, look and zoom. */
  reset() {
    this._clearHeld();
    this._clearEdges();
    this._text.length = 0;
    this._textRepeats.length = 0;
    this._backspaces = 0;
    this._look.dx = 0;
    this._look.dy = 0;
    this._zoom = 0;
  }

  _clearHeld() {
    this._pressed.clear();
    this._dragging = false;
    this._stick = { x: 0, z: 0, run: false };
  }

  _clearEdges() {
    this._edges.jump = false;
    this._edges.engage = false;
    this._edges.release = false;
    this._edges.submit = false;
    this._edges.lockLost = false;
  }

  /** Read the current intent and drain all edge-triggered state. */
  readIntent() {
    const free = this._focus === FOCUS.WORLD;
    const keys = mapKeysToMove(this._pressed);
    const move = free ? normalizeMove({ x: keys.x + this._stick.x, z: keys.z + this._stick.z }) : { x: 0, z: 0 };
    // Keyboard look is summed with the mouse rather than replacing it, so a
    // visitor can use either or both. Suppressed outside WORLD focus for the same
    // reason movement is: a docked exhibit owns the keys.
    const keyLook = free ? mapKeysToLook(this._pressed) : { dx: 0, dy: 0 };

    const intent = {
      move,
      look: { dx: this._look.dx + keyLook.dx, dy: this._look.dy + keyLook.dy },
      zoom: this._zoom,
      sprint: free && (this._stick.run || has(this._pressed, SPRINT)),
      jumpPressed: this._edges.jump,
      engagePressed: this._edges.engage,
      releasePressed: this._edges.release,
      submitPressed: this._edges.submit,
      lockLost: this._edges.lockLost,
      text: this._text.slice(),
      /** Per character of `text`: whether it was a key auto-repeat. */
      textRepeats: this._textRepeats.slice(),
      backspaces: this._backspaces,
      focus: this._focus,
    };

    this._look.dx = 0;
    this._look.dy = 0;
    this._zoom = 0;
    this._text.length = 0;
    this._textRepeats.length = 0;
    this._backspaces = 0;
    this._clearEdges();

    return intent;
  }

  dispose() {
    for (const [node, type, fn] of this._bindings) node.removeEventListener(type, fn);
    this._bindings.length = 0;
    this._pressed.clear();
    this.onFocusChange.clear();
    this.onMuteToggle.clear();
  }
}
