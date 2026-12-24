import { describe, it, expect, vi } from 'vitest';
import {
  Input, FOCUS, mapKeysToMove, normalizeMove, mapKeysToLook, KEY_YAW_RATE, KEY_PITCH_RATE,
  isFormControl, controlOwnsKey, isTypedAscii, normalizeWheel,
  MAX_MOUSE_DELTA, MAX_WHEEL_EVENT, MAX_WHEEL_STEP, WHEEL_LINE_PX, ESC_AFTER_LOCK_LOSS_MS,
} from '../../src/core/Input.js';

describe('mapKeysToMove', () => {
  it('maps W to forward as negative z', () => {
    expect(mapKeysToMove(new Set(['KeyW']))).toEqual({ x: 0, z: -1 });
  });

  it('maps S to backward as positive z', () => {
    expect(mapKeysToMove(new Set(['KeyS']))).toEqual({ x: 0, z: 1 });
  });

  it('maps A and D to negative and positive x', () => {
    expect(mapKeysToMove(new Set(['KeyA']))).toEqual({ x: -1, z: 0 });
    expect(mapKeysToMove(new Set(['KeyD']))).toEqual({ x: 1, z: 0 });
  });

  it('treats arrow keys as equivalent to WASD', () => {
    expect(mapKeysToMove(new Set(['ArrowUp']))).toEqual({ x: 0, z: -1 });
    expect(mapKeysToMove(new Set(['ArrowLeft']))).toEqual({ x: -1, z: 0 });
  });

  it('cancels opposing keys to zero', () => {
    expect(mapKeysToMove(new Set(['KeyW', 'KeyS']))).toEqual({ x: 0, z: 0 });
  });

  it('combines perpendicular keys', () => {
    expect(mapKeysToMove(new Set(['KeyW', 'KeyD']))).toEqual({ x: 1, z: -1 });
  });

  it('returns zero for no keys', () => {
    expect(mapKeysToMove(new Set())).toEqual({ x: 0, z: 0 });
  });
});

describe('normalizeMove', () => {
  it('leaves a zero vector alone without dividing by zero', () => {
    expect(normalizeMove({ x: 0, z: 0 })).toEqual({ x: 0, z: 0 });
  });

  it('leaves a unit axis vector at magnitude 1', () => {
    expect(normalizeMove({ x: 0, z: -1 })).toEqual({ x: 0, z: -1 });
  });

  it('scales a diagonal to magnitude 1 so diagonals are not faster', () => {
    const r = normalizeMove({ x: 1, z: -1 });
    expect(Math.hypot(r.x, r.z)).toBeCloseTo(1, 10);
    expect(r.x).toBeCloseTo(Math.SQRT1_2, 10);
  });

  it('preserves sub-unit magnitudes from analogue sticks', () => {
    const r = normalizeMove({ x: 0.3, z: 0 });
    expect(r.x).toBeCloseTo(0.3, 10);
  });
});

/**
 * Minimal DOM doubles: Input must be testable without a browser.
 *
 * Each synthetic node owns a private handler map keyed by event type, so
 * `fire` must be told which node to dispatch on. This is what lets a test
 * actually assert *which* node a listener was bound to (and later removed
 * from) instead of any handler for that event type answering regardless of
 * node — see Finding 5 in the review that motivated this rewrite.
 */
function harness() {
  const makeNode = () => {
    const handlers = new Map();
    return {
      handlers,
      addEventListener: (type, fn, _options) => {
        if (!handlers.has(type)) handlers.set(type, new Set());
        handlers.get(type).add(fn);
      },
      removeEventListener: (type, fn) => handlers.get(type)?.delete(fn),
      requestPointerLock: vi.fn(),
      ownerDocument: null,
    };
  };
  const target = makeNode();
  const doc = { ...makeNode(), pointerLockElement: null, exitPointerLock: vi.fn() };
  const win = makeNode();
  const fire = (node, type, event = {}) => {
    for (const fn of [...(node.handlers.get(type) ?? [])]) fn({ preventDefault() {}, ...event });
  };
  return { target, doc, win, fire };
}

describe('Input', () => {
  it('reports held movement keys in the intent', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'KeyW' });
    expect(input.readIntent().move).toEqual({ x: 0, z: -1 });
  });

  it('keeps reporting a held key across successive reads', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'KeyD' });
    input.readIntent();
    expect(input.readIntent().move).toEqual({ x: 1, z: 0 });
  });

  it('stops reporting movement after keyup', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'KeyW' });
    h.fire(h.doc, 'keyup', { code: 'KeyW' });
    expect(input.readIntent().move).toEqual({ x: 0, z: 0 });
  });

  it('turns the camera from the keyboard, with no mouse involved', () => {
    // The claim that matters. An earlier version tested only the pure mapping, and
    // deleting the line that feeds it into the intent left every test green while
    // keyboard turning did nothing at all.
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'Period' });
    expect(input.readIntent().look.dx).toBe(KEY_YAW_RATE);
    h.fire(h.doc, 'keyup', { code: 'Period' });
    h.fire(h.doc, 'keydown', { code: 'Comma' });
    expect(input.readIntent().look.dx).toBe(-KEY_YAW_RATE);
  });

  it('pitches the camera from the keyboard', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'PageUp' });
    expect(input.readIntent().look.dy).toBe(-KEY_PITCH_RATE);
  });

  it('keeps turning while the key is held, across successive reads', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'Period' });
    input.readIntent();
    expect(input.readIntent().look.dx).toBe(KEY_YAW_RATE);
  });

  it('stops turning after keyup', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'Period' });
    h.fire(h.doc, 'keyup', { code: 'Period' });
    expect(input.readIntent().look.dx).toBe(0);
  });

  it('does not turn the camera while an exhibit owns the keys', () => {
    // Typing a full stop into an exhibit terminal must not swing the camera.
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    h.fire(h.doc, 'keydown', { code: 'Period', key: '.' });
    expect(input.readIntent().look.dx).toBe(0);
  });

  it('reports sprint while shift is held', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'ShiftLeft' });
    expect(input.readIntent().sprint).toBe(true);
    h.fire(h.doc, 'keyup', { code: 'ShiftLeft' });
    expect(input.readIntent().sprint).toBe(false);
  });

  it('drains jumpPressed so one keydown yields exactly one jump', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'Space' });
    expect(input.readIntent().jumpPressed).toBe(true);
    expect(input.readIntent().jumpPressed).toBe(false);
  });

  it('does not retrigger jump from key repeat', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'Space' });
    input.readIntent();
    h.fire(h.doc, 'keydown', { code: 'Space', repeat: true });
    expect(input.readIntent().jumpPressed).toBe(false);
  });

  it('drains engagePressed from KeyE', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'KeyE' });
    expect(input.readIntent().engagePressed).toBe(true);
    expect(input.readIntent().engagePressed).toBe(false);
  });

  it('drains releasePressed from Escape', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'Escape' });
    expect(input.readIntent().releasePressed).toBe(true);
  });

  it('accumulates look deltas and drains them on read', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = h.target;
    h.fire(h.doc, 'mousemove', { movementX: 4, movementY: -3 });
    h.fire(h.doc, 'mousemove', { movementX: 1, movementY: 2 });
    expect(input.readIntent().look).toEqual({ dx: 5, dy: -1 });
    expect(input.readIntent().look).toEqual({ dx: 0, dy: 0 });
  });

  it('ignores mouse movement when the pointer is not locked and no drag is active', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = null;
    h.fire(h.doc, 'mousemove', { movementX: 10, movementY: 10 });
    expect(input.readIntent().look).toEqual({ dx: 0, dy: 0 });
  });

  it('accepts look from a mouse drag as the pointer-lock fallback', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = null;
    h.fire(h.target, 'mousedown', { button: 0 });
    h.fire(h.doc, 'mousemove', { movementX: 6, movementY: 0 });
    expect(input.readIntent().look.dx).toBe(6);
    h.fire(h.doc, 'mouseup', { button: 0 });
    h.fire(h.doc, 'mousemove', { movementX: 6, movementY: 0 });
    expect(input.readIntent().look.dx).toBe(0);
  });

  it('accumulates and drains zoom from wheel events', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.target, 'wheel', { deltaY: 100 });
    h.fire(h.target, 'wheel', { deltaY: 50 });
    expect(input.readIntent().zoom).toBe(150);
    expect(input.readIntent().zoom).toBe(0);
  });

  it('suppresses movement and routes characters to text when focus is EXHIBIT', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    h.fire(h.doc, 'keydown', { code: 'KeyW', key: 'w' });
    const intent = input.readIntent();
    expect(intent.move).toEqual({ x: 0, z: 0 });
    expect(intent.text).toEqual(['w']);
  });

  it('collects only printable single characters into text', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    h.fire(h.doc, 'keydown', { code: 'Digit2', key: '2' });
    h.fire(h.doc, 'keydown', { code: 'ShiftLeft', key: 'Shift' });
    h.fire(h.doc, 'keydown', { code: 'Equal', key: '+' });
    expect(input.readIntent().text).toEqual(['2', '+']);
  });

  it('marks which typed characters were key auto-repeats, keeping them in text', () => {
    // Terminals want a held key's run; a toggle needs to tell the run from a press.
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    h.fire(h.doc, 'keydown', { code: 'KeyP', key: 'p' });
    h.fire(h.doc, 'keydown', { code: 'KeyP', key: 'p', repeat: true });
    h.fire(h.doc, 'keydown', { code: 'KeyA', key: 'a' });
    const intent = input.readIntent();
    expect(intent.text).toEqual(['p', 'p', 'a']);
    expect(intent.textRepeats).toEqual([false, true, false]);
    // Drained with the text.
    expect(input.readIntent().textRepeats).toEqual([]);
  });

  it('counts backspaces separately from text', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    h.fire(h.doc, 'keydown', { code: 'Backspace', key: 'Backspace' });
    h.fire(h.doc, 'keydown', { code: 'Backspace', key: 'Backspace' });
    const intent = input.readIntent();
    expect(intent.backspaces).toBe(2);
    expect(intent.text).toEqual([]);
  });

  it('reports submitPressed from Enter while docked', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    h.fire(h.doc, 'keydown', { code: 'Enter', key: 'Enter' });
    expect(input.readIntent().submitPressed).toBe(true);
  });

  it('still reports releasePressed from Escape while focus is EXHIBIT', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    h.fire(h.doc, 'keydown', { code: 'Escape', key: 'Escape' });
    expect(input.readIntent().releasePressed).toBe(true);
  });

  it('does not collect text while focus is WORLD', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'KeyQ', key: 'q' });
    expect(input.readIntent().text).toEqual([]);
  });

  it('clears held keys on blur so a key held during tab-out does not stick', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'KeyW' });
    h.fire(h.win, 'blur');
    expect(input.readIntent().move).toEqual({ x: 0, z: 0 });
  });

  it('emits onFocusChange when focus changes and not when it repeats', () => {
    const h = harness();
    const input = new Input(h);
    const fn = vi.fn();
    input.onFocusChange.on(fn);
    input.setFocus(FOCUS.EXHIBIT);
    input.setFocus(FOCUS.EXHIBIT);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith({ focus: FOCUS.EXHIBIT, previous: FOCUS.WORLD });
  });

  it('reports the current focus on the intent', () => {
    const h = harness();
    const input = new Input(h);
    expect(input.readIntent().focus).toBe(FOCUS.WORLD);
    input.setFocus(FOCUS.MENU);
    expect(input.readIntent().focus).toBe(FOCUS.MENU);
  });

  it('suppresses movement and text while focus is MENU', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.MENU);
    h.fire(h.doc, 'keydown', { code: 'KeyW', key: 'w' });
    const intent = input.readIntent();
    expect(intent.move).toEqual({ x: 0, z: 0 });
    expect(intent.text).toEqual([]);
  });

  it('removes every listener on dispose', () => {
    const h = harness();
    const input = new Input(h);
    input.dispose();
    for (const node of [h.target, h.doc, h.win]) {
      for (const set of node.handlers.values()) expect(set.size).toBe(0);
    }
  });

  it('keeps accumulating look deltas from a drag once the cursor leaves the canvas', () => {
    // mousemove must be bound to doc, not target, or dragging outside the
    // canvas silently stops delivering look deltas (Finding 1).
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = null;
    h.fire(h.target, 'mousedown', { button: 0 });
    h.fire(h.doc, 'mousemove', { movementX: 6, movementY: 0 });
    expect(input.readIntent().look.dx).toBe(6);
  });

  it('clears dragging state on blur so movement after alt-tab is ignored', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = null;
    h.fire(h.target, 'mousedown', { button: 0 });
    h.fire(h.win, 'blur');
    h.fire(h.doc, 'mousemove', { movementX: 10, movementY: 10 });
    expect(input.readIntent().look).toEqual({ dx: 0, dy: 0 });
  });

  it('keeps a held movement key alive across an EXHIBIT round-trip with no intervening keyup', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'KeyW' });
    input.setFocus(FOCUS.EXHIBIT);
    input.setFocus(FOCUS.WORLD);
    expect(input.readIntent().move).toEqual({ x: 0, z: -1 });
  });

  it('drains a pending edge so it does not survive a focus change', () => {
    const h = harness();
    const input = new Input(h);
    h.fire(h.doc, 'keydown', { code: 'Space' });
    input.setFocus(FOCUS.EXHIBIT);
    expect(input.readIntent().jumpPressed).toBe(false);
  });

  it('drains zoom and look accumulated before a focus change', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = h.target;
    h.fire(h.doc, 'mousemove', { movementX: 5, movementY: 5 });
    h.fire(h.target, 'wheel', { deltaY: 100 });
    input.setFocus(FOCUS.EXHIBIT);
    const intent = input.readIntent();
    expect(intent.look).toEqual({ dx: 0, dy: 0 });
    expect(intent.zoom).toBe(0);
  });

  it('releases pointer lock when entering the pause menu', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.MENU);
    expect(h.doc.exitPointerLock).toHaveBeenCalledTimes(1);
  });

  it('does not release pointer lock when docking into an exhibit', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    expect(h.doc.exitPointerLock).not.toHaveBeenCalled();
  });

  it('still reports releasePressed from Escape while focus is MENU', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.MENU);
    h.fire(h.doc, 'keydown', { code: 'Escape' });
    expect(input.readIntent().releasePressed).toBe(true);
  });

  it('prevents the native page scroll on wheel input', () => {
    const h = harness();
    const input = new Input(h);
    const preventDefault = vi.fn();
    h.fire(h.target, 'wheel', { deltaY: 10, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it('requests pointer lock on the target element, asking for raw movement', () => {
    // Changed with the lock rework: the request now asks for unaccelerated movement,
    // which also removes the OS-acceleration spikes the mouse clamp exists for.
    const h = harness();
    const input = new Input(h);
    input.requestPointerLock();
    expect(h.target.requestPointerLock).toHaveBeenCalledTimes(1);
    expect(h.target.requestPointerLock).toHaveBeenCalledWith({ unadjustedMovement: true });
  });
});

describe('mapKeysToLook — keyboard turning', () => {
  const keys = (...codes) => new Set(codes);

  it('is still when nothing is pressed', () => {
    expect(mapKeysToLook(keys())).toEqual({ dx: 0, dy: 0 });
  });

  it('turns left and right on comma and period', () => {
    // Without this the museum was mouse-only for turning: movement was on WASD and
    // the arrows, so a visitor without a pointer could walk and strafe but never
    // change facing, leaving most of the building unreachable.
    expect(mapKeysToLook(keys('Period')).dx).toBe(KEY_YAW_RATE);
    expect(mapKeysToLook(keys('Comma')).dx).toBe(-KEY_YAW_RATE);
  });

  it('pitches on PageUp and PageDown', () => {
    expect(mapKeysToLook(keys('PageDown')).dy).toBe(KEY_PITCH_RATE);
    expect(mapKeysToLook(keys('PageUp')).dy).toBe(-KEY_PITCH_RATE);
  });

  it('cancels opposing keys rather than picking one', () => {
    expect(mapKeysToLook(keys('Comma', 'Period')).dx).toBe(0);
    expect(mapKeysToLook(keys('PageUp', 'PageDown')).dy).toBe(0);
  });

  it('leaves the arrow keys to movement', () => {
    // Arrows stay on movement as originally specified; reassigning them would take
    // a capability away from visitors who use them by preference.
    for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      expect(mapKeysToLook(keys(code)), code).toEqual({ dx: 0, dy: 0 });
    }
  });

  it('turns yaw and pitch independently', () => {
    expect(mapKeysToLook(keys('Period', 'PageUp'))).toEqual({
      dx: KEY_YAW_RATE, dy: -KEY_PITCH_RATE,
    });
  });

  it('pitches more slowly than it yaws', () => {
    // A docked exhibit frames itself, so pitch is for looking around, not aiming.
    expect(KEY_PITCH_RATE).toBeLessThan(KEY_YAW_RATE);
  });
});

describe('browser defaults that fight the visitor', () => {
  const press = (h, code, focus = null) => {
    const input = new Input(h);
    if (focus) input.setFocus(focus);
    const preventDefault = vi.fn();
    h.fire(h.doc, 'keydown', { code, key: code, preventDefault });
    return { input, preventDefault };
  };

  it('suppresses the page-scroll default on jump and the arrow keys', () => {
    // Space is the jump key and its browser default is to scroll the page; arrows
    // scroll too. Nothing in Input called preventDefault at all before this test,
    // so every jump also scrolled the document.
    for (const code of ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace']) {
      const { preventDefault } = press(harness(), code);
      expect(preventDefault, code).toHaveBeenCalled();
    }
  });

  it('leaves keys it does not consume alone', () => {
    // A blanket preventDefault would break browser shortcuts, reload and a11y tools.
    for (const code of ['KeyW', 'KeyE', 'Tab', 'F5', 'KeyR', 'Escape']) {
      const { preventDefault } = press(harness(), code);
      expect(preventDefault, code).not.toHaveBeenCalled();
    }
  });

  it('still delivers jump to the museum after suppressing the default', () => {
    // preventDefault must stop the browser, not the game.
    const h = harness();
    const { input } = press(h, 'Space');
    expect(input.readIntent().jumpPressed).toBe(true);
  });

  it('suppresses the default in the exhibit editor too, without eating the character', () => {
    // Backspace can still navigate back in some browsers, and losing the museum
    // because you fixed a typo mid-expression is not an acceptable outcome. The
    // space character must still reach the text buffer.
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    const preventDefault = vi.fn();
    h.fire(h.doc, 'keydown', { code: 'Space', key: ' ', preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(input.readIntent().text).toContain(' ');
  });
});

/** A key event with a spy on its default, so a test can ask whether it was cancelled. */
const keyEvent = (code, extra = {}) => ({ code, key: code, preventDefault: vi.fn(), ...extra });
const keydown = (h, code, extra = {}) => {
  const e = keyEvent(code, extra);
  h.fire(h.doc, 'keydown', e);
  return e;
};
/** The browser's two halves of a lock: the element changes, then the event says so. */
const lock = (h, timeStamp = 0) => {
  h.doc.pointerLockElement = h.target;
  h.fire(h.doc, 'pointerlockchange', { timeStamp });
};
const unlock = (h, timeStamp = 0) => {
  h.doc.pointerLockElement = null;
  h.fire(h.doc, 'pointerlockchange', { timeStamp });
};
/** What `Element.closest` returns for a focused button: something, rather than null. */
const CONTROL = { closest: () => ({}) };
const NOT_A_CONTROL = { closest: () => null };

describe('keys the pause menu and form controls need', () => {
  it('does not cancel Space, the arrows or Backspace while the pause menu is open', () => {
    // Space ticks the focused Reduced-motion checkbox and presses a focused button; the
    // arrows scroll the panel. Cancelling them made the menu unusable from a keyboard.
    for (const code of ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace']) {
      const h = harness();
      const input = new Input(h);
      input.setFocus(FOCUS.MENU);
      expect(keydown(h, code).preventDefault, code).not.toHaveBeenCalled();
    }
  });

  it('leaves a focused control alone in the world: no cancel, no jump, nothing held', () => {
    const h = harness();
    const input = new Input(h);
    const space = keydown(h, 'Space', { target: CONTROL });
    keydown(h, 'KeyW', { target: CONTROL });
    expect(space.preventDefault).not.toHaveBeenCalled();
    const intent = input.readIntent();
    expect(intent.jumpPressed).toBe(false);
    expect(intent.move).toEqual({ x: 0, z: 0 });
  });

  it('still cancels and plays the keys when the target is not a control', () => {
    const h = harness();
    const input = new Input(h);
    expect(keydown(h, 'Space', { target: NOT_A_CONTROL }).preventDefault).toHaveBeenCalled();
    expect(input.readIntent().jumpPressed).toBe(true);
  });

  it('recognises controls only through closest(), so a bare document or window is not one', () => {
    expect(isFormControl(CONTROL)).toBe(true);
    expect(isFormControl(NOT_A_CONTROL)).toBe(false);
    for (const t of [undefined, null, {}, { closest: 'nope' }]) expect(isFormControl(t)).toBe(false);
  });
});

/** A focused element whose nearest control is this one, as `closest` would find it. */
const focused = (tagName, type) => ({ closest: () => ({ tagName, type }) });
const BUTTON = focused('BUTTON', 'button');

describe('a focused button owns only the keys that press it', () => {
  it('leaves Space and Enter to the button, uncancelled, with no jump', () => {
    const h = harness();
    const input = new Input(h);
    const space = keydown(h, 'Space', { target: BUTTON });
    keydown(h, 'Enter', { target: BUTTON });
    expect(space.preventDefault).not.toHaveBeenCalled();
    expect(input.readIntent().jumpPressed).toBe(false);
  });

  it('still walks, turns and engages: one Tab onto the sound button used to stop all three', () => {
    const h = harness();
    const input = new Input(h);
    keydown(h, 'KeyW', { target: BUTTON });
    keydown(h, 'KeyE', { target: BUTTON });
    const intent = input.readIntent();
    expect(intent.move).toEqual({ x: 0, z: -1 });
    expect(intent.engagePressed).toBe(true);
    // The arrows walk too, and are cancelled so they do not scroll the page.
    const h2 = harness();
    const input2 = new Input(h2);
    const left = keydown(h2, 'ArrowLeft', { target: BUTTON });
    keydown(h2, 'Comma', { target: BUTTON });
    expect(left.preventDefault).toHaveBeenCalled();
    expect(input2.readIntent().move).toEqual({ x: -1, z: 0 });
  });

  it('places each kind of control', () => {
    for (const code of ['Space', 'Enter', 'NumpadEnter']) {
      expect(controlOwnsKey(BUTTON, code), code).toBe(true);
      expect(controlOwnsKey(focused('INPUT', 'checkbox'), code), code).toBe(true);
    }
    for (const code of ['KeyW', 'ArrowUp', 'KeyE', 'Comma', 'PageUp']) {
      expect(controlOwnsKey(BUTTON, code), code).toBe(false);
      expect(controlOwnsKey(focused('INPUT', 'checkbox'), code), code).toBe(false);
    }
    // A link follows on Enter only; Space is the museum's.
    expect(controlOwnsKey(focused('A'), 'Enter')).toBe(true);
    expect(controlOwnsKey(focused('A'), 'Space')).toBe(false);
    // A slider, a text field and anything unplaceable own every key.
    for (const code of ['Space', 'ArrowLeft', 'KeyW']) {
      expect(controlOwnsKey(focused('INPUT', 'range'), code), code).toBe(true);
      expect(controlOwnsKey(focused('INPUT', 'text'), code), code).toBe(true);
      expect(controlOwnsKey(focused('TEXTAREA'), code), code).toBe(true);
      expect(controlOwnsKey(CONTROL, code), code).toBe(true);
    }
    for (const t of [undefined, null, {}, NOT_A_CONTROL]) expect(controlOwnsKey(t, 'Space')).toBe(false);
  });
});

describe('the mute key', () => {
  const muteCount = (setup, extra = {}) => {
    const h = harness();
    const input = new Input(h);
    const fn = vi.fn();
    input.onMuteToggle.on(fn);
    setup?.(input);
    keydown(h, 'KeyM', { key: 'm', ...extra });
    return { calls: fn.mock.calls, input };
  };

  it('toggles from the world and from the pause menu, synchronously inside the keydown', () => {
    expect(muteCount().calls).toEqual([[{ source: 'key' }]]);
    expect(muteCount((i) => i.setFocus(FOCUS.MENU)).calls).toHaveLength(1);
  });

  it('types an m into a docked exhibit instead of muting', () => {
    const { calls, input } = muteCount((i) => i.setFocus(FOCUS.EXHIBIT));
    expect(calls).toHaveLength(0);
    expect(input.readIntent().text).toEqual(['m']);
  });

  it('ignores key repeat, Cmd+M (minimise) and Alt+M', () => {
    expect(muteCount(null, { repeat: true }).calls).toHaveLength(0);
    expect(muteCount(null, { metaKey: true }).calls).toHaveLength(0);
    expect(muteCount(null, { altKey: true }).calls).toHaveLength(0);
  });
});

describe('modifier chords', () => {
  it('never holds a key pressed under Cmd, and forgets everything when Cmd is released', () => {
    // macOS sends no keyup for a key pressed while Cmd is held: Cmd+A used to leave
    // KeyA held for good, and the character strafed until the window blurred.
    const h = harness();
    const input = new Input(h);
    keydown(h, 'KeyW');
    keydown(h, 'MetaLeft', { key: 'Meta', metaKey: true });
    keydown(h, 'KeyA', { key: 'a', metaKey: true });
    expect(input._pressed.has('KeyA')).toBe(false);
    h.fire(h.doc, 'keyup', { code: 'MetaLeft' });
    expect(input._pressed.size).toBe(0);
    expect(input.readIntent().move).toEqual({ x: 0, z: 0 });
  });

  it('leaves a chord its default, so Cmd+Left still goes back and Ctrl+Space still switches input', () => {
    const h = harness();
    new Input(h);
    expect(keydown(h, 'ArrowLeft', { metaKey: true }).preventDefault).not.toHaveBeenCalled();
    expect(keydown(h, 'Space', { ctrlKey: true }).preventDefault).not.toHaveBeenCalled();
  });

  it('does not type Ctrl+C into an exhibit, but does type an AltGr character', () => {
    // AltGr arrives as Ctrl+Alt on Windows and is how many European layouts type @.
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    keydown(h, 'KeyC', { key: 'c', ctrlKey: true });
    keydown(h, 'KeyQ', {
      key: '@', ctrlKey: true, altKey: true, getModifierState: (k) => k === 'AltGraph',
    });
    expect(input.readIntent().text).toEqual(['@']);
  });

  it('still tracks Shift for sprint, and Shift never reaches exhibit text', () => {
    const h = harness();
    const input = new Input(h);
    keydown(h, 'ShiftLeft', { key: 'Shift', shiftKey: true });
    expect(input.readIntent().sprint).toBe(true);
    input.setFocus(FOCUS.EXHIBIT);
    keydown(h, 'ShiftRight', { key: 'Shift', shiftKey: true });
    expect(input.readIntent().text).toEqual([]);
  });
});

describe('keys that would otherwise stay held', () => {
  it('clears held keys when the tab is hidden, and not when it is shown', () => {
    const h = harness();
    const input = new Input(h);
    keydown(h, 'KeyW');
    h.doc.visibilityState = 'visible';
    h.fire(h.doc, 'visibilitychange');
    expect(input.readIntent().move).toEqual({ x: 0, z: -1 });
    h.doc.visibilityState = 'hidden';
    h.fire(h.doc, 'visibilitychange');
    expect(input.readIntent().move).toEqual({ x: 0, z: 0 });
  });

  it('suppresses the canvas context menu and clears held keys and the drag', () => {
    const h = harness();
    const input = new Input(h);
    keydown(h, 'KeyD');
    h.fire(h.target, 'mousedown', { button: 0 });
    const preventDefault = vi.fn();
    h.fire(h.target, 'contextmenu', { preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(input.readIntent().move).toEqual({ x: 0, z: 0 });
    h.fire(h.doc, 'mousemove', { movementX: 9, movementY: 0 });
    expect(input.readIntent().look.dx).toBe(0);
  });

  it('ignores a held Escape repeating, which would toggle the menu at the repeat rate', () => {
    const h = harness();
    const input = new Input(h);
    keydown(h, 'Escape', { repeat: true });
    expect(input.readIntent().releasePressed).toBe(false);
  });
});

describe('mouse spikes', () => {
  it('clamps one event to MAX_MOUSE_DELTA on each axis', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = h.target;
    h.fire(h.doc, 'mousemove', { movementX: 4000, movementY: -4000 });
    expect(input.readIntent().look).toEqual({ dx: MAX_MOUSE_DELTA, dy: -MAX_MOUSE_DELTA });
    expect(MAX_MOUSE_DELTA).toBe(250);
  });

  it('clamps per event, so a fast real turn made of many events still adds up', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = h.target;
    for (let i = 0; i < 4; i += 1) h.fire(h.doc, 'mousemove', { movementX: 200, movementY: 0 });
    expect(input.readIntent().look.dx).toBe(800);
  });

  it('treats a non-finite movement as no movement', () => {
    const h = harness();
    const input = new Input(h);
    h.doc.pointerLockElement = h.target;
    h.fire(h.doc, 'mousemove', { movementX: NaN, movementY: Infinity });
    expect(input.readIntent().look).toEqual({ dx: 0, dy: 0 });
  });

  it('ignores the first mousemove after the lock is gained, which carries the jump to the lock point', () => {
    const h = harness();
    const input = new Input(h);
    lock(h);
    h.fire(h.doc, 'mousemove', { movementX: 180, movementY: 40 });
    h.fire(h.doc, 'mousemove', { movementX: 3, movementY: 1 });
    expect(input.readIntent().look).toEqual({ dx: 3, dy: 1 });
  });
});

describe('pointer lock lost under Escape', () => {
  it('reports pointerLocked as the browser does', () => {
    const h = harness();
    const input = new Input(h);
    expect(input.pointerLocked).toBe(false);
    h.doc.pointerLockElement = h.target;
    expect(input.pointerLocked).toBe(true);
  });

  it('turns an unexpected loss in the world into one lockLost edge, and clears held keys', () => {
    const h = harness();
    const input = new Input(h);
    lock(h);
    keydown(h, 'KeyW');
    unlock(h, 5000);
    const intent = input.readIntent();
    expect(intent.lockLost).toBe(true);
    expect(intent.releasePressed).toBe(false);
    expect(intent.move).toEqual({ x: 0, z: 0 });
    expect(input.readIntent().lockLost).toBe(false);
  });

  it('turns an unexpected loss while docked into a release, so one Escape leaves the exhibit', () => {
    const h = harness();
    const input = new Input(h);
    lock(h);
    input.setFocus(FOCUS.EXHIBIT); // docking keeps the lock
    unlock(h, 5000);
    const intent = input.readIntent();
    expect(intent.releasePressed).toBe(true);
    expect(intent.lockLost).toBe(false);
  });

  it('reports nothing for the exit it asked for on opening the menu, even once the menu has closed', () => {
    // The browser reports the exit a task later. A visitor who closes the menu before
    // that report lands is back in WORLD focus, where an unmarked loss would reopen it.
    const h = harness();
    const input = new Input(h);
    lock(h);
    input.setFocus(FOCUS.MENU);
    expect(h.doc.exitPointerLock).toHaveBeenCalledTimes(1);
    input.setFocus(FOCUS.WORLD);
    unlock(h, 5000);
    const intent = input.readIntent();
    expect(intent.lockLost).toBe(false);
    expect(intent.releasePressed).toBe(false);
    // Nor does our own exit start the Escape dedupe window.
    keydown(h, 'Escape', { timeStamp: 5010 });
    expect(input.readIntent().releasePressed).toBe(true);
  });

  it('reports nothing when the page lost focus or visibility, which is alt-tab, not Escape', () => {
    const h = harness();
    const input = new Input(h);
    lock(h);
    h.doc.hasFocus = () => false;
    unlock(h, 5000);
    expect(input.readIntent().lockLost).toBe(false);

    h.doc.hasFocus = () => true;
    lock(h);
    h.doc.visibilityState = 'hidden';
    unlock(h, 6000);
    expect(input.readIntent().lockLost).toBe(false);
  });

  it('reports nothing for a change when no lock was ever held, such as a refused request', () => {
    const h = harness();
    const input = new Input(h);
    unlock(h, 5000);
    expect(input.readIntent().lockLost).toBe(false);
  });

  it('does not let a stale exit mark swallow a later real loss', () => {
    // The menu asked for an exit while locked, but the browser's report of it never
    // came; a fresh lock must clear that mark.
    const h = harness();
    const input = new Input(h);
    lock(h);
    input.setFocus(FOCUS.MENU);
    input.setFocus(FOCUS.WORLD);
    lock(h);
    unlock(h, 9000);
    expect(input.readIntent().lockLost).toBe(true);
  });

  it('drops a pending lockLost on a focus change, like every other edge', () => {
    const h = harness();
    const input = new Input(h);
    lock(h);
    unlock(h, 5000);
    input.setFocus(FOCUS.MENU);
    expect(input.readIntent().lockLost).toBe(false);
  });

  it('ignores an Escape keydown that is the same press as the loss, and honours a later one', () => {
    const at = 5000;
    const h = harness();
    const input = new Input(h);
    lock(h);
    unlock(h, at);
    input.readIntent(); // the loss itself
    keydown(h, 'Escape', { timeStamp: at + ESC_AFTER_LOCK_LOSS_MS - 1 });
    expect(input.readIntent().releasePressed).toBe(false);

    const h2 = harness();
    const input2 = new Input(h2);
    lock(h2);
    unlock(h2, at);
    input2.readIntent();
    keydown(h2, 'Escape', { timeStamp: at + ESC_AFTER_LOCK_LOSS_MS });
    expect(input2.readIntent().releasePressed).toBe(true);
  });

  it('swallows only one keydown per loss, so a quick second press still counts', () => {
    const h = harness();
    const input = new Input(h);
    lock(h);
    unlock(h, 5000);
    input.readIntent();
    keydown(h, 'Escape', { timeStamp: 5010 });
    keydown(h, 'Escape', { timeStamp: 5100 });
    expect(input.readIntent().releasePressed).toBe(true);
  });

  it('honours Escape with no timestamp at all, as synthetic events in tests have', () => {
    const h = harness();
    const input = new Input(h);
    lock(h);
    unlock(h, 5000);
    input.readIntent();
    keydown(h, 'Escape');
    expect(input.readIntent().releasePressed).toBe(true);
  });
});

describe('requestPointerLock failures', () => {
  /** Collects unhandled rejections across a macrotask, which is when Node reports them. */
  const unhandledDuring = async (fn) => {
    const seen = [];
    const onRejection = (reason) => seen.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      fn();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    return seen;
  };

  /**
   * A stand-in for the browser's `requestPointerLock`, returning each scripted result
   * in turn. Deliberately not `vi.fn`: a spy attaches its own handler to a returned
   * promise to record how it settled, which would mark every rejection handled and
   * hide exactly the uncaught one these tests look for.
   */
  const scripted = (...results) => {
    const calls = [];
    const fn = (...args) => {
      calls.push(args);
      const next = results[calls.length - 1];
      if (next instanceof Error) throw next;
      return next?.reject ? Promise.reject(next.reject) : next;
    };
    fn.calls = calls;
    return fn;
  };

  it('retries without the option when the browser does not support raw movement', async () => {
    const h = harness();
    h.target.requestPointerLock = scripted({ reject: { name: 'NotSupportedError' } }, Promise.resolve());
    const input = new Input(h);
    const unhandled = await unhandledDuring(() => input.requestPointerLock());
    expect(h.target.requestPointerLock.calls).toEqual([[{ unadjustedMovement: true }], []]);
    expect(unhandled).toEqual([]);
  });

  it('does not retry any other refusal, and leaves no unhandled rejection behind', async () => {
    // "The user has exited the lock before this request was completed": the browser
    // saying not now. Asking again at once would only be refused again.
    const h = harness();
    h.target.requestPointerLock = scripted({ reject: { name: 'SecurityError' } });
    const input = new Input(h);
    const unhandled = await unhandledDuring(() => input.requestPointerLock());
    expect(h.target.requestPointerLock.calls).toHaveLength(1);
    expect(unhandled).toEqual([]);
  });

  it('swallows a rejected retry too', async () => {
    const h = harness();
    h.target.requestPointerLock = scripted(
      { reject: { name: 'NotSupportedError' } }, { reject: { name: 'WrongDocumentError' } },
    );
    const input = new Input(h);
    const unhandled = await unhandledDuring(() => input.requestPointerLock());
    expect(h.target.requestPointerLock.calls).toHaveLength(2);
    expect(unhandled).toEqual([]);
  });

  it('can see an unhandled rejection at all, or the two tests above prove nothing', async () => {
    const unhandled = await unhandledDuring(() => { Promise.reject(new Error('probe')); });
    expect(unhandled.map((e) => e.message)).toEqual(['probe']);
  });

  it('falls back to the plain call when the options form throws, and tolerates no lock API', () => {
    const h = harness();
    h.target.requestPointerLock = scripted(new TypeError('no options'), undefined);
    new Input(h).requestPointerLock();
    expect(h.target.requestPointerLock.calls).toEqual([[{ unadjustedMovement: true }], []]);

    const bare = harness();
    delete bare.target.requestPointerLock;
    expect(() => new Input(bare).requestPointerLock()).not.toThrow();
  });
});

describe('exhibit text is printable ASCII only', () => {
  it('drops characters the local fonts may not draw, and anything mid-composition', () => {
    const h = harness();
    const input = new Input(h);
    input.setFocus(FOCUS.EXHIBIT);
    for (const key of ['א', 'é', '😀', ' ', 'Dead']) keydown(h, 'KeyX', { key });
    keydown(h, 'KeyK', { key: 'k', isComposing: true });
    for (const key of ['a', 'Z', '0', ' ', '~', '@', '(']) keydown(h, 'KeyX', { key });
    expect(input.readIntent().text).toEqual(['a', 'Z', '0', ' ', '~', '@', '(']);
  });

  it('is exactly space to tilde', () => {
    expect(isTypedAscii(' ')).toBe(true);
    expect(isTypedAscii('~')).toBe(true);
    expect(isTypedAscii('\u001f')).toBe(false);
    expect(isTypedAscii('\u007f')).toBe(false);
    expect(isTypedAscii('ab')).toBe(false);
    expect(isTypedAscii(undefined)).toBe(false);
  });
});

describe('wheel normalisation', () => {
  it('converts lines at 16 px and pages at the window height, then clamps one event', () => {
    const win = { innerHeight: 900 };
    expect(normalizeWheel({ deltaY: 3, deltaMode: 1 }, win)).toBe(3 * WHEEL_LINE_PX);
    expect(normalizeWheel({ deltaY: -2, deltaMode: 1 }, win)).toBe(-32);
    expect(normalizeWheel({ deltaY: 0.05, deltaMode: 2 }, win)).toBeCloseTo(45, 10);
    expect(normalizeWheel({ deltaY: 1, deltaMode: 2 }, win)).toBe(MAX_WHEEL_EVENT);
    expect(normalizeWheel({ deltaY: -1000, deltaMode: 0 }, win)).toBe(-MAX_WHEEL_EVENT);
    expect(normalizeWheel({ deltaY: 100 }, win)).toBe(100);
  });

  it('falls back to an 800 px page without a window, and reads garbage as no scroll', () => {
    expect(normalizeWheel({ deltaY: 0.1, deltaMode: 2 }, undefined)).toBeCloseTo(80, 10);
    expect(normalizeWheel({ deltaY: NaN }, {})).toBe(0);
    expect(normalizeWheel({}, {})).toBe(0);
  });

  it('feeds line-mode wheels through the same scale as pixel-mode ones', () => {
    const h = harness();
    h.win.innerHeight = 700;
    const input = new Input(h);
    h.fire(h.target, 'wheel', { deltaY: 3, deltaMode: 1 });
    expect(input.readIntent().zoom).toBe(48);
    h.fire(h.target, 'wheel', { deltaY: 0.1, deltaMode: 2 });
    expect(input.readIntent().zoom).toBeCloseTo(70, 10);
  });

  it('caps what accumulates between two steps, so a fling cannot cross the whole range', () => {
    const h = harness();
    const input = new Input(h);
    for (let i = 0; i < 10; i += 1) h.fire(h.target, 'wheel', { deltaY: 500 });
    expect(input.readIntent().zoom).toBe(MAX_WHEEL_STEP);
    for (let i = 0; i < 10; i += 1) h.fire(h.target, 'wheel', { deltaY: -500 });
    expect(input.readIntent().zoom).toBe(-MAX_WHEEL_STEP);
  });
});

describe('reset', () => {
  it('drains every held key, drag, edge, text, backspace, look and zoom', () => {
    const h = harness();
    const input = new Input(h);
    keydown(h, 'KeyW');
    keydown(h, 'Space');
    keydown(h, 'KeyE');
    keydown(h, 'Escape');
    h.fire(h.target, 'mousedown', { button: 0 });
    h.fire(h.doc, 'mousemove', { movementX: 5, movementY: 5 });
    h.fire(h.target, 'wheel', { deltaY: 40 });
    lock(h);
    unlock(h, 100);
    input.reset();
    expect(input.readIntent()).toEqual({
      move: { x: 0, z: 0 },
      look: { dx: 0, dy: 0 },
      zoom: 0,
      sprint: false,
      jumpPressed: false,
      engagePressed: false,
      releasePressed: false,
      submitPressed: false,
      lockLost: false,
      text: [],
      textRepeats: [],
      backspaces: 0,
      focus: FOCUS.WORLD,
    });
    h.fire(h.doc, 'mousemove', { movementX: 5, movementY: 5 });
    expect(input.readIntent().look).toEqual({ dx: 0, dy: 0 });

    input.setFocus(FOCUS.EXHIBIT);
    keydown(h, 'KeyQ', { key: 'q' });
    keydown(h, 'Backspace');
    keydown(h, 'Enter');
    input.reset();
    const docked = input.readIntent();
    expect([docked.text, docked.backspaces, docked.submitPressed]).toEqual([[], 0, false]);
  });
});
